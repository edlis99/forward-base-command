import * as THREE from 'three';

/** A unit icosahedron shaded as a smooth ball: every normal points away from the centre. */
function ball(detail: number): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) normal.setXYZ(i, position.getX(i), position.getY(i), position.getZ(i));
  normal.needsUpdate = true;
  return geometry;
}

/**
 * The shrubs of the ground (the bushes of the hedgerows, the scrub of the fields): 180 triangles each, close up.
 * Far out (viewLod.ts) a bush is a pixel or two and its twenty-triangle ball is as good: ten thousand hedge
 * bushes cost two million triangles in the one case and a fifth of a million in the other. Both are shared by
 * every section's meshes, and never disposed with them.
 */
export const BUSH_NEAR = ball(2);
export const BUSH_FAR = ball(0);
