import { CommandMarkerType, FormationType, GameState, PlayerSquad, Position, Stance, Team, Unit } from './types';
import { canDigHere, getTerrainAt, isFootprintPassable } from './terrain';
import { clearUnitOrders, distance, setDestination } from './units';
import { isVisibleTo } from './awareness';
import { issueSquadMove } from './playerSquads';
import { selectUnits } from './selection';
import { coverLabel, occupyCover } from './cover';
import { deployRadio, layOutSpawn } from './fob';
import { CELL_SIZE } from './constants';

/**
 * The only way a side can influence a match. Commands are plain serializable
 * data that name units by id, so they can be sent over a socket, validated by
 * an authoritative server, logged and replayed. The UI turns mouse gestures
 * and selection into these; nothing here knows about "selected" units.
 */
export type Command =
  | { type: 'move'; unitIds: string[]; x: number; y: number; queue?: boolean; attackMove?: boolean; facing?: number; widthScale?: number; formation?: FormationType | null }
  | { type: 'attack'; unitIds: string[]; targetId: string }
  | { type: 'board'; unitIds: string[]; apcId: string }
  | { type: 'stance'; unitIds: string[]; stance: Stance }
  | { type: 'hold'; unitIds: string[] }
  | { type: 'dig'; unitIds: string[] }
  | { type: 'disembark'; unitIds: string[] }
  | { type: 'build_radio'; unitId: string }
  | { type: 'build_spawn'; x: number; y: number };

export type CommandResult = { ok: true } | { ok: false; reason: string };

export const MAX_COMMAND_UNITS = 200;
const STANCES: Stance[] = ['aggressive', 'defend', 'hold_fire', 'tight'] as Stance[];

export function pushMarker(state: GameState, type: CommandMarkerType, pos: Position, team: Team = 'player') {
  const max = type === 'hold' ? 0.9 : 0.6;
  state.commandMarkers.push({ pos: { x: pos.x, y: pos.y }, type, team, timer: max, max });
}

const fail = (reason: string): CommandResult => ({ ok: false, reason });
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Units of `team` named by `ids`: alive, owned, deduplicated. Foreign ids are silently dropped. */
function owned(state: GameState, team: Team, ids: unknown, opts: { onBoard?: boolean } = {}): Unit[] {
  if (!Array.isArray(ids)) return [];
  const want = new Set(ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_COMMAND_UNITS));
  return state.units.filter(u => want.has(u.id) && u.alive && u.team === team && (opts.onBoard || !u.insideOf));
}

/** Longest a force waits for its infantry to board before it moves out anyway (s). */
const BOARDING_WAIT_LIMIT = 60;
/** An APC this close to the infantry boarding it waits for them; farther away it drives to meet them. */
const PICKUP_WAIT = 2.5 * CELL_SIZE;
/** How far short of the middle of the group the APC stops, so it does not drive into the soldiers. */
const PICKUP_STANDOFF = 1.2 * CELL_SIZE;
/**
 * The APC goes to the infantry boarding it, or waits for them, rather than
 * leaving them to chase it: it drops its current orders and, unless they are
 * already close, drives to a point just short of the middle of the group.
 * Returns where the pickup happens.
 */
function meetBoarders(state: GameState, apc: Unit, boarders: Unit[]): Position {
  const n = boarders.length || 1;
  const mid = boarders.reduce((p, u) => ({ x: p.x + u.pos.x / n, y: p.y + u.pos.y / n }), { x: 0, y: 0 });
  const d = boarders.length ? distance(apc.pos, mid) : 0;
  clearUnitOrders(apc);
  if (d > PICKUP_WAIT) {
    const k = (d - PICKUP_STANDOFF) / d;
    setDestination(apc, state, { x: apc.pos.x + (mid.x - apc.pos.x) * k, y: apc.pos.y + (mid.y - apc.pos.y) * k });
    if (apc.finalDest) apc.order = 'move';
  }
  return apc.finalDest ? { ...apc.finalDest } : { ...apc.pos };
}

export function applyCommand(state: GameState, team: Team, cmd: Command): CommandResult {
  if (state.gameOver) return fail('match is over');
  if (!cmd || typeof cmd !== 'object') return fail('malformed command');

  switch (cmd.type) {
    case 'move': {
      if (!finite(cmd.x) || !finite(cmd.y)) return fail('bad destination');
      if (cmd.x < 0 || cmd.y < 0 || cmd.x > state.mapWidth || cmd.y > state.mapHeight) return fail('destination off the map');
      if (cmd.facing !== undefined && !finite(cmd.facing)) return fail('bad facing');
      if (cmd.widthScale !== undefined && !(finite(cmd.widthScale) && cmd.widthScale > 0 && cmd.widthScale < 10)) return fail('bad width');
      let units = owned(state, team, cmd.unitIds);
      if (!units.length) return fail('no controllable units');
      const dest: Position = { x: cmd.x, y: cmd.y };
      const opts = { facing: cmd.facing, widthScale: cmd.widthScale, formation: cmd.formation };
      // Moving a force while some of its infantry are still climbing into an
      // APC: they carry on boarding and ride along. The APC joins the move, and
      // the vehicles wait until everyone is aboard, then move out together.
      const isCarrier = (id: string | null) => !!id && state.units.some(a => a.id === id && a.alive && a.type === 'apc' && a.team === team && a.passengers.length < 4);
      const boarders = units.some(u => u.type === 'tank' || u.type === 'apc') ? units.filter(u => u.type === 'infantry' && isCarrier(u.boardTarget)) : [];
      if (boarders.length) {
        const carriers = state.units.filter(a => boarders.some(b => b.boardTarget === a.id) && !a.insideOf);
        units = [...units.filter(u => !boarders.includes(u)), ...carriers.filter(a => !units.includes(a))];
        state.eventLog.unshift({ message: `Waiting for ${boarders.length} infantry to board, then moving out`, time: state.time, type: 'info' });
      }
      const awaitBoarding = (squads: PlayerSquad[]) => {
        if (!boarders.length) return;
        for (const sq of squads) { sq.awaitBoarding = boarders.map(b => b.id); sq.awaitUntil = state.time + BOARDING_WAIT_LIMIT; }
      };

      // Right-click on a tactical object occupies its firing positions.
      if (!cmd.queue && !cmd.attackMove) {
        const assigned = occupyCover(state, units, dest);
        if (assigned.size > 0) {
          const remaining = units.filter(u => !assigned.has(u.id));
          if (remaining.length) awaitBoarding(issueSquadMove(state, remaining, dest, opts));
          const cell = getTerrainAt(state.terrain, dest.x, dest.y)!;
          state.eventLog.unshift({ message: `${assigned.size} infantry taking cover: ${coverLabel(cell)}`, time: state.time, type: 'info' });
          pushMarker(state, 'hold', dest, team);
          return { ok: true };
        }
      }
      const onCapture = state.capturePoints.some(cp => Math.hypot(cp.pos.x - dest.x, cp.pos.y - dest.y) < cp.radius);
      awaitBoarding(issueSquadMove(state, units, dest, { ...opts, queue: !!cmd.queue, attackMove: !!cmd.attackMove }));
      pushMarker(state, onCapture ? 'capture' : cmd.attackMove ? 'attack_move' : 'move', dest, team);
      return { ok: true };
    }

    case 'attack': {
      const units = owned(state, team, cmd.unitIds);
      if (!units.length) return fail('no controllable units');
      const target = state.units.find(u => u.id === cmd.targetId);
      if (!target || !target.alive || target.insideOf || target.team === team) return fail('invalid target');
      if (!isVisibleTo(target, team)) return fail('target not visible');
      for (const u of units) {
        clearUnitOrders(u);
        u.attackTarget = target.id;
        setDestination(u, state, { x: target.pos.x, y: target.pos.y });
        u.waypoints = [];
        u.order = 'attack';
      }
      pushMarker(state, 'attack', target.pos, team);
      return { ok: true };
    }

    case 'board': {
      const apc = state.units.find(u => u.id === cmd.apcId);
      if (!apc || !apc.alive || apc.team !== team || apc.type !== 'apc') return fail('invalid transport');
      const units = owned(state, team, cmd.unitIds).filter(u => u.type === 'infantry' && u.id !== apc.id);
      if (!units.length) return fail('no infantry to board');
      // Four seats: the nearest soldiers take those still free.
      const inbound = () => state.units.filter(u => u.alive && !u.insideOf && u.boardTarget === apc.id);
      let seats = 4 - apc.passengers.length - inbound().filter(u => !units.includes(u)).length;
      if (seats <= 0) return fail('no free seats');
      for (const u of [...units].sort((a, b) => distance(a.pos, apc.pos) - distance(b.pos, apc.pos))) {
        if (seats-- <= 0) break;
        clearUnitOrders(u);
        u.order = 'move';
        u.boardTarget = apc.id;
      }
      const boarders = inbound(), meet = meetBoarders(state, apc, boarders);
      for (const u of boarders) setDestination(u, state, meet);
      pushMarker(state, 'board', meet, team);
      return { ok: true };
    }

    case 'stance': {
      if (!STANCES.includes(cmd.stance)) return fail('unknown stance');
      const units = owned(state, team, cmd.unitIds, { onBoard: true });
      if (!units.length) return fail('no controllable units');
      units.forEach(u => { u.stance = cmd.stance; });
      return { ok: true };
    }

    case 'hold': {
      const units = owned(state, team, cmd.unitIds);
      if (!units.length) return fail('no controllable units');
      units.forEach(u => { clearUnitOrders(u); u.order = 'hold_position'; u.homePos = { ...u.pos }; });
      const cx = units.reduce((s, u) => s + u.pos.x, 0) / units.length;
      const cy = units.reduce((s, u) => s + u.pos.y, 0) / units.length;
      pushMarker(state, 'hold', { x: cx, y: cy }, team);
      return { ok: true };
    }

    case 'dig': {
      const units = owned(state, team, cmd.unitIds).filter(u => u.type === 'infantry');
      if (!units.length) return fail('no infantry');
      for (const u of units) {
        const cell = getTerrainAt(state.terrain, u.pos.x, u.pos.y);
        if (!canDigHere(cell)) {
          state.eventLog.unshift({ message: `${u.type} cannot dig here`, time: state.time, type: 'info' });
          continue;
        }
        clearUnitOrders(u);
        u.order = 'entrench';
        u.digTimer = 0;
        u.targetPos = null; u.path = []; u.waypoints = []; u.finalDest = null;
        u.attackTarget = null;
      }
      return { ok: true };
    }

    case 'disembark': {
      const cs = state.cellSize;
      const apcs = owned(state, team, cmd.unitIds).filter(u => u.type === 'apc');
      if (!apcs.length) return fail('no transports');
      for (const apc of apcs) {
        for (const unit of state.units.filter(u => u.boardTarget === apc.id)) clearUnitOrders(unit);
        let unloaded = 0;
        const dismounted: string[] = [];
        for (const id of [...apc.passengers]) {
          const passenger = state.units.find(u => u.id === id && u.alive && u.insideOf === apc.id);
          if (!passenger) { apc.passengers = apc.passengers.filter(pid => pid !== id); continue; }
          let destination: Position | null = null;
          const gx = Math.floor(apc.pos.x / cs), gy = Math.floor(apc.pos.y / cs);
          search: for (let r = 1; r <= 5; r++) {
            for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
              if (!isFootprintPassable(state.terrain, gx + dx, gy + dy, false, false)) continue;
              const pos = { x: (gx + dx + 0.5) * cs, y: (gy + dy + 0.5) * cs };
              if (state.units.some(u => u.alive && !u.insideOf && u.type !== 'helicopter' && distance(u.pos, pos) < cs)) continue;
              destination = pos;
              break search;
            }
          }
          if (!destination) continue; // Keep passengers aboard if no safe exit exists.
          clearUnitOrders(passenger);
          passenger.insideOf = null;
          passenger.pos = destination;
          passenger.homePos = { ...destination };
          passenger.facing = apc.facing;
          passenger.order = 'hold_position';
          apc.passengers = apc.passengers.filter(pid => pid !== id);
          dismounted.push(passenger.id);
          unloaded++;
        }
        // Unloading a selected APC: the soldiers join the selection and hold
        // where they got out, ready for their next order.
        if (team === 'player' && apc.selected && dismounted.length) selectUnits(state, dismounted, 'add');
        state.eventLog.unshift({ message: unloaded ? `APC unloaded ${unloaded} infantry` : 'APC: no safe dismount space or no passengers', time: state.time, type: 'info' });
      }
      return { ok: true };
    }

    case 'build_radio': {
      if (!state.raas) return fail('radios exist in RAAS only');
      const apc = state.units.find(u => u.id === cmd.unitId && u.alive && u.team === team && !u.insideOf);
      if (!apc) return fail('no controllable APC');
      const why = deployRadio(state, state.raas, team, apc);
      return why ? fail(why) : { ok: true };
    }

    case 'build_spawn': {
      if (!state.raas) return fail('spawn points exist in RAAS only');
      if (!finite(cmd.x) || !finite(cmd.y)) return fail('bad position');
      const why = layOutSpawn(state, state.raas, team, { x: cmd.x, y: cmd.y });
      return why ? fail(why) : { ok: true };
    }

    default:
      return fail('unknown command');
  }
}
