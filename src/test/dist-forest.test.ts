import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { generateTerrain } from '../game/terrain';
import { distCrown, forestGeometry, type ForestSpecies } from '../scene3d/ForestMeshes';
import { scatter } from '../scene3d/forestLayout';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import { drawInShadowPassOnly, shadowOnlyMaterial } from '../scene3d/shadowOnly';
import { distribute, speciesOrder } from '../scene3d/treePlacement';
import { DIST_ENTER, DIST_LEAVE, nextDistMode, pixelsPerCell } from '../scene3d/viewLod';

const root = process.cwd();
const terrain = generateTerrain('leipalingis_region', 1917);
const species: ForestSpecies[] = ['pine', 'spruce', 'birch', 'oak', 'alder', 'apple'];

describe('far crowns', () => {
  it('are closed, light and shaped like trees: a unit tall, never wider than the tree, lit from above', () => {
    for (const name of species) {
      const crown = distCrown(name), position = crown.getAttribute('position'), normal = crown.getAttribute('normal');
      const triangles = crown.index!.count / 3;
      // Thirty or so triangles against the 258 of the sections' far trees.
      expect(triangles).toBeGreaterThanOrEqual(24);
      expect(triangles).toBeLessThanOrEqual(48);
      expect(triangles * 4).toBeLessThan(forestGeometry(name, 0, 'far').leaves.index!.count / 3 + forestGeometry(name, 0, 'far').wood.index!.count / 3);
      let top = -1, bottom = 2, widest = 0;
      for (let i = 0; i < position.count; i++) {
        top = Math.max(top, position.getY(i)); bottom = Math.min(bottom, position.getY(i));
        widest = Math.max(widest, Math.hypot(position.getX(i), position.getZ(i)));
        expect(Number.isFinite(normal.getX(i) + normal.getY(i) + normal.getZ(i))).toBe(true);
      }
      expect(top).toBeGreaterThan(.9); expect(top).toBeLessThanOrEqual(1);
      expect(bottom).toBeGreaterThan(.05); expect(bottom).toBeLessThan(.6);
      expect(widest).toBeGreaterThan(.3); expect(widest).toBeLessThanOrEqual(.65);
      // Every face turns outwards (counter-clockwise from outside): a face's normal points away from the trunk
      // (or up, over the top of the crown).
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), face = new THREE.Vector3();
      for (let t = 0; t < triangles; t++) {
        const [i, j, k] = [0, 1, 2].map(n => crown.index!.getX(t * 3 + n));
        a.fromBufferAttribute(position, i); b.fromBufferAttribute(position, j); c.fromBufferAttribute(position, k);
        face.subVectors(c, b).cross(a.clone().sub(b)); // (c - b) x (a - b)
        const centre = a.clone().add(b).add(c).divideScalar(3);
        const outward = face.x * centre.x + face.z * centre.z, up = face.y;
        expect(outward > 0 || up > 0, `${name} face ${t} points inwards`).toBe(true);
      }
      // The crown's own colour (a leaf texture's average), lighter above than below.
      const colour = crown.getAttribute('color');
      let low = 9, high = 0;
      for (let i = 0; i < colour.count; i++) { const lum = colour.getY(i); low = Math.min(low, lum); high = Math.max(high, lum); }
      expect(high).toBeGreaterThan(low * 1.3);
      // Shared across every use.
      expect(distCrown(name)).toBe(crown);
    }
  });
});

describe('the far forest of the whole map', () => {
  const sections = MAP_SECTIONS;
  const start = performance.now();
  const parts = sections.map(section => scatter(terrain, section, true));
  const layoutMs = performance.now() - start;
  const pine = parts.flatMap(p => p.pine), broadleaf = parts.flatMap(p => p.broadleaf);

  it('plants the map with tens of thousands of trees, in a few tenths of a second', () => {
    console.log(`far forest: ${pine.length} pines + ${broadleaf.length} broadleaf from ${sections.length} sections in ${layoutMs.toFixed(0)} ms`);
    expect(pine.length + broadleaf.length).toBeGreaterThan(8000);
    expect(layoutMs).toBeLessThan(4000);
    const groups = distribute(pine, broadleaf);
    console.log('per species', speciesOrder.map(s => `${s} ${groups[s].length}`).join(', '));
    for (const name of speciesOrder) expect(groups[name].length).toBeGreaterThan(0);
  });

  it('plants every tree where the section that draws it close up plants it (no tree jumps when the view changes)', () => {
    for (const section of [sections[0], sections[Math.floor(sections.length / 2)], sections[sections.length - 3]]) {
      const full = scatter(terrain, section), only = scatter(terrain, section, true);
      expect(only.pine).toEqual(full.pine);
      expect(only.broadleaf).toEqual(full.broadleaf);
      expect(only.fern).toEqual([]);
    }
  });

  it('keeps every tree on the map and above the ground', () => {
    for (const tree of [...pine, ...broadleaf]) {
      expect(tree.x).toBeGreaterThanOrEqual(0); expect(tree.z).toBeGreaterThanOrEqual(0);
      expect(tree.size).toBeGreaterThan(0); expect(tree.width).toBeGreaterThan(0);
      expect(Number.isFinite(tree.y)).toBe(true);
    }
  });
});

describe('the far-level switch', () => {
  it('measures a cell in pixels the way the camera sees it', () => {
    // The default view (35 high) on a 904 px tall screen: about 30 pixels a cell; fully out, about three.
    expect(pixelsPerCell(30, 904)).toBeGreaterThan(24); expect(pixelsPerCell(30, 904)).toBeLessThan(36);
    expect(pixelsPerCell(340, 904)).toBeGreaterThan(2); expect(pixelsPerCell(340, 904)).toBeLessThan(4);
    // Farther out is always fewer pixels; a taller screen shows each cell bigger.
    expect(pixelsPerCell(100, 904)).toBeLessThan(pixelsPerCell(50, 904));
    expect(pixelsPerCell(100, 1440)).toBeGreaterThan(pixelsPerCell(100, 720));
  });
  it('holds a line between the near and far levels with a margin, so a zoom resting on it does not flicker', () => {
    expect(DIST_LEAVE).toBeGreaterThan(DIST_ENTER);
    expect(nextDistMode(false, DIST_ENTER + .5)).toBe(false);
    expect(nextDistMode(false, DIST_ENTER - .5)).toBe(true);
    expect(nextDistMode(true, DIST_LEAVE - .5)).toBe(true);
    expect(nextDistMode(true, DIST_LEAVE + .5)).toBe(false);
  });
  it('lies beyond the zoom the game is played at, and well inside the farthest', () => {
    // The default zoom and the closer ones keep the full trees (a 1080p screen: 35 high is the default).
    expect(nextDistMode(false, pixelsPerCell(35, 1080))).toBe(false);
    expect(nextDistMode(false, pixelsPerCell(70, 1080))).toBe(false);
    expect(nextDistMode(false, pixelsPerCell(340, 1080))).toBe(true);
  });
});

describe('the sections hide their own trees while the far forest draws them', () => {
  const trees = readFileSync(join(root, 'src/scene3d/VolumetricTrees.tsx'), 'utf8');
  it('does not build the sections\' trees while the far forest is up, and shows them again when it is not', () => {
    expect(trees).toContain('useDistForest()');
    expect(trees).toContain('visible={!dist}');
    expect(trees).toContain('if (!wanted) return null;');
  });
  it('draws the bushes and scrub with a smaller ball far out', () => {
    for (const file of ['Scene3D.tsx', 'GroundSurface.tsx']) {
      const source = readFileSync(join(root, 'src/scene3d', file), 'utf8');
      expect(source).toContain('geometry={far ? BUSH_FAR : BUSH_NEAR}');
    }
  });
});

describe('the far trees\' shadows', () => {
  it('are cast by crowns that the camera\'s pass never draws, only the sun\'s', () => {
    const mesh = new THREE.InstancedMesh(distCrown('oak'), shadowOnlyMaterial, 40);
    const undo = drawInShadowPassOnly(mesh, 40);
    const noop = [null, null, null, null, null, null, null] as unknown as Parameters<THREE.Object3D['onBeforeShadow']>;
    // Between frames, and so in the camera's pass: no instances (three draws nothing for none).
    expect(mesh.count).toBe(0);
    mesh.onBeforeShadow(...noop);
    expect(mesh.count).toBe(40);
    mesh.onAfterShadow(...noop);
    expect(mesh.count).toBe(0);
    // Still culled by the bounding sphere of every instance, not of none.
    expect(mesh.boundingSphere!.radius).toBeGreaterThan(0);
    undo();
    mesh.onBeforeShadow(...noop);
    expect(mesh.count).toBe(0);
    // It draws neither colour nor depth.
    expect(shadowOnlyMaterial.colorWrite).toBe(false);
    expect(shadowOnlyMaterial.depthWrite).toBe(false);
  });

  it('come from the far trees only, in High, and the near trees cast their own', () => {
    const source = readFileSync(join(root, 'src/scene3d/VolumetricTrees.tsx'), 'utf8');
    expect(source).toContain('{!near && leafShadows && <CrownShadows geometry={distCrown(species)} trees={trees} />}');
    expect(source).toContain('casts={near} />');
    expect(source).toContain('casts={near && leafShadows} />');
    expect(source).toContain('drawInShadowPassOnly(m, trees.length)');
  });
});
