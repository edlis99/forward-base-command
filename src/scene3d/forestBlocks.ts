import * as THREE from 'three';
import { clusterMap, distCrown } from './ForestMeshes';
import { SECTION_SIZE, type MapSection } from './mapSections';
import { distribute, speciesOrder, treeMatrix, treeTint, type TreePlacement } from './treePlacement';

const material = new THREE.MeshStandardMaterial({
  map: clusterMap, vertexColors: true, roughness: .95, metalness: 0, emissive: new THREE.Color('#354b32'), emissiveIntensity: .05,
});

/** Limit overview rendering to the blocks intersecting the camera or the shadow frustum. */
export function addForestBlock(group: THREE.Group, pine: TreePlacement[], broadleaf: TreePlacement[]) {
  const groups = distribute(pine, broadleaf), dummy = new THREE.Object3D(), tint = new THREE.Color();
  for (const species of speciesOrder) {
    const trees = groups[species];
    if (!trees.length) continue;
    const mesh = new THREE.InstancedMesh(distCrown(species), material, trees.length);
    trees.forEach(({ tree }, i) => {
      mesh.setMatrixAt(i, treeMatrix(tree, dummy));
      mesh.setColorAt(i, treeTint(tree, false, tint));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // Include each rotated and scaled crown in the culling bounds.
    mesh.computeBoundingSphere();
    mesh.receiveShadow = false;
    mesh.raycast = () => null;
    mesh.name = `dist-${species}`;
    group.add(mesh);
  }
}

const BLOCK = 2 * SECTION_SIZE;

export function forestBlockId(section: MapSection) {
  return Math.floor(section.x / BLOCK) + ':' + Math.floor(section.y / BLOCK);
}
