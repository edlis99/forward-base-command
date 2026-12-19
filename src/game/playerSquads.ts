import { beginRouteBatch, closestReachable, findPath, type RouteBatch } from './pathfinding';
import { GameState, Position, Unit, PlayerSquad, FormationType } from './types';
import { deckUnder, findNearestPassableWorld, getTerrainAt, isFootprintPassable, isWorldFootprintPassable } from './terrain';
import { marchSpeed, routeRemaining } from './movement';
import { settlementAt } from './maps/settlements';
import { clearUnitOrders, setDestination } from './units';

/**
 * SQUAD / FORMATION LAYER (player orders).
 *
 * This module sits ABOVE the existing per-unit pathfinding (units.setDestination
 * -> pathfinding.findPath). It never moves units itself; it only:
 *   1. clusters the selected units into squads,
 *   2. spreads several squads over separate destination areas,
 *   3. generates role-aware formation slots and assigns units to them,
 *   4. maintains squad travel speed / cohesion state read by units.moveUnit.
 *
 * Movement priority (see units.moveUnit): terrain > destination > friendly
 * collision > squad cohesion > perfect formation slot.
 */

// ---------- tuning ----------
const CLUSTER_RADIUS = 150;      // proximity clustering for "one squad"
const SQUAD_GAP = 46;            // lateral gap between neighbouring squad blocks
export const ARRIVE_TOLERANCE = 18;

/** Personal spacing radius used by local avoidance. */
export function spacingRadius(u: Unit): number {
  return u.type === 'tank' ? 12 : u.type === 'apc' ? 11 : u.type === 'helicopter' ? 20 : 6;
}

/** Interval between formation slots (px). Vehicles keep 2-3 hull lengths apart, infantry spread out. */
function slotSpacing(u: Unit): number {
  return u.type === 'tank' ? 52 : u.type === 'apc' ? 48 : u.type === 'helicopter' ? 56 : 26;
}

// ---- Road march (movement rule M10) ----
const CELL = 32;
/** A move this long (cells) that is mostly on roads is driven as a column. */
export const ROAD_MARCH_MIN_CELLS = 25;
export const ROAD_MARCH_ROAD_SHARE = .55;
/** Interval kept behind the unit ahead in a column (px). */
export function convoyGap(unit: Unit, ahead: Unit): number {
  const veh = (u: Unit) => u.type === 'tank' || u.type === 'apc';
  return veh(unit) && veh(ahead) ? 2.2 * CELL : veh(unit) || veh(ahead) ? 1.6 * CELL : 1.0 * CELL;
}
/** Within this distance of its slot a unit leaves the column and deploys. */
export const CONVOY_RELEASE = 6 * CELL;

function roadShare(state: GameState, from: Position, path: Position[]): number {
  let on = 0, all = 0, prev = from;
  for (const q of path) {
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - prev.x, q.y - prev.y) / (CELL / 2)));
    for (let k = 1; k <= n; k++) {
      const x = prev.x + (q.x - prev.x) * k / n, y = prev.y + (q.y - prev.y) * k / n;
      const c = state.terrain[Math.floor(y / CELL)]?.[Math.floor(x / CELL)];
      all++; if (c && (c.type === 'road' || c.type === 'gravel')) on++;
    }
    prev = q;
  }
  return all ? on / all : 0;
}

/**
 * A long move that mostly follows roads becomes a single column: vehicles
 * lead, infantry follow, each unit keeps its interval behind the one ahead,
 * and everyone fans out into formation near the destination.
 */
function setupRoadMarch(state: GameState, squads: PlayerSquad[], dest: Position, centreLine?: (u: Unit) => Position[] | null, onColumn?: (u: Unit) => void) {
  const members = squads.flatMap(sq => sq.memberIds).map(id => state.units.find(u => u.id === id)!).filter(u => u && u.targetPos && u.type !== 'helicopter');
  if (members.length < 2) return;
  const c = centroid(members);
  if (Math.hypot(dest.x - c.x, dest.y - c.y) < ROAD_MARCH_MIN_CELLS * CELL) return;
  const veh = (u: Unit) => u.type === 'tank' || u.type === 'apc';
  const probe = members.find(veh) ?? members[0];
  // Judge the road by the group's shared route, not one vehicle's lane beside it.
  const line = centreLine?.(probe);
  if (roadShare(state, line ? line[0] : probe.pos, line ? line.slice(1) : [probe.targetPos!, ...probe.path]) < ROAD_MARCH_ROAD_SHARE) return;
  // A column drives the road itself, every vehicle in the same track.
  if (onColumn) members.forEach(onColumn);
  const toGo = (u: Unit) => Math.hypot(dest.x - u.pos.x, dest.y - u.pos.y);
  const column = [...members.filter(veh).sort((a, b) => toGo(a) - toGo(b)), ...members.filter(u => !veh(u)).sort((a, b) => toGo(a) - toGo(b))];
  column.forEach((u, i) => {
    u.convoyAhead = i ? column[i - 1].id : undefined;
    u.convoyGap = i ? convoyGap(u, column[i - 1]) : undefined;
  });
  const columnLength = column.reduce((sum, u) => sum + (u.convoyGap ?? 0), 0);
  squads.forEach(sq => { sq.convoy = true; sq.columnLength = columnLength; });
  state.eventLog.unshift({ message: `Road march: ${column.length} units in column`, time: state.time, type: 'info' });
}

function isVehicle(u: Unit) { return u.type === 'tank' || u.type === 'apc'; }

function centroid(units: Unit[]): Position {
  const n = units.length || 1;
  return {
    x: units.reduce((s, u) => s + u.pos.x, 0) / n,
    y: units.reduce((s, u) => s + u.pos.y, 0) / n,
  };
}

// ---------- clustering ----------
/** Proximity BFS: units already standing together form one squad. */
export function clusterSelected(units: Unit[], radius = CLUSTER_RADIUS): Unit[][] {
  const used = new Set<string>();
  const out: Unit[][] = [];
  for (const seed of units) {
    if (used.has(seed.id)) continue;
    const members = [seed];
    used.add(seed.id);
    for (let i = 0; i < members.length; i++) {
      for (const u of units) {
        if (used.has(u.id)) continue;
        if (Math.hypot(members[i].pos.x - u.pos.x, members[i].pos.y - u.pos.y) <= radius) {
          members.push(u); used.add(u.id);
        }
      }
    }
    out.push(members);
  }
  return out;
}

// ---------- formation slot generation ----------
interface LocalSlot { fwd: number; right: number; row: number; }

/**
 * Role-aware local offsets in squad space (+fwd = toward destination):
 * tanks lead in the open; infantry screen them in built-up/restricted ground.
 * APCs stay behind the screen. Aircraft have their own movement command.
 * A single-type selection degrades gracefully into a normal loose block.
 */
function localSlots(
  members: Unit[], compression: number, lateralOf: (u: Unit) => number, preferred?: FormationType, infantryFirst = false,
): Map<string, LocalSlot> {
  const slots = new Map<string, LocalSlot>();
  const tanks = members.filter(u => u.type === 'tank');
  const apcs = members.filter(u => u.type === 'apc');
  const inf = members.filter(u => u.type === 'infantry');
  const heli = members.filter(u => u.type === 'helicopter');

  if (preferred) {
    const ground = members.filter(u => u.type !== 'helicopter');
    const role = (u: Unit) => u.type === 'tank' ? 0 : u.type === 'apc' ? 1 : 2;
    ground.sort((a, b) => (preferred === 'line' ? 0 : role(a) - role(b)) || lateralOf(a) - lateralOf(b));
    const spacing = Math.max(20, ...ground.map(slotSpacing)) * compression;
    ground.forEach((u, i) => {
      const row = Math.ceil(i / 2);
      const side = i % 2 === 1 ? -1 : 1;
      slots.set(u.id, preferred === 'line'
        ? { fwd: 0, right: (i - (ground.length - 1) / 2) * spacing, row: 0 }
        : preferred === 'column'
          ? { fwd: -i * spacing * 1.4, right: 0, row: i }
          : { fwd: -row * spacing * 0.8, right: row * side * spacing, row });
    });
    heli.forEach((u, i) => slots.set(u.id, { fwd: 40, right: (i % 2 ? -1 : 1) * (110 + Math.floor(i / 2) * 60), row: 0 }));
    return slots;
  }

  const place = (group: Unit[], baseFwd: number, perRow: number, rowDepth: number) => {
    if (group.length === 0) return baseFwd;
    // Left-to-right by current lateral position => nobody has to cross over.
    const sorted = [...group].sort((a, b) => lateralOf(a) - lateralOf(b));
    const spacing = Math.max(...sorted.map(slotSpacing)) * compression;
    let idx = 0, row = 0, fwd = baseFwd;
    while (idx < sorted.length) {
      const rowUnits = sorted.slice(idx, idx + perRow);
      rowUnits.forEach((u, i) => {
        const lateral = (i - (rowUnits.length - 1) / 2) * spacing;
        slots.set(u.id, { fwd, right: lateral, row });
      });
      idx += perRow;
      row++;
      fwd -= rowDepth * compression;
    }
    return fwd - rowDepth * compression;
  };

  if (tanks.length + apcs.length > 0) {
    if (infantryFirst && inf.length) {
      place(inf, 30, 4, 22);
      place(tanks, -30, 3, 38);
      place(apcs, -70, 3, 36);
    } else {
      place(tanks, 30, 3, 38);
      place(inf, -10, 4, 22);
      place(apcs, -66, 3, 36);
    }
  } else {
    place(inf, 0, Math.min(4, Math.max(2, Math.ceil(Math.sqrt(inf.length)))), 22);
  }

  heli.forEach((u, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    slots.set(u.id, { fwd: 40, right: side * (110 + Math.floor(i / 2) * 60), row: 0 });
  });
  return slots;
}

/** How open the ground is around a point (0..1). Drives formation compression. */
function opennessAt(state: GameState, pos: Position): number {
  const cs = state.cellSize;
  const gx = Math.floor(pos.x / cs), gy = Math.floor(pos.y / cs);
  let ok = 0, total = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    total++;
    if (isFootprintPassable(state.terrain, gx + dx, gy + dy, true, false)) ok++;
  }
  return total ? ok / total : 1;
}

function claimPassable(state: GameState, pos: Position, veh: boolean, claimed: (Position & { radius: number })[]): Position {
  const cs = state.cellSize, radius = veh ? 12 : 6;
  let p = findNearestPassableWorld(state.terrain, pos.x, pos.y, veh, false, 10);
  const free = (q: Position) => isWorldFootprintPassable(state.terrain, q.x, q.y, veh)
    && claimed.every(c => Math.hypot(c.x - q.x, c.y - q.y) >= c.radius + radius);
  if (!free(p)) {
    const base = { ...p };
    search: for (let r = 1; r <= 32; r++) for (let i = 0; i < 16; i++) {
      const q = { x: base.x + Math.cos(i * Math.PI / 8) * r * cs / 4, y: base.y + Math.sin(i * Math.PI / 8) * r * cs / 4 };
      if (free(q)) { p = q; break search; }
    }
  }
  claimed.push({ ...p, radius }); return p;
}

// ---------- shared route (moving together) ----------
/** Moves shorter than this (px) need no shared route: the group can see its slots. */
const CORRIDOR_MIN = 12 * CELL;
/** Distance between checkpoints on the shared route (px). */
const CORRIDOR_STEP = 6 * CELL;
/** The last stretch before the destination is free, so units fan out to their slots. */
const CORRIDOR_TAIL = 5 * CELL;
/** Share of a unit's formation offset it keeps on the march, and the cap (px). */
const CORRIDOR_SPREAD = .6, CORRIDOR_MAX_OFFSET = 64;

interface RoutePoint { p: Position; t: Position; }

/**
 * One route for a squad ordered to move together, planned for its least
 * mobile member (a tank cannot cut through a wood the infantry could), as
 * evenly spaced points with the direction of travel. Without it each unit
 * runs its own A*: round a lake or a wood some went left and some right, and
 * infantry took the short way through the trees while the armour drove round.
 */
export function groupRoute(state: GameState, members: Unit[], dest: Position, batch?: RouteBatch): RoutePoint[] {
  const ground = members.filter(u => u.type !== 'helicopter');
  if (!state.coordinatedMovement || ground.length < 2) return [];
  const lead = ground.some(u => u.type === 'tank') ? 'tank' : ground.some(isVehicle) ? 'apc' : 'infantry';
  const c = centroid(ground);
  const from = findNearestPassableWorld(state.terrain, c.x, c.y, lead !== 'infantry', false, 6);
  if (Math.hypot(dest.x - from.x, dest.y - from.y) < CORRIDOR_MIN) return [];
  let route = findPath(state.terrain, from, dest, lead, true, batch);
  if (!route.length) {
    // The lead type cannot get in (armour sent into a wood): the shared route
    // runs to the closest ground it can reach, the rest go on from there.
    const edge = closestReachable(state.terrain, from, dest, lead);
    if (edge) route = findPath(state.terrain, from, edge, lead, true, batch);
  }
  if (!route.length) return [];
  const pts = [from, ...route];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { seg.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)); total += seg[i - 1]; }
  const out: RoutePoint[] = [];
  let i = 0, before = 0;
  for (let at = CORRIDOR_STEP; at < total - CORRIDOR_TAIL; at += CORRIDOR_STEP) {
    while (i < seg.length - 1 && before + seg[i] < at) { before += seg[i]; i++; }
    const a = pts[i], b = pts[i + 1], len = seg[i] || 1, k = (at - before) / len;
    out.push({ p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, t: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } });
  }
  return out;
}

/**
 * A member's checkpoints along the shared route: beside the centre line at its
 * place in the formation (so the squad travels as a band, not single file),
 * on ground it can stand on, and none behind where it already is.
 */
export function routeCheckpoints(state: GameState, unit: Unit, route: RoutePoint[], side: number): Position[] {
  if (unit.type === 'helicopter' || !route.length) return [];
  const veh = isVehicle(unit);
  const fits = (q: Position) => {
    const cell = getTerrainAt(state.terrain, q.x, q.y);
    return !!cell && cell.type !== 'water' && !cell.bridge && !deckUnder(state.terrain, q.x, q.y)
      && isWorldFootprintPassable(state.terrain, q.x, q.y, veh, false);
  };
  const out: Position[] = [];
  let started = false;
  for (const { p, t } of route) {
    // Checkpoints already passed (the unit stood ahead of the group's centre) are skipped.
    if (!started && (p.x - unit.pos.x) * t.x + (p.y - unit.pos.y) * t.y < CELL) continue;
    started = true;
    for (const f of [1, .5, 0]) {
      const q = { x: p.x - t.y * side * f, y: p.y + t.x * side * f };
      if (fits(q)) { out.push(q); break; }
    }
  }
  return out;
}

/** Widest a vehicle lane sits off the route's centre line (px). */
const VEHICLE_LANES_MAX = 112, VEHICLE_LANE = 48;

/**
 * Each member's lane beside the shared route (px, + = right of travel).
 * Every vehicle gets a lane of its own, in the left-to-right order the
 * vehicles stand in now, so none has to merge in behind another or cut
 * across it on the way. Infantry keep a tighter copy of their formation.
 */
export function routeLanes(members: Unit[], route: RoutePoint[], localOffsets: Record<string, Position>): Record<string, number> {
  const out: Record<string, number> = {};
  if (!route.length) return out;
  const t = route[0].t, c = centroid(members);
  const across = (u: Unit) => (u.pos.x - c.x) * -t.y + (u.pos.y - c.y) * t.x;
  const vehicles = members.filter(isVehicle).sort((a, b) => across(a) - across(b) || (a.id < b.id ? -1 : 1));
  const step = vehicles.length > 1 ? Math.min(VEHICLE_LANE, 2 * VEHICLE_LANES_MAX / (vehicles.length - 1)) : 0;
  vehicles.forEach((u, i) => { out[u.id] = (i - (vehicles.length - 1) / 2) * step; });
  for (const u of members) if (!isVehicle(u) && u.type !== 'helicopter')
    out[u.id] = Math.max(-CORRIDOR_MAX_OFFSET, Math.min(CORRIDOR_MAX_OFFSET, (localOffsets[u.id]?.y ?? 0) * CORRIDOR_SPREAD));
  return out;
}

// ---------- order issuing ----------
export interface SquadMoveOptions {
  /** Queue as an extra waypoint instead of replacing the current route. */
  queue?: boolean;
  /** Advance with weapons free. */
  attackMove?: boolean;
  /** Formation for this order; undefined = the global preference, null = default spread. */
  formation?: import('./types').FormationType | null;
  /** Explicit arrival facing (radians). Defaults to army-centre -> destination. */
  facing?: number;
  /** Drag-controlled frontage multiplier (1 = default spacing). */
  widthScale?: number;
}

export interface PlannedSlot { id: string; pos: Position; type: Unit['type']; squad: number; }
export interface PlannedBlock {
  members: Unit[];
  dest: Position;
  facing: number;
  compression: number;
  slots: Record<string, Position>;
  localOffsets: Record<string, Position>;
  order: number;
}

/**
 * Pure planner: works out squad destinations and formation slots for a move
 * command WITHOUT touching unit state. Used both by the placement preview and
 * by issueSquadMove so the preview shows exactly what the order will do.
 */
export function planSquadMove(
  state: GameState, selected: Unit[], dest: Position, opts: SquadMoveOptions = {},
): PlannedBlock[] {
  const ground = selected.filter(u => u.alive && !u.insideOf);
  if (ground.length === 0) return [];

  const formation = opts.formation === undefined ? state.preferredFormation : (opts.formation ?? undefined);
  const armyCenter = centroid(ground);
  const baseFacing = opts.facing ?? Math.atan2(dest.y - armyCenter.y, dest.x - armyCenter.x);
  const fwd = { x: Math.cos(baseFacing), y: Math.sin(baseFacing) };
  const right = { x: -fwd.y, y: fwd.x };
  const widthScale = Math.max(0.6, Math.min(2.2, opts.widthScale ?? 1));

  const groups = [...clusterSelected(ground.filter(u => u.type !== 'helicopter')), ...clusterSelected(ground.filter(u => u.type === 'helicopter'))];

  // ARMY LEVEL: separate destination area per squad, ordered left-to-right by
  // where the squads currently stand so squads never swap sides.
  const blocks = groups.map((members, i) => {
    const c = centroid(members);
    const lateral = (c.x - armyCenter.x) * right.x + (c.y - armyCenter.y) * right.y;
    const spacing = Math.max(...members.map(slotSpacing));
    const cols = formation === 'column' ? 1
      : formation ? members.length
        : Math.max(2, Math.min(6, Math.ceil(Math.sqrt(members.length * 1.5))));
    return { i, members, lateral, width: cols * spacing * widthScale };
  });
  blocks.sort((a, b) => a.lateral - b.lateral || a.i - b.i);

  const totalWidth = blocks.reduce((s, b) => s + b.width, 0) + SQUAD_GAP * (blocks.length - 1);
  let cursor = -totalWidth / 2;
  const claimed: (Position & { radius: number })[] = [];
  const out: PlannedBlock[] = [];

  blocks.forEach((block, order) => {
    const center = cursor + block.width / 2;
    cursor += block.width + SQUAD_GAP;
    // Alternate depth so a wide army front reads as echeloned squads.
    const depth = order % 2 === 0 ? 0 : -34;
    const squadDest: Position = {
      x: dest.x + right.x * center + fwd.x * depth,
      y: dest.y + right.y * center + fwd.y * depth,
    };

    const compression = (0.6 + 0.4 * opennessAt(state, squadDest)) * widthScale;
    const squadCenter = centroid(block.members);
    const facing = opts.facing ?? Math.atan2(squadDest.y - squadCenter.y, squadDest.x - squadCenter.x);
    const sf = { x: Math.cos(facing), y: Math.sin(facing) };
    const sr = { x: -sf.y, y: sf.x };
    const lateralOf = (u: Unit) =>
      (u.pos.x - squadCenter.x) * sr.x + (u.pos.y - squadCenter.y) * sr.y;

    const local = localSlots(block.members, compression, lateralOf, formation, !!settlementAt(squadDest.x / state.cellSize, squadDest.y / state.cellSize) || opennessAt(state, squadDest) < .65);
    const slots: Record<string, Position> = {};
    const localOffsets: Record<string, Position> = {};

    for (const u of block.members) {
      const l = local.get(u.id) ?? { fwd: 0, right: 0, row: 0 };
      const raw: Position = {
        x: squadDest.x + sf.x * l.fwd + sr.x * l.right,
        y: squadDest.y + sf.y * l.fwd + sr.y * l.right,
      };
      slots[u.id] = u.type === 'helicopter' ? raw : claimPassable(state, raw, isVehicle(u), claimed);
      localOffsets[u.id] = { x: l.fwd, y: l.right };
    }

    // Reassignment pass: swap slots wherever that removes a crossing.
    resolveCrossings(block.members, slots);

    out.push({ members: block.members, dest: squadDest, facing, compression, slots, localOffsets, order });
  });

  return out;
}

/** Flatten a plan into preview markers. */
export function planToSlots(plan: PlannedBlock[]): PlannedSlot[] {
  const out: PlannedSlot[] = [];
  plan.forEach(b => {
    for (const u of b.members) {
      const p = b.slots[u.id];
      if (p) out.push({ id: u.id, pos: p, type: u.type, squad: b.order });
    }
  });
  return out;
}

/**
 * PLAYER MOVE COMMAND -> squads -> squad destinations -> formation slots ->
 * slot assignment -> individual pathfinding.
 */
export function issueSquadMove(
  state: GameState, selected: Unit[], dest: Position, opts: SquadMoveOptions = {},
): PlayerSquad[] {
  const plan = planSquadMove(state, selected, dest, opts);
  if (opts.queue) {
    const idle: Unit[] = [];
    for (const block of plan) for (const u of block.members) {
      if (u.targetPos || u.path.length || u.squadId != null) u.waypoints.push({ ...block.slots[u.id], facing: block.facing, attackMove: opts.attackMove });
      else idle.push(u);
    }
    return idle.length ? issueSquadMove(state, idle, dest, { ...opts, queue: false }) : [];
  }
  const batch = selected.length > 1 ? beginRouteBatch(state.terrain) : undefined;
  const squads: PlayerSquad[] = [];
  const routes = new Map<number, { route: RoutePoint[]; from: Position; slots: Record<string, Position> }>();
  const commandId = state.nextMoveGroupId++;
  const unreachable = new Set<Unit['type']>(), edges = new Set<number>();

  for (const block of plan) {
    const id = state.nextMoveGroupId++;
    const groundSpeeds = block.members.filter(u => u.type !== 'helicopter').map(u => u.speed);
    const travelSpeed = (groundSpeeds.length ? Math.min(...groundSpeeds) : Math.min(...block.members.map(u => u.speed)));
    const spread = Math.max(...block.members.map(slotSpacing));
    const squadCenter = centroid(block.members);

    const squad: PlayerSquad = {
      id, commandId: block.members.every(u => u.type === 'helicopter') ? id : commandId,
      coordinated: state.coordinatedMovement, progressFloor: 0, commandLength: 1,
      memberIds: block.members.map(u => u.id),
      dest: block.dest,
      anchor: { ...squadCenter },
      facing: Math.atan2(block.dest.y - squadCenter.y, block.dest.x - squadCenter.x),
      targetFacing: block.facing,
      travelSpeed,
      cohesionRadius: Math.max(32, Math.min(72, spread * Math.sqrt(block.members.length) * .65)),
      slots: block.slots,
      localOffsets: block.localOffsets,
      compression: block.compression,
      state: 'moving',
      lastReslot: state.time,
      maxRemaining: 0,
    };
    squads.push(squad);

    const route = groupRoute(state, block.members, block.dest, batch);
    const lanes = routeLanes(block.members, route, block.localOffsets);
    routes.set(id, { route, from: centroid(block.members), slots: block.slots });
    for (const u of block.members) {
      clearUnitOrders(u);
      u.squadId = id;
      u.groupSpeedCap = state.coordinatedMovement ? travelSpeed : null;
      u.moveGroupId = id;
      setDestination(u, state, block.slots[u.id], false, batch, routeCheckpoints(state, u, route, lanes[u.id] ?? 0));
      if (!u.targetPos && u.type !== 'helicopter') {
        // Slot on ground this unit cannot reach (a vehicle slot in a wood or a
        // hedge): use the nearest reachable spot rather than standing still.
        const veh = u.type === 'tank' || u.type === 'apc';
        const near = findNearestPassableWorld(state.terrain, block.slots[u.id].x, block.slots[u.id].y, veh, false, 8);
        block.slots[u.id] = near;
        setDestination(u, state, near, false, batch);
        if (!u.targetPos) setDestination(u, state, findNearestPassableWorld(state.terrain, block.dest.x, block.dest.y, veh, false, 8), false, batch);
        // No way in at all (armour sent into a wood, or a clearing ringed by
        // trees): go as close as it can rather than stay behind on its own.
        const edge = u.targetPos ? null : closestReachable(state.terrain, u.pos, block.slots[u.id], u.type, edges);
        if (edge) {
          block.slots[u.id] = edge;
          setDestination(u, state, edge, false, batch);
          if (u.targetPos) unreachable.add(u.type);
        }
        // A failed first search drops the unit from its group: it is back in it.
        if (u.targetPos) { u.squadId = id; u.moveGroupId = id; u.groupSpeedCap = state.coordinatedMovement ? travelSpeed : null; }
      }
      u.arrivalFacing = block.facing;
      u.order = u.targetPos ? opts.attackMove ? 'attack_move' : 'move' : 'idle';
    }
  }

  if (unreachable.size) {
    const names = [...unreachable].map(t => (t === 'apc' ? 'APCs' : t === 'tank' ? 'Tanks' : 'Infantry'));
    state.eventLog.unshift({ message: `${names.join(' and ')} cannot get there: halting at the nearest reachable ground`, time: state.time, type: 'info' });
  }
  if (!opts.attackMove) {
    const of = (u: Unit) => (u.squadId != null ? routes.get(u.squadId) : undefined);
    setupRoadMarch(state, squads, dest,
      u => { const r = of(u); return r?.route.length ? [r.from, ...r.route.map(q => q.p), dest] : null; },
      u => {
        const r = of(u);
        if (!r?.route.length || !r.slots[u.id]) return;
        setDestination(u, state, r.slots[u.id], false, batch, routeCheckpoints(state, u, r.route, 0));
      });
  }

  // Drop squads whose members were all re-tasked into the new squads.
  const live = new Map(state.units.map(u => [u.id, u]));
  state.playerSquads = state.playerSquads.filter(sq =>
    sq.memberIds.some(id => {
      const u = live.get(id);
      return !!u && u.alive && u.squadId === sq.id;
    }),
  );
  state.playerSquads.push(...squads);
  return squads;
}

/**
 * Slot reassignment: swap slot pairs whenever swapping shortens total travel.
 * Removes most of the "units walking through each other" chaos.
 */
function resolveCrossings(members: Unit[], slots: Record<string, Position>) {
  const d2 = (u: Unit, p: Position) => (u.pos.x - p.x) ** 2 + (u.pos.y - p.y) ** 2;
  for (let pass = 0; pass < 3; pass++) {
    let swapped = false;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i], b = members[j];
        if (a.type !== b.type) continue;   // keep role positions intact
        const sa = slots[a.id], sb = slots[b.id];
        if (!sa || !sb) continue;
        if (d2(a, sb) + d2(b, sa) + 1 < d2(a, sa) + d2(b, sb)) {
          slots[a.id] = sb; slots[b.id] = sa;
          swapped = true;
        }
      }
    }
    if (!swapped) break;
  }
}

// ---------- per-frame squad maintenance ----------
/** The unit's group is waiting for its infantry to board before it moves out. */
export function heldForBoarding(state: GameState, unit: Unit): boolean {
  return !!getSquad(state, unit)?.awaitBoarding?.length;
}

export function getSquad(state: GameState, unit: Unit): PlayerSquad | null {
  if (unit.squadId == null) return null;
  return state.playerSquads.find(s => s.id === unit.squadId) ?? null;
}

/**
 * Cheap per-tick upkeep: squad centre, smoothed formation direction, arrival
 * detection and attainable speed. Slots remain stable after losses; completed
 * queued legs start together. Repathing stays in the per-unit movement layer.
 */
export function updatePlayerSquads(state: GameState, dt: number) {
  if (!state.playerSquads.length) return;
  const byId = new Map(state.units.map(u => [u.id, u]));
  const commands = new Map<number, { squads: PlayerSquad[]; members: Unit[] }>();
  for (const sq of state.playerSquads) {
    const members = sq.memberIds.map(id => byId.get(id)).filter((u): u is Unit => !!u && u.alive && !u.insideOf && u.squadId === sq.id);
    sq.memberIds = members.map(u => u.id);
    if (!members.length) continue;
    sq.anchor = centroid(members);
    if (sq.awaitBoarding) {
      // Still waiting while any of its infantry are on their way into an APC.
      sq.awaitBoarding = sq.awaitBoarding.filter(id => { const b = byId.get(id); return !!b && b.alive && !b.insideOf && !!b.boardTarget; });
      if (!sq.awaitBoarding.length || state.time > (sq.awaitUntil ?? 0)) {
        sq.awaitBoarding = undefined;
        state.eventLog.unshift({ message: 'Infantry aboard: moving out', time: state.time, type: 'info' });
      }
    }
    let delta = sq.targetFacing - sq.facing;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    sq.facing += Math.sign(delta) * Math.min(Math.abs(delta), 1.6 * dt);
    for (const u of members) {
      const slot = sq.slots[u.id];
      u.settled = !!slot && Math.hypot(u.pos.x - slot.x, u.pos.y - slot.y) < ARRIVE_TOLERANCE;
    }
    sq.maxRemaining = Math.max(...members.map(routeRemaining));
    sq.state = members.every(u => u.settled && !u.targetPos) ? 'arrived' : 'moving';
    const command = commands.get(sq.commandId) ?? { squads: [], members: [] };
    command.squads.push(sq); command.members.push(...members); commands.set(sq.commandId, command);
  }
  for (const { squads, members } of commands.values()) {
    // Queued legs begin only when the coordinated ground group has finished
    // the current leg. Casualties and separately retasked units are excluded.
    if (members.every(u => !u.targetPos && !u.path.length) && members.some(u => u.waypoints.length)) {
      const batch = beginRouteBatch(state.terrain);
      const routes = new Map<number, RoutePoint[]>(), lanesBySquad = new Map<number, Record<string, number>>();
      for (const sq of squads) {
        const legs = members.filter(u => u.squadId === sq.id && u.waypoints.length);
        if (!legs.length) continue;
        const goal = centroid(legs.map(u => ({ ...u, pos: u.waypoints[0] })));
        const route = groupRoute(state, legs, goal, batch);
        routes.set(sq.id, route);
        lanesBySquad.set(sq.id, routeLanes(legs, route, sq.localOffsets));
      }
      for (const u of members) {
        const next = u.waypoints.shift();
        if (!next) continue;
        const sq = squads.find(s => s.id === u.squadId)!;
        sq.slots[u.id] = next; sq.state = 'moving'; u.settled = false;
        const via = routeCheckpoints(state, u, routes.get(sq.id) ?? [], lanesBySquad.get(sq.id)?.[u.id] ?? 0);
        setDestination(u, state, next, false, batch, via); u.arrivalFacing = next.facing ?? sq.targetFacing;
        sq.targetFacing = u.arrivalFacing; sq.dest = { x: next.x, y: next.y };
        u.order = u.targetPos ? next.attackMove ? 'attack_move' : 'move' : 'idle';
      }
    }
    // Paced by march speed (slowest type, morale, fatigue), not by the ground
    // under each member: mud under one tank must not brake everyone at once.
    const moving = members.filter(u => u.targetPos);
    const pace = moving.length ? Math.min(...moving.map(marchSpeed)) : 0;
    const progress = (u: Unit) => !u.targetPos ? 1 : Math.max(0, Math.min(1, 1 - routeRemaining(u) / Math.max(1, u.routeLength ?? 1)));
    const floor = Math.min(...members.map(progress));
    const sorted = members.map(progress).sort((a, b) => a - b), median = sorted[sorted.length >> 1];
    const length = Math.max(1, ...members.map(u => u.routeLength ?? 0));
    for (const sq of squads) { sq.progressFloor = floor; sq.progressMedian = median; sq.commandLength = length; sq.travelSpeed = pace; }
    for (const u of members) {
      const sq = squads.find(s => s.id === u.squadId);
      u.groupSpeedCap = sq?.coordinated && u.targetPos ? pace : null;
    }
  }
  state.playerSquads = state.playerSquads.filter(sq => sq.memberIds.length > 0);
}

/**
 * Catch-up for a member that has fallen behind its group (it was bogged in
 * mud, pinned or blocked): it may exceed the group pace, up to its own
 * attainable speed, until it is back with the others. Measured on route
 * progress, so the rear rank of a formation is not mistaken for a straggler.
 */
export function catchUpFactor(unit: Unit, squad: PlayerSquad): number {
  if (!squad.coordinated || squad.state === 'arrived' || squad.convoy || squad.progressMedian === undefined) return 1;
  const progress = Math.max(0, Math.min(1, 1 - routeRemaining(unit) / Math.max(1, unit.routeLength ?? 1)));
  const lag = (squad.progressMedian - progress) * squad.commandLength;
  if (lag <= squad.cohesionRadius * .5) return 1;
  return Math.min(1.5, 1 + (lag - squad.cohesionRadius * .5) / (squad.cohesionRadius * 2));
}

/** Stop a runaway leader; laggards catch up at their own attainable speed. */
export function cohesionSpeedFactor(unit: Unit, squad: PlayerSquad): number {
  if (!squad.coordinated || squad.state === 'arrived') return 1;
  const progress = Math.max(0, Math.min(1, 1 - routeRemaining(unit) / Math.max(1, unit.routeLength ?? 1)));
  const routeLead = (progress - squad.progressFloor) * squad.commandLength;
  const to = unit.targetPos ?? squad.dest;
  const dx = to.x - unit.pos.x, dy = to.y - unit.pos.y, length = Math.hypot(dx, dy) || 1;
  // Different road/woodland routes can have very different lengths. Never
  // stop a physically trailing unit just because its route is shorter.
  const physicalLead = ((unit.pos.x - squad.anchor.x) * dx + (unit.pos.y - squad.anchor.y) * dy) / length;
  const lead = Math.min(routeLead, Math.max(0, physicalLead) * 2);
  if (squad.convoy) {
    // A column is meant to be long: its intervals set the pace. Only once it
    // stretches well past its length (the tail held up at a bend, a bridge or
    // in mud) does the head ease off, and it stops rather than drive away.
    const excess = lead - (squad.columnLength ?? 0) * 1.1;
    const f = Math.min(1, Math.max(0, excess / squad.cohesionRadius));
    return 1 - f * f * (3 - 2 * f);
  }
  // Ease off continuously as a leader approaches the outer edge of the formation.
  // Abrupt speed bands made the front rank oscillate as the rear caught up.
  const fraction = Math.min(1, Math.max(0, (lead / Math.max(1, squad.cohesionRadius) - .22) / .78));
  return 1 - fraction * fraction * (3 - 2 * fraction);
}
