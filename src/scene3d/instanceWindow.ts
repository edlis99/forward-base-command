import { Box3, Vector3, type InstancedMesh, type Frustum, type InstancedBufferAttribute } from 'three';

interface Bin { bounds: Box3; indices: number[]; active: boolean }

/**
 * A section can be half a kilometre wide. In the street view a single
 * visible window used to draw every frame and balcony in the section.
 * Keep one instanced draw, and compact only when a bin enters or leaves.
 * The original full bounding sphere stays valid while orbiting back.
 */
export function instanceWindow(mesh: InstancedMesh) {
  const size = mesh.count;
  const matrices = mesh.instanceMatrix.array.slice();
  const colors = mesh.instanceColor?.array.slice();
  const bins = new Map<number, Bin>();
  const point = new Vector3();
  for (let i = 0; i < size; i++) {
    point.fromArray(matrices, i * 16 + 12);
    const key = Math.floor(point.x / 4) + Math.floor(point.z / 4) * 1024;
    let bin = bins.get(key);
    if (!bin) {
      bin = { bounds: new Box3(), indices: [], active: false };
      bins.set(key, bin);
    }
    bin.bounds.expandByPoint(point);
    bin.indices.push(i);
  }
  // Include full roof spans and shadows from a nine-storey block.
  for (const bin of bins.values()) {
    bin.bounds.min.add(new Vector3(-4.5, -2, -3.8));
    bin.bounds.max.add(new Vector3(2, 2, 2));
  }
  let previous = -1;
  return (view: Frustum, limit = size) => {
    let changed = limit !== previous;
    previous = limit;
    if (!limit) { mesh.count = 0; return; }
    for (const bin of bins.values()) {
      const active = view.intersectsBox(bin.bounds);
      if (bin.active !== active) changed = true;
      bin.active = active;
    }
    if (!changed) return;
    let n = 0;
    for (const bin of bins.values()) {
      if (!bin.active) continue;
      for (const i of bin.indices) {
        if (i >= limit) break;
        mesh.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), n * 16);
        if (colors && mesh.instanceColor) mesh.instanceColor.array.set(colors.subarray(i * 3, i * 3 + 3), n * 3);
        n++;
      }
    }
    mesh.count = n;
    if (!n) return;
    const upload = (attribute: InstancedBufferAttribute) => {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, n * attribute.itemSize);
      attribute.needsUpdate = true;
    };
    upload(mesh.instanceMatrix);
    if (mesh.instanceColor) upload(mesh.instanceColor);
  };
}
