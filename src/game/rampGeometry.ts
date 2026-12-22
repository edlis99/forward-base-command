import { CELL_SIZE } from './constants';
import { armourInPlay } from './spatialGrid';
import type { GameState, Unit } from './types';

// Cells. The ramp pivots at the rear of a hull facing local +X.
export const HATCH = .218, SILL = .062, DEPTH = .108;

type HullEndpoint = Pick<Unit, 'type' | 'pos' | 'transfer'>;

// The hull occupies a small part of a terrain cell. Test the actual segment,
// transformed into the vehicle's frame, against its sides, ends and roof.
// Both factions have the same collision volumes.
export function crossesHull(vehicle: Unit, from: HullEndpoint, to: HullEndpoint) {
  const x = (to.pos.x - vehicle.pos.x) / CELL_SIZE;
  const z = (to.pos.y - vehicle.pos.y) / CELL_SIZE;
  const dx = (from.pos.x - to.pos.x) / CELL_SIZE;
  const dz = (from.pos.y - to.pos.y) / CELL_SIZE;
  // Broad phase. All hulls fit in a circle of radius .28 cells.
  if (Math.abs(x*dz - z*dx) ** 2 > .28**2 * (dx*dx + dz*dz)) return false;
  const c = Math.cos(vehicle.facing), s = Math.sin(vehicle.facing);
  let near = 0, far = 1;
  function intersects(p: number, d: number, min: number, max: number) {
    if (Math.abs(d) < 1e-8) return p > min && p < max;
    const a = (min - p) / d, b = (max - p) / d;
    near = Math.max(near, Math.min(a,b));
    far = Math.min(far, Math.max(a,b));
    return near < far;
  }
  const along = c*x + s*z, across = c*z - s*x;
  const vx = c*dx + s*dz, vz = c*dz - s*dx;
  const muzzle = from.type === 'helicopter' ? 1.05 : (from.type === 'infantry' ? .11 : .12) + (from.transfer?.lift ?? 0);
  const aim = to.type === 'helicopter' ? 1.05 : .08 + (to.transfer?.lift ?? 0);
  if (vehicle.type === 'apc') {
    // At the rear the sill projects just beyond the hull. A shot from
    // behind can reach the first exposed step, one through the cabin cannot.
    return intersects(along, vx, -HATCH + .002, .234) &&
      intersects(across, vz, -.093, .093) && intersects(aim, muzzle - aim, .056, .17);
  }
  // A tank's low hull and narrower turret leave room for fire above each.
  if (intersects(along, vx, -.24, .12) && intersects(across, vz, -.112, .112) &&
      intersects(aim, muzzle - aim, .014, .087)) return true;
  near = 0; far = 1;
  return intersects(along, vx, -.16, .052) && intersects(across, vz, -.084, .084) &&
    intersects(aim, muzzle - aim, .087, .154);
}

/** Check on spotting, automatic acquisition and again at the actual shot.
 * A contact shared by another observer never grants a clear line of fire. */
export function screenedByArmour(state: GameState, observer: Unit, target: Unit) {
  if (target.type !== 'infantry' && observer.type !== 'infantry') return false;
  for (const vehicle of armourInPlay(state)) {
    if (vehicle === observer || vehicle === target || !vehicle.alive) continue;
    if (crossesHull(vehicle, observer, target)) return true;
  }
  return false;
}
