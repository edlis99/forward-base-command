import React, { useMemo, useEffect } from 'react';
import * as THREE from 'three';
import { PendingScenery } from './StartupGate';
import { TerrainCell } from '../game/types';
import { settlementAt } from '../game/maps/settlements';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { MapSection } from './mapSections';
import { createRoadData, drivewayFor, landscapeMaterial, roadEdgeAt } from './roadMaterial';
import { houseLot } from './parcelMask';
import { makeGrainTexture } from './materials';
import { buildGroundGeometry } from './groundGeometry';
import { SectionShells } from './GrassShells';
import type { GrassLayers } from './grassLayers';
import { COVER_UV, grassMask, GROUND_ORDER } from './groundCover';
import { fordAt, groundHeightAt, hash2, smoothShoreShare, spillPast, WATER_DEPTH, waterBedHeightAt } from './terrainHeight';
import { useLakeWaterMaterial } from './LakeWaterMaterial';
import { refitInstances } from './instanceBounds';
import { foliageMaterial } from './foliageMaterial';
import { BUSH_FAR, BUSH_NEAR } from './bushGeometry';
import { useCloseMode } from './viewLod';

const W = MAP_COLS;
const H = MAP_ROWS;
// Shared across the entire board, like the ground maps and bush geometry.
const grain = makeGrainTexture(1.6);

/**
 * One continuous, vertex-coloured landscape mesh for the whole map.
 *
 * Replaces the old per-cell extruded boxes, which made every map read as a
 * chequerboard of squares. Colours and heights are bilinearly blended across
 * cell borders and perturbed with fractal noise, and vertex XZ positions are
 * jittered so no straight cell-aligned edges remain.
 *
 * With `shells` (the High setting's grass) the section's grass layers are drawn on this same geometry.
 */
export function GroundSurface({ terrain, section, regional = false, shells = null }: { terrain: TerrainCell[][]; section: MapSection; regional?: boolean; shells?: GrassLayers | null }) {
  const geometry = useMemo(() => buildGroundGeometry(terrain, section, regional), [terrain, regional, section]);

  const roads = useMemo(() => regional ? createRoadData(section, terrain) : undefined, [regional, section, terrain]);
  const material = useMemo(() => landscapeMaterial(grain, roads, section, { mask: grassMask(terrain, regional), uv: COVER_UV }),
    [roads, section, terrain, regional]);
  useEffect(() => () => { material.dispose(); }, [material]);
  useEffect(() => () => { roads?.dispose(); (roads?.userData.overlap as THREE.Texture | undefined)?.dispose(); }, [roads]);
  useEffect(() => () => { geometry.dispose(); }, [geometry]);
  return (
    <>
      <mesh geometry={geometry} receiveShadow raycast={() => null} renderOrder={GROUND_ORDER}>
        <primitive object={material} attach="material" />
      </mesh>
      {shells && <SectionShells geometry={geometry} section={section} roads={roads} shells={shells} />}
    </>
  );
}

/** Actual lake material with two seamless, animated normal textures. */
function LakeSurface({ geometry }: { geometry: THREE.BufferGeometry }) {
  const material = useLakeWaterMaterial();
  return <mesh geometry={geometry} raycast={() => null} renderOrder={1}>
    <primitive object={material} attach="material" />
  </mesh>;
}

/** Connected inland water sheet: one surface per lake (flat) or river
 * (following its level), extended a cell under the banks so the shoreline is
 * where the ground rises through the water, not the edge of square cells.
 * Corners lie two to a cell, so the shallows have their own gradient. */
export function WaterSheet({ terrain, section }: { terrain: TerrainCell[][]; section: MapSection }) {
  const geometry = useMemo(() => {
    const positions: number[] = [];
    const indices: number[] = [];
    const shores: number[] = [];
    // Bridge decks span the water: the sheet runs on underneath them.
    const isWater = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < W && y < H && (terrain[y][x].type === 'water' || !!terrain[y][x].bridge ||
        (terrain[y][x].type === 'mud' && !!fordAt(terrain, x + .5, y + .5)));
    const nearWater = (x: number, y: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (isWater(x + dx, y + dy)) return true;
      return false;
    };
    // The water's smooth share at a corner: the shoreline's own curve, not the cells'.
    const cornerWetness = (px: number, pz: number) => smoothShoreShare(terrain, px, pz);
    // Surface level at a corner from the nearest water cells only; dry corners
    // of the bank ring take the level of the water beside them.
    const cornerLevel = (px: number, pz: number) => {
      const bed = waterBedHeightAt(terrain, px, pz);
      if (bed !== undefined) return bed + WATER_DEPTH;
      const cx = Math.round(px), cy = Math.round(pz);
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const b = waterBedHeightAt(terrain, cx + dx, cy + dy);
        if (b !== undefined) { sum += b; n++; }
      }
      return n ? sum / n + WATER_DEPTH : undefined;
    };
    // Corners, two a cell, computed from their lattice position alone so neighbouring
    // quads and streaming section borders match exactly: [height, shallowness].
    const corners = new Map<number, [number, number] | null>();
    const corner = (i: number, j: number): [number, number] | null => {
      const key = j * 4096 + i;
      let c = corners.get(key);
      if (c !== undefined) return c;
      const px = i / 2, pz = j / 2;
      const ford = fordAt(terrain, px, pz);
      const level = ford?.surface ?? cornerLevel(px, pz);
      const ground = groundHeightAt(terrain, px, pz);
      if (level === undefined) {
        // A ford can be several cells from deep water. Keep its dry rim
        // below the bank instead of dropping a whole quad at the last corner.
        for (let z = Math.floor(pz) - 1; z <= Math.ceil(pz); z++) for (let x = Math.floor(px) - 1; x <= Math.ceil(px); x++) {
          if (terrain[z]?.[x]?.type !== 'mud') continue;
          c = [ground - .055, 1];
          corners.set(key, c);
          return c;
        }
        corners.set(key, null);
        return null;
      }
      const wet = Math.max(cornerWetness(px, pz), Math.min(1, (ford?.cut ?? 0) * 1.8));
      // On dry corners tuck the sheet under the bank: it never floats over grass. Corners that are mostly
      // water (narrow rivers too) hold the true surface, blending between over the shore.
      const hold = Math.max(0, Math.min(1, (wet - .4) / .4)), tucked = Math.min(level, ground - 0.08 + wet * 0.16);
      let height = tucked + (level - tucked) * hold * hold * (3 - 2 * hold);
      if (ford && ford.cut < .7) {
        // Let the river intersect the inclined banks between vertices.
        const margin = ground + (ford.cut - .50) * .112;
        height += (margin - height) * Math.min(1, ford.mud * 2);
      }
      // How shallow the water is: 1 at the waterline, 0 from about a fifth of a cell deep.
      const depth = Math.max(0, Math.min(1, (height - ground) / 0.22));
      // Values over one let the water material expose the muddy bed at a crossing.
      const crossing = ford ? ford.mud * Math.min(1, ford.cut * 1.5) : 0;
      c = [height, 1 - depth * depth * (3 - 2 * depth) + crossing];
      corners.set(key, c);
      return c;
    };
    let base = 0;
    for (let y = section.y; y < section.y + section.height; y++)
      for (let x = section.x; x < section.x + section.width; x++) {
        if (!isWater(x, y) && !nearWater(x, y)) continue;
        for (let sj = 0; sj < 2; sj++) for (let si = 0; si < 2; si++) {
          const i = x * 2 + si, j = y * 2 + sj;
          const quad = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)];
          if (quad.some(c => c === null)) continue;
          [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].forEach(([ci, cj], k) => {
            // (At the board's edge the sheet runs on a little past it: see EDGE_SPILL.)
            positions.push(spillPast(ci / 2, W), quad[k]![0], spillPast(cj / 2, H));
            shores.push(quad[k]![1]);
          });
          // Match the ground diagonal so the shallow sheet does not cut through the bed.
          if ((i + j) % 2 === 0) indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
          else indices.push(base, base + 2, base + 3, base, base + 3, base + 1);
          base += 4;
        }
      }
    if (!positions.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('lakeShore', new THREE.Float32BufferAttribute(shores, 1));
    // Water lies level: per-quad computed normals made river slopes shine as facets.
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(positions.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3));
    geo.setIndex(indices);
    return geo;
  }, [terrain, section]);

  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return <React.Suspense fallback={<PendingScenery />}>
    <LakeSurface geometry={geometry} />
  </React.Suspense>;
}

/** One reed clump: a fan of thin tapered blades, dark at the base, straw-green at the tips. */
function reedClumpGeometry() {
  const pos: number[] = [], color: number[] = [];
  const base = new THREE.Color('#4d5a30'), tip = new THREE.Color('#a9a463');
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4, lean = .17 + hash2(i, 3) * .25, h = .46 + hash2(i, 7) * .55, w = .033;
    const ox = Math.cos(a) * .06, oz = Math.sin(a) * .06;
    const tx = ox + Math.cos(a) * lean, tz = oz + Math.sin(a) * lean;
    const px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    // One tapered blade. The shared material already draws both faces.
    const v = [[ox - px, 0, oz - pz], [ox + px, 0, oz + pz], [tx, h, tz]];
    for (const [x, y, z] of v) {
      pos.push(x, y, z);
      const c = base.clone().lerp(tip, y / h);
      color.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.computeVertexNormals();
  return g;
}

/** Reeds along lake and river banks: land cells at the water's edge, not roads or yards. */
export function ShoreReeds({ terrain, section }: { terrain: TerrainCell[][]; section: MapSection }) {
  const geometry = useMemo(reedClumpGeometry, []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .95 }), []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  const clumps = useMemo(() => {
    const out: Array<{ x: number; z: number; s: number; rot: number }> = [];
    const wet = (x: number, y: number) => terrain[y]?.[x]?.type === 'water';
    for (let y = section.y; y < section.y + section.height; y++) for (let x = section.x; x < section.x + section.width; x++) {
      const c = terrain[y][x];
      if (c.type === 'water' || c.type === 'mud' || c.roadName || c.bridge || c.yard || c.type === 'urban' || c.type === 'sandbag') continue;
      // Lean the clumps towards the neighbouring water.
      let wx = 0, wz = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (wet(x + dx, y + dy)) { wx += dx; wz += dy; }
      if (!wx && !wz && ![-1, 0, 1].some(dy => [-1, 0, 1].some(dx => wet(x + dx, y + dy)))) continue;
      const n = hash2(x * .37, y * .21) < .74 ? 10 : 5;
      for (let i = 0; i < n; i++) {
        if (hash2(x + i * 13, y + i * 29) < .28) continue;
        const l = Math.hypot(wx, wz) || 1;
        out.push({
          x: x + .5 + (wx / l) * .32 + (hash2(x + i, y + 5) - .5) * .5,
          z: y + .5 + (wz / l) * .3 + (hash2(x + 7, y + i) - .5) * .5,
          s: .105 + hash2(x + i * 5, y * 3) * .118, rot: hash2(x * 7 + i, y) * Math.PI * 2,
        });
      }
    }
    return out;
  }, [terrain, section]);
  const ref = React.useRef<THREE.InstancedMesh>(null);
  React.useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    clumps.forEach((c, i) => {
      dummy.position.set(c.x, groundHeightAt(terrain, c.x, c.z) - .02, c.z);
      dummy.rotation.set(0, c.rot, 0); dummy.scale.setScalar(c.s); dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [clumps, terrain]);
  if (!clumps.length) return null;
  return <instancedMesh ref={ref} args={[geometry, material, clumps.length]} raycast={() => null} />;
}

/** Loose rocks, ruts and scrub scattered over open ground for scale detail. */
export function GroundDetail({ terrain, section }: { terrain: TerrainCell[][]; section: MapSection }) {
  const props = useMemo(() => {
    const out: Array<{ x: number; z: number; sx: number; sy: number; sz: number; rot: number; tint: number; kind: number }> = [];
    for (let y = section.y; y < section.y + section.height; y++) for (let x = section.x; x < section.x + section.width; x++) {
      const cell = terrain[y][x], t = cell.type;
      // One low, clipped boundary along a side of the front garden. Use
      // the same instanced shrub batch as the scrub along the fields.
      if (t === 'urban' && (cell.buildingKind === 'house' || cell.buildingKind === 'brick')
        && hash2(x + 31, y + 71) < .68) {
        const drive = drivewayFor(terrain, cell);
        if (!drive) continue;
        const lot = houseLot(cell, x, y, drive);
        const cos = Math.cos(lot.angle), sin = Math.sin(lot.angle);
        const side = lot.gateX > 0 ? -1 : 1;
        const along = side * (lot.halfWidth - .035);
        const tint = .65 + .32 * hash2(x + 5, y + 40);
        for (let k = 0; k < 10; k++) {
          const depth = -.32 + k * .142;
          if (depth > lot.front - .04) break;
          const px = lot.x + cos * along - sin * depth, pz = lot.z + sin * along + cos * depth;
          const n = terrain[Math.floor(pz)]?.[Math.floor(px)];
          if (!n || (n !== cell && (n.yard || n.prop || n.bridge || !(n.type === 'open' || n.roadName)))) continue;
          if (roadEdgeAt(px, pz) > -.20) continue;
          const scale = .067 + .024 * hash2(x - k, y + 8);
          out.push({ x: px, z: pz, sx: .05, sy: scale, sz: .080, rot: -lot.angle, tint, kind: 1 });
        }
        continue;
      }
      if (t !== 'open' && t !== 'gravel' && t !== 'mud' && t !== 'crater' && t !== 'rubble') continue;
      // Not on a road's verge or shoulder, nor in a town's or village's streets: those are kept clear.
      if (cell.roadName || cell.yard || cell.prop || settlementAt(x + .5, y + .5) || (t === 'mud' && fordAt(terrain, x + .5, y + .5))) continue;
      const fringe = [terrain[y]?.[x - 1], terrain[y]?.[x + 1], terrain[y - 1]?.[x], terrain[y + 1]?.[x]]
        .some(c => c && (c.type === 'hedgerow' || c.type === 'forest' || c.type === 'water'));
      const roll = hash2(x * 1.3, y * 2.7);
      if (roll > (fringe ? .52 : t === 'open' ? .003 : .07)) continue;
      const a = hash2(x * 4.1, y * 6.7), b = hash2(x * 8.3, y * 1.9);
      const kind = a < (fringe ? .045 : .3) ? 0 : 1; // 0 = rock, 1 = scrub
      out.push({
        x: x + 0.15 + a * 0.7,
        z: y + 0.15 + b * 0.7,
        sx: .075 + a * .15,
        sy: .047 + b * .117,
        sz: .061 + b * .143,
        rot: a * Math.PI * 2,
        tint: 0.8 + b * 0.4,
        kind,
      });
    }
    return out;
  }, [terrain, section]);

  const rockRef = React.useRef<THREE.InstancedMesh>(null);
  const scrubRef = React.useRef<THREE.InstancedMesh>(null);
  const rocks = useMemo(() => props.filter(p => p.kind === 0), [props]);
  const scrub = useMemo(() => props.filter(p => p.kind === 1), [props]);
  // Use fewer leaf clusters at tactical zoom.
  const far = !useCloseMode();

  React.useEffect(() => {
    const tmp = new THREE.Object3D();
    const col = new THREE.Color();
    if (rockRef.current) {
      const base = new THREE.Color('#7b756c');
      rocks.forEach((p, i) => {
        tmp.position.set(p.x, groundHeightAt(terrain, p.x, p.z) + p.sy * 0.4, p.z);
        tmp.scale.set(p.sx, p.sy, p.sz);
        tmp.rotation.set(p.rot * 0.3, p.rot, p.rot * 0.2);
        tmp.updateMatrix();
        rockRef.current!.setMatrixAt(i, tmp.matrix);
        col.copy(base).multiplyScalar(p.tint);
        rockRef.current!.setColorAt(i, col);
      });
      refitInstances(rockRef.current);
    }
    if (scrubRef.current) {
      const base = new THREE.Color('#606f3c');
      scrub.forEach((p, i) => {
        tmp.position.set(p.x, groundHeightAt(terrain, p.x, p.z) + p.sy * 0.6, p.z);
        tmp.scale.set(p.sx * 1.38, p.sy * 1.17, p.sz * 1.48);
        tmp.rotation.set(0, p.rot, 0);
        tmp.updateMatrix();
        scrubRef.current!.setMatrixAt(i, tmp.matrix);
        col.copy(base).multiplyScalar(p.tint);
        scrubRef.current!.setColorAt(i, col);
      });
      refitInstances(scrubRef.current);
    }
  }, [rocks, scrub, terrain]);

  return (
    <group>
      {rocks.length > 0 && (
        <instancedMesh key={`r${rocks.length}`} ref={rockRef} args={[undefined, undefined, rocks.length]} castShadow receiveShadow raycast={() => null}>
          <icosahedronGeometry args={[1, 1]} />
          <meshStandardMaterial roughness={1} />
        </instancedMesh>
      )}
      {scrub.length > 0 && (
        <instancedMesh key={`s${scrub.length}`} ref={scrubRef} args={[undefined, undefined, scrub.length]}
          geometry={far ? BUSH_FAR : BUSH_NEAR} material={foliageMaterial()} castShadow raycast={() => null} />
      )}
    </group>
  );
}

