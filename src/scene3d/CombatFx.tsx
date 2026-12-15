import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { GameState } from '../game/types';
import { visibleGround } from './visibleGround';
import { animStep } from './animationClock';
import { ATLAS_H, ATLAS_W, COLS, ROWS, buildAtlas } from './fxAtlas';
import { makeTracerBuffers } from './combatFx';
import { fxDirector } from './fxDirector';
import { makeBuffers } from './combatParticles';

/**
 * Gunfire, blasts, smoke and fire, drawn as soft camera-facing sprites in three batches of one draw call each:
 * smoke and dust (normal blending), fire and flashes (additive), and the glowing bolts of tracer rounds.
 * The simulation of it all is in combatFx.ts / combatParticles.ts; this file only puts it on the GPU.
 */

const PARTICLES = 900, TRACERS = 160;

const SPRITE_VERTEX = /* glsl */`
  attribute vec3 iPos;
  attribute vec4 iData;   // size, rotation, sprite number, lying on the ground (0 or 1)
  attribute vec4 iColor;  // colour (may exceed 1 for a hot flash) and opacity
  uniform vec2 uGrid;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    float size = iData.x, rot = iData.y, sprite = iData.z, lying = iData.w;
    float c = cos(rot), s = sin(rot);
    vec2 q = position.xy * size;
    q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
    vec4 facing = modelViewMatrix * vec4(iPos, 1.0);
    facing.xy += q;
    vec4 onGround = modelViewMatrix * vec4(iPos + vec3(q.x, 0.0, q.y), 1.0);
    gl_Position = projectionMatrix * mix(facing, onGround, lying);
    vec2 cell = vec2(mod(sprite, uGrid.x), floor(sprite / uGrid.x));
    vUv = (cell + position.xy + 0.5) / uGrid;
    vColor = iColor;
  }`;

const SPRITE_FRAGMENT = /* glsl */`
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    gl_FragColor = vec4(t.rgb * vColor.rgb, t.a * vColor.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const STREAK_VERTEX = /* glsl */`
  attribute vec3 iTail;
  attribute vec3 iHead;
  attribute float iWidth;
  attribute vec4 iColor;
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    vec4 a = modelViewMatrix * vec4(iTail, 1.0);
    vec4 b = modelViewMatrix * vec4(iHead, 1.0);
    vec2 dir = b.xy - a.xy;
    float len = length(dir);
    dir = len > 1e-5 ? dir / len : vec2(1.0, 0.0);
    vec2 perp = vec2(-dir.y, dir.x);
    vec4 mv = mix(a, b, position.x);
    // A quad across the bolt on screen, a little longer than the bolt itself so a short one still shows as a dot.
    mv.xy += perp * position.y * iWidth + dir * (position.x * 2.0 - 1.0) * iWidth * 0.5;
    gl_Position = projectionMatrix * mv;
    vUv = vec2(position.x, position.y + 0.5);
    vColor = iColor;
  }`;

const STREAK_FRAGMENT = /* glsl */`
  varying vec2 vUv;
  varying vec4 vColor;
  void main() {
    float across = abs(vUv.y * 2.0 - 1.0);
    float core = exp(-across * across * 4.5);
    float along = pow(clamp(vUv.x, 0.0, 1.0), 1.5);
    vec3 rgb = mix(vColor.rgb, vec3(1.6), pow(core, 3.0) * along * 0.5);
    gl_FragColor = vec4(rgb, vColor.a * core * (0.12 + 0.88 * along));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function createRig() {
  const atlas = new THREE.DataTexture(buildAtlas() as Uint8Array<ArrayBuffer>, ATLAS_W, ATLAS_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = atlas.minFilter = THREE.LinearFilter;
  atlas.generateMipmaps = false;
  atlas.needsUpdate = true;

  const attr = (array: Float32Array, size: number) => new THREE.InstancedBufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage);
  // Double-sided: a mark lying on the ground faces the sky, which from the camera's side is the quad's back.
  const common = { transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide };

  // Two batches of sprites: one geometry and buffer set each.
  const makeSprites = (additive: boolean, order: number) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0], 3));
    const buffers = makeBuffers(PARTICLES);
    geometry.setAttribute('iPos', attr(buffers.pos, 3));
    geometry.setAttribute('iData', attr(buffers.data, 4));
    geometry.setAttribute('iColor', attr(buffers.color, 4));
    geometry.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
      ...common, vertexShader: SPRITE_VERTEX, fragmentShader: SPRITE_FRAGMENT, uniforms: { uMap: { value: atlas }, uGrid: { value: new THREE.Vector2(COLS, ROWS) } },
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      // Burn marks and shock rings lie on the ground: pulled a little towards the camera so the terrain does not cut them.
      polygonOffset: !additive, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false; mesh.renderOrder = order; mesh.raycast = () => {};
    return { mesh, geometry, material, buffers };
  };
  const smoke = makeSprites(false, 20), fire = makeSprites(true, 21);

  const streakGeometry = new THREE.InstancedBufferGeometry();
  streakGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  streakGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -.5, 0, 1, -.5, 0, 1, .5, 0, 0, .5, 0], 3));
  const tracers = makeTracerBuffers(TRACERS);
  streakGeometry.setAttribute('iTail', attr(tracers.tail, 3));
  streakGeometry.setAttribute('iHead', attr(tracers.head, 3));
  streakGeometry.setAttribute('iWidth', attr(tracers.width, 1));
  streakGeometry.setAttribute('iColor', attr(tracers.color, 4));
  streakGeometry.instanceCount = 0;
  const streakMaterial = new THREE.ShaderMaterial({ ...common, vertexShader: STREAK_VERTEX, fragmentShader: STREAK_FRAGMENT, blending: THREE.AdditiveBlending });
  const streak = new THREE.Mesh(streakGeometry, streakMaterial);
  streak.frustumCulled = false; streak.renderOrder = 22; streak.raycast = () => {};

  const group = new THREE.Group();
  group.add(smoke.mesh, fire.mesh, streak);

  const touch = (g: THREE.BufferGeometry, names: string[]) => { for (const n of names) g.getAttribute(n).needsUpdate = true; };
  return {
    group,
    update(state: GameState, cam: THREE.Vector3) {
      const c = { x: cam.x, y: cam.y, z: cam.z };
      for (const batch of [{ b: smoke, layer: 'smoke' as const }, { b: fire, layer: 'fire' as const }]) {
        const n = fxDirector.fill(batch.layer, batch.b.buffers, c);
        batch.b.geometry.instanceCount = n; batch.b.mesh.visible = n > 0;
        if (n) touch(batch.b.geometry, ['iPos', 'iData', 'iColor']);
      }
      const t = fxDirector.tracers(state, tracers, c);
      streakGeometry.instanceCount = t; streak.visible = t > 0;
      if (t) touch(streakGeometry, ['iTail', 'iHead', 'iWidth', 'iColor']);
    },
    dispose() {
      for (const g of [smoke.geometry, fire.geometry, streakGeometry]) g.dispose();
      for (const m of [smoke.material, fire.material, streakMaterial]) m.dispose();
      atlas.dispose();
    },
  };
}

export function EffectsLayer({ gameStateRef }: { gameStateRef: React.MutableRefObject<GameState> }) {
  const camera = useThree(s => s.camera);
  const rig = useMemo(createRig, []);
  useEffect(() => () => rig.dispose(), [rig]);
  useFrame((_, dt) => {
    const state = gameStateRef.current;
    fxDirector.sync(state, animStep(dt), (x, z) => visibleGround.contains(x, z));
    rig.update(state, camera.position);
  });
  return <primitive object={rig.group} />;
}
