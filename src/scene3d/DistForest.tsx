import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { TerrainCell } from '../game/types';
import { distCrown } from './ForestMeshes';
import { scatter } from './forestLayout';
import { MAP_SECTIONS } from './mapSections';
import { distribute, speciesOrder, treeMatrix, treeTint, type TreePlacement } from './treePlacement';
import { setDistForestReady, useDistForest } from './viewLod';

/**
 * Every tree of the map, drawn as a light closed crown (ForestMeshes.distCrown), for the view far out. The whole
 * forest is six instanced meshes, one a species, instead of the sections' hundreds of meshes (each tree there is
 * a trunk, limbs and a hundred leaf cards, 258 triangles, drawn again for the sun's shadow); the sections' own
 * trees hide while this shows. The trees stand where the sections put them, from the same layout.
 *
 * Laid out in the background a few sections at a time once the battle has begun, so it is ready when the player
 * first zooms out, and never costs a frame more than a few milliseconds.
 */
const material = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: .95, metalness: 0, emissive: new THREE.Color('#354b32'), emissiveIntensity: .05,
});
const START_DELAY = 1500, SLICE_MS = 5, SLICE_GAP = 24;

function buildForest(pine: TreePlacement[], broadleaf: TreePlacement[], shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'dist-forest';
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
    // The trees lie all over the map and the layer is drawn only when most of it is in view: no culling to work out.
    mesh.frustumCulled = false;
    mesh.castShadow = shadows;
    mesh.receiveShadow = false;
    mesh.raycast = () => null;
    mesh.name = `dist-${species}`;
    group.add(mesh);
  }
  return group;
}

export function DistForest({ terrain, highQuality }: { terrain: TerrainCell[][]; highQuality: boolean }) {
  const showing = useDistForest();
  const [forest, setForest] = useState<THREE.Group | null>(null);
  // Laid out slice by slice, a few milliseconds at a time.
  useEffect(() => {
    let cancelled = false, timer = 0, next = 0;
    const pine: TreePlacement[] = [], broadleaf: TreePlacement[] = [];
    const slice = () => {
      if (cancelled) return;
      const start = performance.now();
      while (next < MAP_SECTIONS.length && performance.now() - start < SLICE_MS) {
        const part = scatter(terrain, MAP_SECTIONS[next++], true);
        for (const tree of part.pine) pine.push(tree);
        for (const tree of part.broadleaf) broadleaf.push(tree);
      }
      if (next < MAP_SECTIONS.length) { timer = window.setTimeout(slice, SLICE_GAP); return; }
      setForest(buildForest(pine, broadleaf, true));
    };
    timer = window.setTimeout(slice, START_DELAY);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [terrain]);
  useEffect(() => () => {
    forest?.traverse(object => { if ((object as THREE.InstancedMesh).isInstancedMesh) (object as THREE.InstancedMesh).dispose(); });
  }, [forest]);
  useEffect(() => {
    setDistForestReady(!!forest);
    return () => setDistForestReady(false);
  }, [forest]);
  // The sun's shadow of the crowns: in High only, as for the sections' leaves.
  useEffect(() => {
    forest?.traverse(object => { if ((object as THREE.InstancedMesh).isInstancedMesh) object.castShadow = highQuality; });
  }, [forest, highQuality]);
  if (!forest) return null;
  return <primitive object={forest} visible={showing} />;
}
