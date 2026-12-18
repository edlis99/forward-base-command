import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { addForestBlock, forestBlockId } from '../scene3d/forestBlocks';
import { generateTerrain, isPassable } from '../game/terrain';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import { createRoadData, drivewayFor, drivewaysIn, ROAD_GUTTER } from '../scene3d/roadMaterial';
import { houseLot } from '../scene3d/parcelMask';
import { fordAt, groundHeightAt } from '../scene3d/terrainHeight';
import { meshHeight } from '../scene3d/groundCover';
import { clusterMap, crownShadow, distCrown } from '../scene3d/ForestMeshes';
import { BUSH_FAR, BUSH_NEAR } from '../scene3d/bushGeometry';

const terrain = generateTerrain('leipalingis_region', 1917);
const tile = (x: number, y: number) => MAP_SECTIONS.find(s => s.x === x && s.y === y)!;
const lots = (road: THREE.DataTexture) => road.userData.overlap as THREE.DataTexture;
function release(roads: THREE.DataTexture[]) {
  for (const r of roads) { lots(r).dispose(); r.dispose(); }
}

describe('Leipalingis streets and parcels', () => {
  it('keeps carriageways and junctions independent of the number of drives', () => {
    const s = tile(192, 160);
    const bare = createRoadData(s), built = createRoadData(s, terrain);
    expect(built.image.data.every((v, i) => v === bare.image.data[i])).toBe(true);
    const plan = lots(built).image.data, streets = lots(bare).image.data;
    let hard = 0, mismatches = 0;
    for (let i = 0; i < plan.length; i += 4) {
      if (plan[i] !== streets[i]) mismatches++;
      if (plan[i + 3] > 170) hard++;
    }
    expect(mismatches).toBe(0);
    expect(hard).toBeGreaterThan(100);
    release([bare, built]);
  });
  it('paints identical gardens, shadows and paths on both sides of a streaming seam', () => {
    const s = tile(192, 128);
    const north = createRoadData(s, terrain), south = createRoadData(tile(192, 160), terrain);
    const a = lots(north).image, b = lots(south).image;
    const res = a.width / (s.width + ROAD_GUTTER * 2);
    let seams = 0, paved = 0;
    for (let j = 0; j < ROAD_GUTTER * res * 2; j++) for (let i = 0; i < a.width; i++) {
      const k = (j * a.width + i) * 4;
      for (let ch = 1; ch < 4; ch++) {
        if (b.data[k + ch] !== a.data[k + ch + 4 * a.width * res * s.height]) seams++;
      }
      if (b.data[k + 3] > 145) paved++;
    }
    expect(paved).toBeGreaterThan(30);
    expect(seams).toBe(0);
    release([north, south]);
  });
  it('places each gate on the actual path and keeps house centres in their collision cells', () => {
    const drives = drivewaysIn(terrain, 0, 0, terrain[0].length, terrain.length);
    let gates = 0, maxError = 0, maxShift = 0;
    for (const d of drives) {
      const [x, z] = d.from.map(Math.floor), cell = terrain[z][x];
      if (drivewayFor(terrain, cell) !== d) throw new Error(`Lost drive at ${x},${z}`);
      const lot = houseLot(cell, x, z, d);
      maxShift = Math.max(maxShift, Math.hypot(lot.x - x - .5, lot.z - z - .5));
      if (lot.front <= .36) continue;
      const cos = Math.cos(lot.angle), sin = Math.sin(lot.angle);
      const gx = lot.x + lot.gateX * cos - lot.front * sin, gz = lot.z + lot.gateX * sin + lot.front * cos;
      const dx = d.to[0] - d.from[0], dz = d.to[1] - d.from[1];
      const t = Math.max(0, Math.min(1, ((gx - d.from[0]) * dx + (gz - d.from[1]) * dz) / (dx * dx + dz * dz)));
      maxError = Math.max(maxError, Math.hypot(d.from[0] + dx * t - gx, d.from[1] + dz * t - gz));
      gates++;
    }
    expect(gates).toBeGreaterThan(120);
    expect(maxError).toBeLessThan(1e-6);
    expect(maxShift).toBeLessThan(.24);
  });
});

describe('river crossings and foliage', () => {
  it('keeps the stream wet, shallow and passable at the western ford, with dry banks', () => {
    for (let x = 36.25; x <= 40; x += .25) {
      const z = 111.43 + (x - 35.28) * .329;
      const crossing = fordAt(terrain, x, z)!;
      const depth = crossing.surface - groundHeightAt(terrain, x, z);
      expect(depth).toBeGreaterThan(.005);
      expect(depth).toBeLessThan(.065);
      expect(Math.abs(meshHeight(terrain, x, z) - groundHeightAt(terrain, x, z))).toBeLessThan(.01);
      expect(isPassable(terrain[Math.floor(z)][Math.floor(x)], true, false)).toBe(true);
    }
    // The next cell belongs to the deep river, past the eastern end of the ford.
    expect(isPassable(terrain[113][40], true, false)).toBe(false);
    expect(fordAt(terrain, 40.5, 113.15)!.surface - groundHeightAt(terrain, 40.5, 113.15)).toBeGreaterThan(.10);
    expect(fordAt(terrain, 38.5, 116.5)).toBeUndefined();
  });
  it('uses opaque wood and broken leaf silhouettes in a single mipmapped atlas', () => {
    const { data, width, height } = clusterMap.image;
    let wood = 0, tips = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!data[4 * (y * width + x) + 3]) continue;
      if (x < width / 2) wood++;
      else tips++;
    }
    expect(clusterMap.generateMipmaps).toBe(true);
    expect(wood).toBe(width * height / 2);
    expect(tips / wood).toBeGreaterThan(.18);
    expect(tips / wood).toBeLessThan(.85);
  });
  it('reuses light shadow meshes and keeps scrub in the small geometry budget', () => {
    for (const name of ['pine', 'spruce', 'alder', 'birch', 'oak', 'apple'] as const) {
      const template = distCrown(name), shadow = crownShadow(template);
      expect(crownShadow(template)).toBe(shadow);
      expect(shadow.index!.count).toBeLessThanOrEqual(90);
      expect(shadow.getAttribute('position').count).toBeGreaterThan(12);
      expect(shadow.getAttribute('uv').count).toBe(shadow.getAttribute('position').count);
      expect(shadow.getAttribute('position').array.every(Number.isFinite)).toBe(true);
    }
    expect(BUSH_NEAR.index!.count / 3).toBeLessThanOrEqual(40);
    expect(BUSH_FAR.index!.count / 3).toBeLessThanOrEqual(16);
  });
});

describe('overview forest', () => {
  it('culls distant blocks separately without changing tree positions', () => {
    const group = new THREE.Group();
    const trees = [tile(32, 96), tile(288, 224)];
    expect(forestBlockId(trees[0])).not.toBe(forestBlockId(trees[1]));
    for (const section of trees) {
      addForestBlock(group, [{ x: section.x, z: section.y, y: 1, size: 2, width: 1, yaw: .2, rank: .5 }], []);
    }
    const camera = new THREE.PerspectiveCamera(50, 1, .1, 150);
    camera.position.set(32, 30, 106);
    camera.lookAt(32, 1, 96);
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const meshes = group.children as THREE.InstancedMesh[];
    expect(meshes).toHaveLength(2);
    expect(meshes.map(m => m.frustumCulled && frustum.intersectsObject(m))).toEqual([true, false]);
    for (const [k, mesh] of meshes.entries()) {
      const transform = new THREE.Matrix4();
      mesh.getMatrixAt(0, transform);
      expect(new THREE.Vector3().setFromMatrixPosition(transform).toArray()).toEqual([trees[k].x, 1, trees[k].y]);
      mesh.dispose();
    }
  });
  it('samples the opaque side of the leaf atlas when a crown is only a few pixels wide', () => {
    for (const name of ['pine', 'spruce', 'alder', 'birch', 'oak', 'apple'] as const) {
      const crown = distCrown(name), uv = crown.getAttribute('uv');
      expect(uv.count).toBe(crown.getAttribute('position').count);
      for (let i = 0; i < uv.count; i++) {
        expect(uv.getX(i)).toBeGreaterThan(0);
        expect(uv.getX(i)).toBeLessThan(.5);
      }
    }
  });
});
