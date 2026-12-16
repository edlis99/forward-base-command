import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { boughTexture, forestGeometry, middleTree } from '../scene3d/ForestMeshes';
import { prepareColourMap } from '../scene3d/materials';
import { MAP_SECTIONS, retainSections } from '../scene3d/mapSections';
import { speciesOrder } from '../scene3d/treePlacement';

describe('trees at playing distance', () => {
  it.each(speciesOrder)('keeps %s in scale with an opaque 3D crown and one shared mesh', species => {
    const geometry = middleTree(species);
    const detailed = forestGeometry(species, 0, 'far');
    const count = geometry.index!.count;
    expect(count / 3).toBeLessThanOrEqual(130);
    expect(count).toBeLessThan((detailed.wood.index!.count + detailed.leaves.index!.count) * .65);
    expect(geometry).toBe(middleTree(species));
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.y).toBeLessThanOrEqual(0);
    expect(geometry.boundingBox!.max.y).toBeCloseTo(1, 3);
    const size = geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(Math.min(size.x, size.z)).toBeGreaterThan(.48);
    expect(Math.max(size.x, size.z)).toBeLessThan(1.42);
    const pos = geometry.getAttribute('position');
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(pos, geometry.index!.getX(i));
      b.fromBufferAttribute(pos, geometry.index!.getX(i + 1));
      c.fromBufferAttribute(pos, geometry.index!.getX(i + 2));
      // A whorl has an upper and a lower fan. The shared rim is lit
      // upwards, so check the unshared pole of each fan for winding.
      const pole = i % 6 === 0 ? 1 : 2;
      n.fromBufferAttribute(geometry.getAttribute('normal'), geometry.index!.getX(i + pole));
      expect(b.sub(a).cross(c.sub(a)).dot(n)).toBeGreaterThan(0);
    }
  });

  it('filters colour variation without alpha overdraw', () => {
    const texture = boughTexture();
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.image.data.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
    texture.dispose();
  });

  it('does not re-upload the same texture as new map sections arrive', () => {
    const texture = new THREE.Texture();
    const before = texture.version;
    for (let i = 0; i < 50; i++) prepareColourMap(texture, true, 4);
    expect(texture.version).toBe(before + 1);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    prepareColourMap(texture, false, 1, false);
    expect(texture.version).toBe(before + 2);
    expect(texture.flipY).toBe(false);
  });
});

it('reuses the last strip on short pans with a bounded cost and drops it on jumps', () => {
  const first = MAP_SECTIONS.slice(0, 9);
  const next = MAP_SECTIONS.slice(3, 12);
  const mounted = retainSections(next, first);
  expect(mounted).toHaveLength(12);
  expect(new Set(mounted).size).toBe(12);
  expect(first.every(section => mounted.includes(section))).toBe(true);
  expect(retainSections(MAP_SECTIONS.slice(8, 15), mounted)).toHaveLength(11);
  const distant = MAP_SECTIONS.slice(70, 79);
  expect(retainSections(distant, mounted)).toEqual(distant);
  expect(retainSections(MAP_SECTIONS, mounted)).toEqual(MAP_SECTIONS);
});
