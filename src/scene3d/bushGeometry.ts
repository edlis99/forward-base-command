import * as THREE from 'three';

/**
 * Interleaved branches bending away from a shared centre. The overlapping
 * sprays use the cutout side of the tree atlas. Normals follow the bush,
 * so neighbouring leaves in a clump pick up the same light from the sky.
 */
function shrub(count: number) {
  const pos: number[] = [], uv: number[] = [], normals: number[] = [], index: number[] = [];
  for (let k = 0; k < count; k++) {
    const t = (k + .5) / count, a = k * 2.4, cos = Math.cos(a), sin = Math.sin(a);
    const reach = .55 * (1 - t * t), y = t * 1.33 - .56;
    const spread = (.76 - t * .23) * (count < 10 ? 1.36 : 1);
    const normal = new THREE.Vector3(cos, .55 + t, sin).normalize();
    const start = pos.length / 3;
    for (const [u, v] of [[-1,-1], [1,-1], [1,1], [-1,1]]) {
      const along = reach + v * (.27 + t * .28), across = u * spread;
      pos.push(cos * along - sin * across, y + v * (.61 - t * .27) + .13 * u * cos, sin * along + cos * across);
      uv.push(u > 0 ? .99 : .51, v > 0 ? 1 : 0);
      normals.push(normal.x, normal.y, normal.z);
    }
    index.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

// The geometry is shared across sections. The two versions cost 38 and
// 16 triangles, compared to 180 and 20 for the old solid volumes.
export const BUSH_NEAR = shrub(19);
export const BUSH_FAR = shrub(8);
