import { warmFieldAudio } from './fieldAudio';
import { createBattleAudio } from './battleAudio';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { GameState, TerrainCell } from '../game/types';
import { MAP_COLS, MAP_ROWS, CELL_SIZE } from '../game/constants';
import { SETTLEMENTS } from '../game/maps/settlements';
import { groundHeightAt, hash2 } from './terrainHeight';
import { ambienceUniforms } from './ambienceUniforms';
import { chimneyOf, METRE } from './villagePlans';
import { viewFocus } from './viewFocus';

/**
 * The "living map": chimney smoke, birds over the countryside, and ambient
 * sound. Each piece is independent; remove its tag in Scene3D to switch it off.
 */

/** Advances the shared clock used by wind, clouds and smoke. */
export function AmbienceClock() {
  useFrame((_, dt) => { ambienceUniforms.uTime.value += Math.min(dt, .1); });
  return null;
}

// ---------------- chimney smoke ----------------
const PUFFS = 7;
export function ChimneySmoke({ terrain }: { terrain: TerrainCell[][] }) {
  const { size } = useThree();
  const geometry = useMemo(() => {
    const pos: number[] = [], phase: number[] = [], seed: number[] = [];
    let emitters = 0;
    for (let z = 0; z < MAP_ROWS && emitters < 420; z++) for (let x = 0; x < MAP_COLS && emitters < 420; x++) {
      const c = terrain[z][x];
      if (c.type !== 'urban' || !c.settlementId || !(c.buildingKind === 'house' || c.buildingKind === 'brick')) continue;
      if (hash2(x + 61, z + 17) > .07) continue; // about one house in fourteen has the stove lit
      const flue = chimneyOf(c, x, z);
      if (!flue) continue;
      const off = c.buildingOffset ?? [0, 0], a = c.propAngle ?? 0;
      // Out of the house's own chimney: its local position turned into the world like the house.
      const bx = x + .5 + off[0], bz = z + .5 + off[1];
      const cx = bx + (Math.cos(a) * flue.lx - Math.sin(a) * flue.lz) * METRE;
      const cz = bz + (Math.sin(a) * flue.lx + Math.cos(a) * flue.lz) * METRE;
      const y = groundHeightAt(terrain, bx, bz) + (flue.top + .15) * METRE;
      for (let k = 0; k < PUFFS; k++) { pos.push(cx, y, cz); phase.push(k / PUFFS + hash2(x, z) * .5); seed.push(hash2(x + k, z + 3)); }
      emitters++;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    return g;
  }, [terrain]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uTime: ambienceUniforms.uTime, uScale: { value: 600 } },
    transparent: true, depthWrite: false,
    vertexShader: `
      attribute float aPhase; attribute float aSeed;
      uniform float uTime; uniform float uScale;
      varying float vAlpha;
      void main() {
        float t = fract(uTime * 0.06 + aPhase);
        vec3 p = position + vec3((t * 1.0 + sin(uTime * 0.3 + aSeed * 6.28) * 0.08), t * 1.7, t * 0.35);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.07 + t * 0.5) * uScale / max(1.0, -mv.z);
        vAlpha = (1.0 - t) * smoothstep(0.0, 0.1, t) * 0.2;
      }`,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float d = dot(c, c);
        if (d > 0.25) discard;
        gl_FragColor = vec4(0.8, 0.8, 0.78, vAlpha * (1.0 - d * 4.0));
      }`,
  }), []);
  useEffect(() => { material.uniforms.uScale.value = size.height * .9; }, [material, size.height]);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <points geometry={geometry} material={material} frustumCulled={false} />;
}

// ---------------- birds ----------------
interface Flock { x: number; z: number; r: number; h: number; speed: number; scare: number }
const BIRDS_PER = 9;
export function Birds({ gameStateRef }: { gameStateRef: React.MutableRefObject<GameState> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const flocks = useMemo<Flock[]>(() => SETTLEMENTS.slice(0, 7).map((s, i) => ({
    x: s.x + (hash2(i, 3) - .5) * 40, z: s.y + (hash2(i, 7) - .5) * 30,
    r: 5 + hash2(i, 11) * 7, h: 14 + hash2(i, 13) * 5, speed: .25 + hash2(i, 17) * .2, scare: 0,
  })), []);
  const geometry = useMemo(() => {
    // a small dark "v": two wing triangles
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -.5, .12, -.1, 0, 0, -.18, 0, 0, 0, .5, .12, -.1, 0, 0, -.18], 3));
    g.computeVertexNormals();
    return g;
  }, []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ color: '#262624', side: THREE.DoubleSide }), []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, dt) => {
    const mesh = ref.current, state = gameStateRef.current;
    if (!mesh) return;
    const t = ambienceUniforms.uTime.value;
    flocks.forEach((f, fi) => {
      // gunfire nearby startles the flock: higher, wider, faster for a while
      for (const p of state.projectiles) if (Math.hypot(p.from.x / CELL_SIZE - f.x, p.from.y / CELL_SIZE - f.z) < 30) f.scare = 1;
      for (const e of state.explosions) if (Math.hypot(e.pos.x / CELL_SIZE - f.x, e.pos.y / CELL_SIZE - f.z) < 40) f.scare = 1;
      f.scare = Math.max(0, f.scare - dt * .08);
      for (let b = 0; b < BIRDS_PER; b++) {
        const i = fi * BIRDS_PER + b;
        const a = t * f.speed * (1 + f.scare * 1.8) + b * .5 + fi;
        const r = f.r * (1 + f.scare * .8) + Math.sin(b * 1.7) * 1.2;
        const x = f.x + Math.cos(a) * r, z = f.z + Math.sin(a) * r;
        const y = f.h + f.scare * 6 + Math.sin(t * .7 + b) * .6;
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, -a, 0);
        const flap = .55 + .45 * Math.abs(Math.sin(t * (6 + f.scare * 6) + b));
        dummy.scale.set(.18, flap * .2, .18); // small birds: about a fifth of a cell across
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[geometry, material, flocks.length * BIRDS_PER]} frustumCulled={false} raycast={() => null} />;
}

/** Create the audio graph on a user gesture, only once for this battle. */
export function AmbientSound({ gameStateRef }: { gameStateRef: React.MutableRefObject<GameState> }) {
  const { camera } = useThree();
  const audio = useRef<ReturnType<typeof createBattleAudio> | null>(null);
  const focus = useRef({ x: 0, z: 0 });
  useEffect(() => {
    warmFieldAudio();
    let ctx: AudioContext | undefined;
    const start = () => {
      if (!ctx && window.AudioContext) {
        ctx = new AudioContext();
        audio.current = createBattleAudio(ctx);
      }
      if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined);
    };
    window.addEventListener('pointerdown', start);
    window.addEventListener('keydown', start);
    return () => {
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('keydown', start);
      audio.current?.dispose();
      audio.current = null;
    };
  }, []);
  useFrame(() => {
    const right = camera.matrixWorld.elements;
    audio.current?.update(gameStateRef.current, viewFocus(camera, focus.current), right[0], right[2], Math.max(0, camera.position.y - (camera.userData.focusY ?? 0)));
  });
  return null;
}
