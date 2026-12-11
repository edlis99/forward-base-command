import * as THREE from 'three';

/** Writes no colour and no depth: a mesh with this material is seen by nothing, and is there for the sun's shadow. */
export const shadowOnlyMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/**
 * Leaves an instanced mesh to the sun's shadow pass alone. Drawn in the camera's pass too it would cost its full
 * triangles and a draw call for nothing (it is invisible), so it holds `count` instances only while the shadow
 * pass draws it: set just before each shadow draw, none after it. A draw of no instances is skipped by three.
 * Returns what undoes it.
 */
export function drawInShadowPassOnly(mesh: THREE.InstancedMesh, count: number): () => void {
  // The bounding sphere (for culling) is that of every instance.
  mesh.count = count;
  mesh.computeBoundingSphere();
  mesh.onBeforeShadow = () => { mesh.count = count; };
  mesh.onAfterShadow = () => { mesh.count = 0; };
  mesh.count = 0;
  return () => { mesh.onBeforeShadow = mesh.onAfterShadow = () => {}; };
}
