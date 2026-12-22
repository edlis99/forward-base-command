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

/** Inspection is a local view preference. It never selects a unit, issues a
 * command, or changes the visibility of an enemy. */
export function toggleInspection(input: InputState, units: Unit[]) {
  if (input.inspectionId) {
    delete input.inspectionId;
    return;
  }
  const eligible = units.filter(u => u.selected && controllable(u));
  const subject = eligible.find(u => u.ramp) ?? eligible.find(u => u.type === 'apc' && u.passengers.length) ??
    eligible.find(u => u.type === 'apc') ?? eligible[0];
  if (!subject) return;
  delete input.cameraFocus;
  input.followSelection = false;
  input.inspectionId = subject.id;
}

export function inspectedUnit(input: InputState, units: Unit[]) {
  if (!input.inspectionId) return null;
  const unit = units.find(u => u.id === input.inspectionId);
  if (!input.cameraFocus && !input.followSelection && !input.isPanning && !panKeys.some(k => input.keys.has(k)) &&
      unit?.selected && controllable(unit)) return unit;
  delete input.inspectionId;
  return null;
}

export function inspectionFrame(unit: Unit, orbit: number) {
  const pose = drawPose(unit);
  const rear = unit.type === 'apc' ? .14 : 0;
  // Look back along the boarding lane from the rear quarter. The offset
  // rotates with the chassis, while orbit stays under the player's control.
  return {
    x: pose.x / CELL_SIZE - Math.cos(pose.facing) * rear,
    z: pose.y / CELL_SIZE - Math.sin(pose.facing) * rear,
    yaw: orbit - (unit.type === 'infantry' ? 0 : pose.facing),
    height: unit.type === 'helicopter' ? 1.2 : unit.type === 'infantry' ? .056 + (pose.lift ?? unit.transfer?.lift ?? 0) : .084,
    distance: unit.type === 'infantry' ? .72 : unit.type === 'helicopter' ? 2.45 : 1.32,
  };
}
