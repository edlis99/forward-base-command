import { CELL_SIZE } from './constants';
import { DEPTH, HATCH, SILL } from './rampGeometry';
import { canStep } from './terrain';
import { clearUnitOrders, distance } from './units';
import type { GameState, Position, Unit } from './types';

// All times are simulation seconds. The hatch is at the negative local X
// end of the hull. Both the mesh and the foot paths use these dimensions.

const OPEN = .48, CLOSE = .55, INTERVAL = .78;
const SILL_TIME = .19, INCLINE_TIME = .69, CROSS = SILL_TIME + INCLINE_TIME;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
export interface Ramp {
  angle: number;
  opened: number;
  last: number;
  close: number;
  direction: 'in' | 'out';
}
export interface Transfer {
  carrier: string;
  direction: Ramp['direction'];
  /** Timed waypoints, including the step onto the sill. */
  steps: (Position & { at: number; lift: number })[];
  lift: number;
  /** A new order can replace the run-out, but the soldier must still reach the ground. */
  finishAtFoot?: boolean;
}

export function rampAngle(ramp: Ramp | undefined, now: number) {
  if (!ramp) return 0;
  const t = clamp(Math.min((now - ramp.opened) / OPEN, (ramp.close + CLOSE - now) / CLOSE));
  return t * t * (3 - 2 * t) * (Math.PI / 2 + Math.atan2(SILL, DEPTH));
}

function rear(apc: Unit, back: number, side = 0) {
  const c = Math.cos(apc.facing), s = Math.sin(apc.facing);
  return { x: apc.pos.x - (c * back + s * side) * CELL_SIZE, y: apc.pos.y + (c * side - s * back) * CELL_SIZE };
}

function clearPath(state: GameState, points: Position[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    const count = Math.max(1, Math.ceil(distance(a, b) / (CELL_SIZE * .05)));
    for (let k = 1; k <= count; k++) {
      if (!canStep(state.terrain, a.x, a.y, a.x + (b.x-a.x)*k/count, a.y + (b.y-a.y)*k/count, false)) return false;
    }
  }
  return true;
}

function reserve(apc: Unit, now: number, direction: Ramp['direction'], earliest: number) {
  const ramp = apc.ramp ??= { angle: 0, opened: now, last: now - INTERVAL, close: now, direction };
  const time = Math.max(earliest, ramp.opened + OPEN, ramp.last + INTERVAL);
  ramp.direction = direction;
  ramp.last = time;
  ramp.close = time + CROSS + .1;
  apc.vel = { x: 0, y: 0 };
  return time;
}

export function approachRamp(state: GameState, apc: Unit, man: Unit) {
  if (apc.ramp && (apc.ramp.direction === 'out' || state.time > apc.ramp.close)) return;
  const dx = (man.pos.x - apc.pos.x) / CELL_SIZE, dy = (man.pos.y - apc.pos.y) / CELL_SIZE;
  const along = dx * Math.cos(apc.facing) + dy * Math.sin(apc.facing);
  const across = dy * Math.cos(apc.facing) - dx * Math.sin(apc.facing);
  const side = across < 0 ? -1 : 1;
  const foot = rear(apc, HATCH + DEPTH), top = rear(apc, HATCH - .045);
  const steps = [{ ...man.pos, at: state.time, lift: 0 }];
  const walk = (pos: Position) => {
    const prev = steps[steps.length - 1];
    steps.push({ ...pos, at: prev.at + distance(prev, pos) / (CELL_SIZE * .365), lift: 0 });
  };
  // Round the wheels instead of taking a shortcut through the hull.
  if (along > -HATCH) {
    if (along > .24 && Math.abs(across) < .19) walk(rear(apc, -.29, side * .2));
    walk(rear(apc, .27, side * .195));
  }
  walk(foot);
  if (!clearPath(state, [...steps, top])) {
    clearUnitOrders(man);
    state.eventLog.unshift({ message: 'Rear ramp blocked · reposition APC', time: state.time, type: 'info' });
    return;
  }
  const last = steps[steps.length - 1];
  const start = reserve(apc, state.time, 'in', last.at);
  // Wait outside the ramp when another soldier is crossing.
  const delay = start - last.at;
  for (const step of steps) step.at += delay;
  steps.push({ ...rear(apc, HATCH), at: start + INCLINE_TIME, lift: SILL },
    { ...top, at: start + CROSS, lift: SILL });
  clearUnitOrders(man);
  man.boardTarget = apc.id;
  man.transfer = { carrier: apc.id, direction: 'in', steps, lift: 0 };
  man.order = 'move';
  man.inCover = man.prone = false;
}

export function startUnload(state: GameState, apc: Unit) {
  if (apc.ramp || !apc.passengers.length) return 0;
  const foot = rear(apc, HATCH + DEPTH), top = rear(apc, HATCH - .045);
  const exits: Position[] = [];
  for (const id of [...apc.passengers]) {
    const man = state.units.find(u => u.id === id && u.alive && u.insideOf === apc.id);
    if (!man) { apc.passengers = apc.passengers.filter(i => i !== id); continue; }
    // Fan out from the foot of the ramp. Check the whole walk, including
    // bridge rails, not just the destination on the other side of a wall.
    let dest: Position | undefined;
    search: for (const back of [.71, .47, 1.03]) {
      for (const side of [-.3, .3, -.62, .62, 0]) {
        const pos = rear(apc, back, side);
        if (exits.some(p => distance(p, pos) < CELL_SIZE * .24)) continue;
        if (state.units.some(u => u.alive && !u.insideOf && u !== apc && u.type !== 'helicopter' &&
          distance(u.pos, pos) < CELL_SIZE * (u.type === 'infantry' ? .2 : .38))) continue;
        if (clearPath(state, [top, foot, pos])) { dest = pos; break search; }
      }
    }
    if (!dest) break;
    exits.push(dest);
    const start = reserve(apc, state.time, 'out', state.time);
    clearUnitOrders(man);
    man.transfer = { carrier: apc.id, direction: 'out', lift: SILL, steps: [
      { ...top, at: start, lift: SILL },
      { ...rear(apc, HATCH), at: start + SILL_TIME, lift: SILL },
      { ...foot, at: start + CROSS, lift: 0 },
      { ...dest, at: start + CROSS + distance(foot, dest) / (CELL_SIZE * .335), lift: 0 },
    ] };
  }
  return exits.length;
}

export function advanceTransfer(state: GameState, man: Unit, dt: number) {
  const tr = man.transfer!;
  const apc = state.units.find(u => u.id === tr.carrier && u.alive);
  if (!apc) { man.transfer = undefined; clearUnitOrders(man); return; }
  const { steps } = tr;
  // Wait inside, protected and absent from the battlefield, right up to
  // the threshold. On the first exposed tick the soldier participates in
  // spotting and incoming fire at the actual ramp position, not at the exit.
  if (state.time < steps[tr.direction === 'out' ? 1 : 0].at) return;
  if (tr.direction === 'out' && man.insideOf) {
    man.insideOf = null;
    apc.passengers = apc.passengers.filter(id => id !== man.id);
    man.pos = { x: steps[1].x, y: steps[1].y };
    man.facing = apc.facing + Math.PI;
    man.order = 'move';
    man.prone = man.inCover = false;
    if (apc.selected && man.team === 'player') {
      man.selected = true;
      if (!state.selectionRoster.includes(man.id)) state.selectionRoster.push(man.id);
    }
  }
  if (tr.finishAtFoot && state.time >= steps[2].at) {
    man.pos = { x: steps[2].x, y: steps[2].y };
    man.vel = { x: 0, y: 0 };
    man.transfer = undefined;
    if (man.order === 'hold_position') man.homePos = { ...man.pos };
    return;
  }
  let i = 1;
  while (i < steps.length - 1 && state.time >= steps[i].at) i++;
  const a = steps[i-1], b = steps[i], t = clamp((state.time-a.at) / Math.max(.001, b.at-a.at));
  const dx = b.x - a.x, dy = b.y - a.y;
  man.pos.x = a.x + dx*t;
  man.pos.y = a.y + dy*t;
  tr.lift = a.lift + (b.lift-a.lift)*t;
  const turn = Math.atan2(dy, dx) - man.facing;
  man.facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 13);
  man.vel.x = dx / Math.max(.001, b.at-a.at);
  man.vel.y = dy / Math.max(.001, b.at-a.at);
  if (state.time < b.at) return;
  clearUnitOrders(man);
  if (tr.direction === 'in') {
    man.insideOf = apc.id;
    man.spottedByEnemy = false;
    man.detectionLevel = 0;
    man.selected = false;
    man.pos = { ...apc.pos };
    apc.passengers.push(man.id);
    state.eventLog.unshift({ message: 'Infantry boarded APC', time: state.time, type: 'info' });
  } else {
    man.homePos = { ...man.pos };
    man.order = 'hold_position';
    man.arrivalFacing = apc.facing;
  }
}

export function advanceRamp(apc: Unit, now: number) {
  if (apc.ramp) apc.ramp.angle = rampAngle(apc.ramp, now);
  if (apc.ramp && now >= apc.ramp.close + CLOSE) apc.ramp = undefined;
}
