import { CELL_SIZE } from './constants';
import { crossesHull, DEPTH, HATCH, SILL } from './rampGeometry';
import { canStep } from './terrain';
import { clearUnitOrders, distance } from './units';
import type { GameState, Position, Unit } from './types';

// All times are simulation seconds. The hatch is at the negative local X
// end of the hull. Both the mesh and the foot paths use these dimensions.

const OPEN = .48, CLOSE = .55, INTERVAL = .78;
const SILL_TIME = .19, INCLINE_TIME = .69, CROSS = SILL_TIME + INCLINE_TIME;
// Boarding needs extra space at the sill in case the lead soldier reverses.
const ENTRY_INTERVAL = CROSS + .14;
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
  reverseAt?: number;
  waitUntil?: number;
  threat?: Pick<Unit, 'type' | 'pos'>;
  diverted?: boolean;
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

function clearPath(state: GameState, apc: Unit, points: Position[]) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i];
    if (state.units.some(u => u !== apc && u.alive && (u.type === 'apc' || u.type === 'tank') &&
      crossesHull(u, {type:'infantry', pos:a}, {type:'infantry', pos:b}))) return false;
    const count = Math.max(1, Math.ceil(distance(a, b) / (CELL_SIZE * .05)));
    for (let k = 1; k <= count; k++) {
      if (!canStep(state.terrain, a.x, a.y, a.x + (b.x-a.x)*k/count, a.y + (b.y-a.y)*k/count, false)) return false;
    }
  }
  return true;
}

function reserve(apc: Unit, now: number, direction: Ramp['direction'], earliest: number) {
  const interval = direction === 'in' ? ENTRY_INTERVAL : INTERVAL;
  const ramp = apc.ramp ??= { angle: 0, opened: now, last: now - interval, close: now, direction };
  const time = Math.max(earliest, ramp.opened + OPEN, ramp.last + interval);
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
  if (!clearPath(state, apc, [...steps, top])) {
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

// Count reserved exits even for passengers still waiting inside another APC.
function spaceFree(state: GameState, apc: Unit, man: Unit, pos: Position) {
  return !state.units.some(u => {
    if (!u.alive || u === apc || u === man || u.type === 'helicopter') return false;
    if (u.transfer?.direction === 'out' && distance(u.transfer.steps[u.transfer.steps.length - 1], pos) < CELL_SIZE * .16) return true;
    return !u.insideOf && distance(u.pos, pos) < CELL_SIZE * (u.type === 'infantry' ? .15 : .38);
  });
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
        if (!spaceFree(state, apc, man, pos)) continue;
        if (clearPath(state, apc, [top, foot, pos])) { dest = pos; break search; }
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

// A free destination is not enough. Keep a shoulder's width clear along
// each leg, including where the soldier ahead is about to stop.
function passesSquadmate(state: GameState, man: Unit, path: Position[]) {
  return state.units.some(u => {
    if (u === man || u.team !== man.team || !u.alive || u.insideOf || u.type !== 'infantry') return false;
    const steps = u.transfer?.direction === 'out' && u.transfer.steps;
    const p = steps ? steps[steps.length - 1] : u.pos;
    for (let i = 1; i < path.length; i++) {
      const a = path[i-1], dx = path[i].x - a.x, dy = path[i].y - a.y;
      const t = clamp(((p.x-a.x)*dx + (p.y-a.y)*dy) / Math.max(.001, dx*dx + dy*dy));
      if (Math.hypot(p.x - a.x - t*dx, p.y - a.y - t*dy) < .068 * CELL_SIZE) return true;
    }
    return false;
  });
}

// Pick a short route around the corners, keeping boots outside the hull.
// Use the actual shot test for the final position. No cover bonus is added.
function breakForCover(state: GameState, apc: Unit, man: Unit, tr: Transfer) {
  const {steps, threat} = tr;
  if (!threat) return;
  const foot = steps[2], run = CELL_SIZE * .49;
  const point = (back: number, side: number) => rear(apc, back, side);
  const routes: Position[][] = [];
  for (const side of [-1, 1]) {
    const corner = point(.29, side * .17);
    const flank = point(-.29, side * .17);
    for (const depth of [0, .19]) {
      const behind = point(.52 + depth, side * .085);
      routes.push([behind], [point(.53,side*.18), behind]);
      // Two staggered files along the side. Try the straight approach
      // first, then a short dogleg outside the occupied file.
      for (const width of [.17, .36]) {
        const slot = point(.13 - depth, side * width);
        const bypass = side * (width + .095);
        routes.push([point(.29,side*width), slot],
          [point(.29,bypass), point(.13-depth,bypass), slot]);
      }
      if (!apc.targetPos && !apc.finalDest) {
        const ahead = point(-.36 - depth, side * .085);
        routes.push([corner, flank, ahead], [corner, point(-.46,side*.17), ahead]);
      }
    }
  }
  const length = (route: Position[]) => route.reduce((d, p, i) => d + distance(route[i-1] ?? foot, p), 0);
  for (const route of routes.sort((a,b) => length(a) - length(b))) {
    const pos = route[route.length - 1];
    if (!crossesHull(apc, threat, {type:'infantry', pos}) || !spaceFree(state, apc, man, pos)) continue;
    const path = [foot, ...route];
    if (passesSquadmate(state, man, path) || !clearPath(state, apc, path)) continue;
    steps.length = 3;
    for (const p of route) {
      const prev = steps[steps.length - 1];
      steps.push({ ...p, at: prev.at + distance(prev,p) / run, lift: 0 });
    }
    tr.diverted = true;
    return;
  }
  // With no sheltered slot, clear the ramp quickly along the vetted exit.
  steps[3].at = foot.at + distance(foot, steps[3]) / run;
}

// Reverse the existing climb from the last simulated pose. Delay following
// boarders in place so they cannot walk through someone coming back down.
function backDown(state: GameState, apc: Unit, tr: Transfer, now: number) {
  tr.reverseAt = now;
  const foot = tr.steps[tr.steps.length - 3];
  const cleared = now + (now - foot.at) + .18;
  if (!apc.ramp) return;
  if (apc.ramp.last === foot.at) {
    // Nobody else is booked. The door can close as soon as the boots clear.
    apc.ramp.close = cleared;
    apc.ramp.last = cleared - ENTRY_INTERVAL;
    return;
  }
  const delay = cleared - (foot.at + ENTRY_INTERVAL);
  if (delay <= 0) return;
  for (const u of state.units) {
    const next = u.transfer;
    if (next?.carrier !== apc.id || next.direction !== 'in' || next.steps[next.steps.length - 3].at <= foot.at) continue;
    next.waitUntil = now + delay;
    for (const p of next.steps) p.at += delay;
  }
  apc.ramp.last += delay;
  apc.ramp.close += delay;
}

export function advanceTransfer(state: GameState, man: Unit, dt: number) {
  const tr = man.transfer!;
  const apc = state.units.find(u => u.id === tr.carrier && u.alive);
  if (!apc) { man.transfer = undefined; clearUnitOrders(man); return; }
  const { steps } = tr;
  // Wait inside, protected and absent from the battlefield, right up to
  // the threshold. On the first exposed tick the soldier participates in
  // spotting and incoming fire at the actual ramp position, not at the exit.
  if (tr.waitUntil && state.time < tr.waitUntil) { man.vel = {x: 0, y: 0}; return; }
  const boarding = tr.direction === 'in';
  if (state.time < steps[boarding ? 0 : 1].at) return;
  if (!boarding && man.insideOf) {
    // A vehicle can pull up behind the open ramp after the order was issued.
    if (!clearPath(state, apc, [steps[0], steps[2]])) {
      for (const u of state.units) {
        if (u.insideOf === apc.id) u.transfer = undefined;
      }
      if (apc.ramp) apc.ramp.close = state.time;
      if (man.team === 'player') state.eventLog.unshift({ message: 'Ramp obstructed · passengers held', time: state.time, type: 'info' });
      return;
    }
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
  const foot = boarding ? steps[steps.length - 3] : steps[2];
  if (boarding && tr.finishAtFoot && tr.reverseAt === undefined) backDown(state, apc, tr, state.time - dt);
  const time = tr.reverseAt === undefined ? state.time : 2 * tr.reverseAt - state.time;
  if (tr.finishAtFoot && (boarding ? time <= foot.at : time >= foot.at)) {
    man.pos = { x: foot.x, y: foot.y };
    man.vel = { x: 0, y: 0 };
    man.transfer = undefined;
    if (man.order === 'hold_position') man.homePos = { ...man.pos };
    return;
  }
  if (!boarding && tr.threat && time >= foot.at && time - dt < foot.at + 1e-8 && !tr.diverted) {
    breakForCover(state, apc, man, tr);
  }
  let i = 1;
  while (i < steps.length - 1 && time >= steps[i].at) i++;
  const a = steps[i-1], b = steps[i], t = clamp((time-a.at) / Math.max(.001, b.at-a.at));
  const dx = b.x - a.x, dy = b.y - a.y;
  man.pos.x = a.x + dx*t;
  man.pos.y = a.y + dy*t;
  tr.lift = a.lift + (b.lift-a.lift)*t;
  const turn = Math.atan2(dy, dx) - man.facing;
  man.facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 13);
  const rate = (tr.reverseAt === undefined ? 1 : -1) / Math.max(.001, b.at-a.at);
  man.vel.x = dx * rate;
  man.vel.y = dy * rate;
  if (time < b.at) return;
  man.transfer = undefined;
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
    man.arrivalFacing = tr.threat ? Math.atan2(tr.threat.pos.y - man.pos.y, tr.threat.pos.x - man.pos.x) : apc.facing;
  }
}

export function advanceRamp(apc: Unit, now: number) {
  if (apc.ramp) apc.ramp.angle = rampAngle(apc.ramp, now);
  if (apc.ramp && now >= apc.ramp.close + CLOSE) apc.ramp = undefined;
}
