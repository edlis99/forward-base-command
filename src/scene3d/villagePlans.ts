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

// Short frontages on the diagonal streets by the school and market, and
// back-to-back plots in the two town cores. Leave space for the eaves.
const tightPlots = new Set([
  '226,40', '224,46', '235,49', '232,52', '233,65',
  '223,154', '219,155', '226,154', '198,156', '203,156', '224,156', '220,156', '205,170',
]);
const narrow = (x: number, z: number) => tightPlots.has(x + ',' + z);

/** Plans (metres) of the two kinds of house whose chimneys smoke (see Ambience). */
export function cottagePlan(x: number, z: number, local = false) {
  const small = local && narrow(x, z);
  const width = hash2(x, z + 13), depth = hash2(x + 11, z);
  return { W: (small ? 7.64 : local ? 9.46 : 8.6) + width * 1.44, D: (small ? 8.95 : local ? 11 : 10.4) + depth * 1.48,
    zc: local ? -1.12 : -1.54, P: .58, E: (local ? 3.32 : 3.06) + hash2(x + 29, z + 7) * .32, pitch: .607 };
}
export function brickPlan(x: number, z: number, local = false) {
  const small = local && narrow(x, z);
  const height = hash2(x + 8, z + 67);
  return { W: (small ? 8.78 : local ? 10.64 : 9.4) + hash2(x, z + 13) * 1.27, D: (small ? 8.9 : local ? 10.56 : 10.0) + hash2(x + 11, z) * 1.45,
    zc: local ? -1.2 : -1.48, P: .72, E: local && height < .74 ? 6.42 : 3.72,
    pitch: .52, hip: hash2(x + 29, z + 7) > .42, hipRise: 3.08 };
}
export function utilityPlan(barn: boolean, x: number, z: number) {
  return barn ? { W: 12.64 + hash2(x, z + 13) * 1.32, D: 9.1 + hash2(x + 11, z) * .98, zc: -1.15, E: 4.26 }
    : { W: 12.24, D: 10.1, zc: -1.48, E: 5.0 + hash2(x + 11, z) * .57 };
}
/** Broader houses face the street with their eaves, not the short gable.
 * The projecting entry wing and its roof are offset towards one end. */
export function crossHouse(cell: TerrainCell, x: number, z: number) {
  if (cell.estate || !cell.settlementId || narrow(x, z) ||
      (cell.buildingKind !== 'house' && cell.buildingKind !== 'brick') || hash2(x + 19, z + 61) > .42) return null;
  const brick = cell.buildingKind === 'brick';
  return { W: 11.2 + hash2(x + 11, z) * 1.92, D: 9.18 + hash2(x, z + 13) * 1.06, zc: -1.32, P: .58,
    E: brick ? 6.42 : 3.46, pitch: brick ? .52 : .62, wing: hash2(x + 4, z + 19) > .5 ? 2.5 : -2.5 };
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
