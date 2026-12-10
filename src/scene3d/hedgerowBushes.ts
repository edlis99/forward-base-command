import type { TerrainCell } from '../game/types';
import type { MapSection } from './mapSections';
import { fbm, hash2 } from './terrainHeight';

/** One bush of a hedgerow: where it stands, how big it is (an ellipsoid's three radii), and its green. */
export interface Bush { x: number; z: number; sx: number; sy: number; sz: number; rot: number; tint: number }

/**
 * The bushes of the hedgerows in one section of the map: seven to a hedgerow cell, and here and there a tree.
 *
 * Seven bushes of one size in every cell make a hedge that reads as a string of the same ball, each cell
 * like the last, and a column of hedgerow cells makes a hedge as straight as a ruler. So the hedge swells and
 * thins along its length and wanders to either side of its cells (slow noise over the map, so neighbouring
 * cells go together), and now and then a tree stands up out of it, taller and darker than the bushes round it.
 */
export function hedgerowBushes(terrain: TerrainCell[][], section: MapSection): Bush[] {
  const out: Bush[] = [];
  for (let y = section.y; y < section.y + section.height; y++) for (let x = section.x; x < section.x + section.width; x++) {
    if (terrain[y][x].type !== 'hedgerow') continue;
    const seed = (x * 91 + y * 47) % 997;
    // Fuller here, thinner there; the height follows at half the strength, so a thin hedge stays a hedge.
    const swell = 0.8 + 0.55 * fbm(x * 0.45 + 3.1, y * 0.45 + 7.9);
    // The whole hedge leans one way or the other, by up to half a cell, and the lean changes every few cells.
    const lean = (u: number, v: number) => Math.max(-0.5, Math.min(0.5, (fbm(u, v) - 0.47) * 1.5));
    const wanderX = lean(x * 0.37 + 17.3, y * 0.37 + 2.9), wanderZ = lean(x * 0.37 + 5.1, y * 0.37 + 23.7);
    for (let i = 0; i < 7; i++) {
      const a = seed + i * 137;
      out.push({
        x: x + 0.15 + ((a * 17) % 70) / 100 + wanderX,
        z: y + 0.15 + ((a * 29) % 70) / 100 + wanderZ,
        // A hedge two or three soldiers high (a soldier is .27 of a cell), a cell or so across.
        sx: (0.40 + ((a * 11) % 22) / 100) * swell,
        sy: (0.40 + ((a * 7) % 20) / 100) * (1 + (swell - 1) * 0.5),
        sz: (0.36 + ((a * 19) % 24) / 100) * swell,
        rot: ((a * 13) % 360) * Math.PI / 180,
        tint: 0.82 + ((a * 5) % 28) / 100,
      });
    }
    // A tree in one cell in seven: about five soldiers high, a crown as wide as a bush.
    if (hash2(x * 5.3 + 1.7, y * 2.9 + 4.1) < 1 / 7) {
      const t = hash2(x * 3.1 + 8.3, y * 6.7 + 2.2), u = hash2(x * 9.7 + 5.9, y * 1.3 + 3.3);
      out.push({
        x: x + 0.3 + t * 0.4 + wanderX,
        z: y + 0.3 + u * 0.4 + wanderZ,
        sx: 0.40 + t * 0.12,
        sy: 0.80 + u * 0.25,
        sz: 0.40 + u * 0.12,
        rot: t * Math.PI * 2,
        tint: 0.66 + u * 0.16,
      });
    }
  }
  return out;
}
