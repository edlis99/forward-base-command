import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import type { GameState } from '../game/types';
import { visibleGround } from './visibleGround';
import { animStep } from './animationClock';
import { ATLAS_H, ATLAS_W, COLS, ROWS, buildAtlas } from './fxAtlas';
import { makeTracerBuffers, mulberry32 } from './combatFx';
import { fxDirector } from './fxDirector';
import { MAX_BRASS, MAX_MARKS } from './shotDetails';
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

// One tiny broken rim with chipped facets and a dark recessed centre.
// Use local triangles instead of transparent quads on deep facade batches.
function chippedSurface() {
  const pos:number[]=[], colour:number[]=[], rand=mulberry32(21);
  const point=(angle:number,r:number)=>[r*Math.cos(angle),r*Math.sin(angle),0];
  const vertex=(p:number[],value:number)=>{
    pos.push(...p);
    colour.push(value,value*.89,value*.74);
  };
  const n=19;
  const edge=Array.from({length:n},(_,i)=>{
    const angle=Math.PI*2*i/n;
    return {angle,hole:point(angle,.27+rand()*.14),lip:point(angle,.61+rand()*.4)};
  });
  for (let i=0;i<n;i++) {
    const a=edge[i],b=edge[(i+1)%n],t=.095+rand()*.28;
    vertex([0,0,0],.003); vertex(a.hole,.014); vertex(b.hole,.01);
    vertex(a.hole,.035); vertex(a.lip,t); vertex(b.lip,t*1.12);
    vertex(b.lip,t*.9); vertex(b.hole,.018); vertex(a.hole,.04);
    if (i%4===0) {
      vertex(point(a.angle,.75),.04);
      vertex(point(a.angle+.087,.79),.048);
      vertex(point(a.angle+.14,1.31+rand()*.47),.13);
    }
    const r=1+rand()*.41;
    vertex(point(a.angle,r),t);
    vertex(point(a.angle,r+.1),t);
    vertex(point(a.angle+.08,r+.04),t);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colour,3));
  return geo;
}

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
  // Spent brass and chipped wall faces are opaque, depth-tested instances.
  const cases = new THREE.InstancedMesh(new THREE.CylinderGeometry(.00074,.00084,.0044,7),
    new THREE.MeshStandardMaterial({color:'#e4ae55',metalness:.46,roughness:.36}),MAX_BRASS);
  const scar = chippedSurface();
  const marks=new THREE.InstancedMesh(scar,new THREE.MeshBasicMaterial({
    vertexColors:true,polygonOffset:true,polygonOffsetUnits:-2,polygonOffsetFactor:-1,
  }),MAX_MARKS);
  const pose=new THREE.Object3D();
  for (const mesh of [cases,marks]) {
    mesh.frustumCulled=false; mesh.raycast=()=>{}; mesh.count=0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  group.add(smoke.mesh,fire.mesh,streak,cases,marks);

  const touch = (g: THREE.BufferGeometry, names: string[]) => { for (const n of names) g.getAttribute(n).needsUpdate = true; };
  return {
    group,
    update(state: GameState, cam: THREE.Vector3) {
      const debris=fxDirector.debris;
      pose.scale.setScalar(1);
      cases.count=0;
      for (const b of debris.brass) {
        if (cam.distanceToSquared(b)>14) continue;
        pose.position.set(b.x,b.y,b.z);
        pose.rotation.set(0,b.age*.72+b.spin,b.angle,'YXZ');
        pose.updateMatrix();
        cases.setMatrixAt(cases.count++,pose.matrix);
      }
      marks.count=0;
      for (const m of debris.marks) {
        if (cam.distanceToSquared(m)>64) continue;
        pose.position.set(m.x,m.y,m.z);
        pose.scale.setScalar(m.size);
        pose.rotation.set(0,m.yaw,m.spin);
        pose.updateMatrix();
        marks.setMatrixAt(marks.count++,pose.matrix);
      }
      for (const mesh of [cases,marks]) {
        mesh.visible=mesh.count>0;
        if (mesh.visible) mesh.instanceMatrix.needsUpdate=true;
      }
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
      for (const mesh of [cases,marks]) {
        mesh.geometry.dispose(); mesh.material.dispose(); mesh.dispose();
      }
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
