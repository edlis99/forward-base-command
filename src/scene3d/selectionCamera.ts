import { CELL_SIZE } from '../game/constants';
import { controllable } from '../game/selection';
import type { InputState, Unit } from '../game/types';
import { drawPose } from './battleFrame';

const panKeys = ['w', 'a', 's', 'd', 'arrowup', 'arrowleft', 'arrowdown', 'arrowright', 'home'];

/** Use the rendered formation bounds, so gradual turns are smooth and a
 * large infantry group cannot pull a single selected vehicle off screen. */
export function followBounds(input: InputState, units: Unit[]) {
  if (!input.followSelection) return null;
  if (input.cameraFocus || panKeys.some(k => input.keys.has(k))) {
    input.followSelection = false;
    return null;
  }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const unit of units) {
    if (!unit.selected || !controllable(unit)) continue;
    const {x, y} = drawPose(unit);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    z0 = Math.min(z0, y); z1 = Math.max(z1, y);
  }
  if (x1 < x0) {
    input.followSelection = false;
    return null;
  }
  return {
    x: (x0 + x1) / (2 * CELL_SIZE), z: (z0 + z1) / (2 * CELL_SIZE),
    span: Math.hypot(x1 - x0, z1 - z0) / CELL_SIZE,
  };
}

export function approachFormation(target: {x: number; z: number}, bounds: {x: number; z: number}, distance: number, dt: number) {
  const dx = bounds.x - target.x, dz = bounds.z - target.z;
  // A distant selection should not mount every intervening map section.
  const blend = dx * dx + dz * dz > distance * distance ? 1 : 1 - Math.exp(-Math.min(.1, dt) * 11);
  target.x += dx * blend;
  target.z += dz * blend;
}
