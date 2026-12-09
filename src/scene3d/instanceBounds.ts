import type * as THREE from 'three';

/**
 * Tell an instanced mesh that its instances have been placed or moved.
 *
 * three.js works out an instanced mesh's culling sphere once, from the instance matrices it holds when it is first
 * drawn, and keeps it. A mesh whose matrices an effect fills in afterwards, once a frame may already have been drawn
 * with them all still at the origin, keeps a sphere of radius one at the origin: it is culled wherever the camera
 * looks (anywhere but the map's corner), and nothing of it shows, while its shadow, drawn from the sun's view, still
 * falls on the ground. Call this whenever the matrices (or colours) have been set.
 */
export function refitInstances(mesh: THREE.InstancedMesh | null | undefined) {
  if (!mesh) return;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}
