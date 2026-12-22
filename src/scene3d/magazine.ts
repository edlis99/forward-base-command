import type { BufferGeometry } from 'three';

/** Both bundled rifles have separate magazine shells but the GLB merges
 * them with the stock by paint. Weld duplicate normal/UV seams just for
 * identifying the pieces, preserving the original face indices and UVs. */
export function magazineFaces(geometry: BufferGeometry) {
  const p = geometry.attributes.position;
  const n = geometry.index?.count ?? p.count;
  const index = (i: number) => geometry.index?.getX(i) ?? i;
  const parent = new Int32Array(p.count);
  const weld = new Map<string, number>();
  for (let i=0; i<p.count; i++) {
    const key = [p.getX(i),p.getY(i),p.getZ(i)].map(x => Math.round(x*1e5)).join('/');
    parent[i] = weld.get(key) ?? i;
    weld.set(key,parent[i]);
  }
  const root = (i: number) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  for (let i=0; i<n; i+=3) {
    const a = root(index(i));
    parent[root(index(i+1))] = a;
    parent[root(index(i+2))] = a;
  }
  // Coordinates are normalized to a .135-unit rifle pointing along +X.
  // Include the SCAR's base plate, which is painted separately.
  const pieces = new Set<number>();
  for (let i=0; i<p.count; i++) {
    if (p.getY(i)<-.015 && Math.abs(p.getX(i))<.015) pieces.add(root(i));
  }
  const fixed: number[] = [], magazine: number[] = [];
  for (let i=0; i<n; i++) {
    const j = index(i);
    (pieces.has(root(j)) ? magazine : fixed).push(j);
  }
  return {fixed, magazine};
}
