import type { TerrainCell } from '../game/types';
import type { MapSection } from './mapSections';
import { SETTLEMENTS } from '../game/maps/settlements';
import { fbm, groundHeightAt, hash2 } from './terrainHeight';
import { villageTrees } from './villageTrees';
import type { TreePlacement } from './treePlacement';

export const TREE_SCALE = 0.48;
const TAU = Math.PI * 2;

export interface NatureLayout {
  pine: TreePlacement[];
  broadleaf: TreePlacement[];
  fern: TreePlacement[];
  shrub: TreePlacement[];
  grass: TreePlacement[];
}

// Landscape-specific forest mix: pine-dominated stands in the Gailiūnai / Didžiasalis
// belt; birch, oak and alder dominate many other woods. This is art direction,
// not a cadastral forest-species survey.
const pineCentres = SETTLEMENTS.filter(s => s.id === 'gailiunai' || s.id === 'didziasalis');
export function pineProbability(x: number, z: number): number {
  const influence = Math.max(0, ...pineCentres.map(s => {
    const radius = 30 + Math.min(s.rx, s.ry) * .7;
    const d = Math.hypot(x - s.x, z - s.y);
    return Math.exp(-.5 * (d / radius) ** 2);
  }));
  const localMix = (fbm(x * .05 + 40, z * .05 + 13) - .5) * .16;
  return Math.max(.18, Math.min(.89, .30 + .56 * influence + localMix));
}

/**
 * What grows in one section of the map: trees in every forest cell (and the village trees), and, unless only the
 * trees are wanted, the forest floor's ferns, shrubs and grass. Every plant's place comes from its cell alone, so a
 * tree stands in the same spot whichever section or layer asks for it.
 */
export function scatter(terrain: TerrainCell[][], section: MapSection, treesOnly = false): NatureLayout {
  const result: NatureLayout = { pine: [], broadleaf: [], fern: [], shrub: [], grass: [] };
  const push = (kind: keyof NatureLayout, x: number, z: number, salt: number, height: number, width: number) => {
    const xx = x + .12 + hash2(x + salt * 2, z + salt) * .76;
    const zz = z + .12 + hash2(x + salt, z + salt * 3) * .76;
    result[kind].push({
      x: xx, z: zz, y: groundHeightAt(terrain, xx, zz) + .006,
      size: height, width,
      yaw: hash2(x + salt * 7, z + salt * 11) * TAU,
      rank: hash2(x + salt * 13, z + salt * 17),
    });
  };
  for (let z = section.y; z < section.y + section.height; z++)
    for (let x = section.x; x < section.x + section.width; x++) {
      if (terrain[z][x].type !== 'forest') { villageTrees(terrain, x, z, result.broadleaf); continue; }
      // Nothing grows on a speck of land in the middle of a lake: a forest cell nearly surrounded by water.
      let wet = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const around = terrain[z + dz]?.[x + dx];
        if ((dx || dz) && around && (around.type === 'water' || around.bridge)) wet++;
      }
      if (wet >= 5) continue;
      const edge = terrain[z - 1]?.[x]?.type !== 'forest'
        || terrain[z + 1]?.[x]?.type !== 'forest'
        || terrain[z]?.[x - 1]?.type !== 'forest'
        || terrain[z]?.[x + 1]?.type !== 'forest';
      const trees = hash2(x + 39, z + 81) < .40 ? 2 : 1;
      for (let n = 0; n < trees; n++) {
        if (hash2(x + n * 101, z + n * 173) < .07) continue;
        const salt = 19 + n * 31;
        const pine = hash2(x + salt, z + salt * 2) < pineProbability(x, z);
        const size = ((pine ? 3.35 : 2.75) + hash2(x + n * 47, z + n * 63) * (pine ? 1.6 : 1.25)) * TREE_SCALE;
        push(pine ? 'pine' : 'broadleaf', x, z, salt, size, size * (pine ? .64 : .86));
      }
      if (treesOnly) continue;
      if (hash2(x + 427, z + 213) < (edge ? .65 : .30))
        push('fern', x, z, 79, .32 + hash2(x + 51, z + 33) * .27, 1);
      if (hash2(x + 277, z + 33) < (edge ? .54 : .18))
        push('shrub', x, z, 37, .29 + hash2(x + 57, z + 25) * .25, 1);
      if (hash2(x + 13, z + 239) < .68)
        push('grass', x, z, 67, .28 + hash2(x + 9, z + 203) * .38, 1);
    }
  return result;
}
