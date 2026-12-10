import * as THREE from 'three';
import type { ForestSpecies } from './ForestMeshes';

/** One tree (or village tree) of the map: where it stands, how big it is and how it is turned. */
export interface TreePlacement {
  x: number; y: number; z: number; size: number; width: number; yaw: number; rank: number;
  /** Fixed species (village trees); forest trees take theirs from their rank. */
  species?: ForestSpecies;
}

export const speciesOrder: ForestSpecies[] = ['pine', 'spruce', 'birch', 'oak', 'alder', 'apple'];

export interface Positioned { key: string; tree: TreePlacement; }
export type SpeciesGroups = Record<ForestSpecies, Positioned[]>;

/** Sorts the map's pines and broadleaf trees into their species (by rank, unless a tree has its own). */
export function distribute(pine: TreePlacement[], broadleaf: TreePlacement[]): SpeciesGroups {
  const result = { pine: [], spruce: [], birch: [], oak: [], alder: [], apple: [] } as SpeciesGroups;
  pine.forEach((tree, index) => {
    const species = tree.species ?? (tree.rank < .19 ? 'spruce' : 'pine');
    result[species].push({ tree, key: `p${index}` });
  });
  broadleaf.forEach((tree, index) => {
    const species = tree.species ?? (tree.rank < .48 ? 'birch' : tree.rank < .83 ? 'oak' : 'alder');
    result[species].push({ tree, key: `b${index}` });
  });
  return result;
}

/**
 * The tint of one tree: a little lighter or darker from tree to tree, and (for foliage) a little yellower or
 * bluer, so a wood is not one flat green. Bark only varies in brightness.
 */
export function treeTint(tree: TreePlacement, wood: boolean, out: THREE.Color): THREE.Color {
  const shade = .85 + .18 * tree.rank;
  const hue = wood ? 0 : (((tree.rank * 7.31) % 1) - .5) * .1;
  return out.setRGB(shade * (1 + hue), shade, shade * (1 - hue));
}

/** The matrix that stands a unit-tall tree model where this tree stands (the width is independent of the height). */
export function treeMatrix(tree: TreePlacement, dummy: THREE.Object3D): THREE.Matrix4 {
  dummy.position.set(tree.x, tree.y, tree.z);
  dummy.rotation.set(0, tree.yaw, 0);
  dummy.scale.set(tree.width, tree.size, tree.width);
  dummy.updateMatrix();
  return dummy.matrix;
}
