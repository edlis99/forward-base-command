import { TerrainCell } from '../game/types';
import { hash2 } from './terrainHeight';

/**
 * Metres to map cells. A cell is about 16 m: the tank model is 0.5 cell long
 * (about 8 m with its gun) and 0.16 cell (2.5 m) tall. Village buildings,
 * yards and cover props are modelled in metres at real size, so a cottage
 * ridge stands about three tank heights tall and a hay bale is shoulder high.
 */
export { METRE } from './worldScale';

/** Paved seating in place of vegetable beds on some residential plots.
 * The apple tree keeps the back left corner. The path enters from +z. */
export function patioPlan(cell: TerrainCell, x: number, z: number) {
  if (!cell.settlementId || cell.yard !== 'garden') return null;
  const layout = hash2(x + 79, z + 113);
  const urban = cell.settlementId === 'leipalingis' || cell.settlementId === 'seirijai';
  if (layout >= (urban ? .4 : .26)) return null;
  return layout < .2 ? { x: 2.65, z: -2.8, pergola: true } : { x: -2.16, z: .6, pergola: false };
}

/** Plans (metres) of the two kinds of house whose chimneys smoke (see Ambience). */
export function cottagePlan(x: number, z: number, local = false) {
  if (local) return { W: 7.52 + hash2(x, z + 13) * 1.36, D: 10.1 + hash2(x + 11, z) * 1.74, zc: -1.53, P: .58, E: 3.03, pitch: .716 };
  return { W: 6.4 + hash2(x, z + 13) * 1.2, D: 9.4 + hash2(x + 11, z) * 1.8, zc: -2.4, P: .55, E: 2.55 + hash2(x + 29, z + 7) * .35, pitch: .8 };
}
export function brickPlan(x: number, z: number, local = false) {
  if (local) return { W: 9.16 + hash2(x, z + 13) * 1.51, D: 9.25 + hash2(x + 11, z) * 1.46, zc: -1.47, P: .72,
    E: hash2(x + 8, z + 67) < .49 ? 6.08 : 3.57, pitch: .56, hip: hash2(x + 29, z + 7) > .42, hipRise: 2.92 };
  return { W: 8.2 + hash2(x, z + 13) * .8, D: 9.0 + hash2(x + 11, z) * 1.2, zc: -2.3, P: .7, E: 3.5, pitch: .7, hip: hash2(x + 29, z + 7) > .62, hipRise: 3.2 };
}
/** Broader houses face the street with their eaves, not the short gable.
 * The projecting entry wing and its roof are offset towards one end. */
export function crossHouse(cell: TerrainCell, x: number, z: number) {
  if (cell.estate || !cell.settlementId ||
      (cell.buildingKind !== 'house' && cell.buildingKind !== 'brick') || hash2(x + 19, z + 61) > .42) return null;
  const brick = cell.buildingKind === 'brick';
  return { W: 11.2 + hash2(x + 11, z) * 1.92, D: 8.15 + hash2(x, z + 13) * 1.18, zc: -1.27, P: .58,
    E: brick ? 5.96 : 3.06, pitch: brick ? .52 : .68, wing: hash2(x + 4, z + 19) > .5 ? 2.5 : -2.5 };
}
/** Ridge height of a pitched roof over a span (as built by `pitched`: 10 cm of roof over the attic). */
const ridgeHeight = (eave: number, span: number, pitch: number) => eave + span / 2 * Math.tan(pitch) + .1;
/** A house's chimney in its cell's local frame (metres) and the height of its top, or null. */
export function chimneyOf(cell: TerrainCell, x: number, z: number): { lx: number; lz: number; top: number } | null {
  if (cell.type !== 'urban' || cell.estate) return null;
  const local = !!cell.settlementId;
  const cross = crossHouse(cell, x, z);
  if (cross) return { lx: -cross.wing, lz: cross.zc - .34, top: ridgeHeight(cross.P + cross.E, cross.D, cross.pitch) + .89 };
  if ((cell.buildingKind ?? 'house') === 'house') {
    const p = cottagePlan(x, z, local);
    return { lx: .35, lz: p.zc - .4, top: ridgeHeight(p.P + p.E, p.W, p.pitch) + .75 };
  }
  if (cell.buildingKind === 'brick') {
    const p = brickPlan(x, z, local);
    return { lx: -p.W * .18, lz: p.zc - .6, top: (p.hip ? p.P + p.E + p.hipRise : ridgeHeight(p.P + p.E, p.W, p.pitch)) + .7 };
  }
  return null;
}
