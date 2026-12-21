import { CELL_SIZE } from '../constants';
import { isHumanTeam } from '../controllers';
import type { CapturePoint, GameState, MissionDef, Position, Unit, UnitType } from '../types';
import { createUnit, distance, setDestination } from '../units';

export const DEFENCE_DURATION = 240;
export const BREACH_LIMIT = 20;
const CAPTURE_SECONDS = 16;
const COLUMN_SIZE = 12;
type Tile = [number, number];
const centre = ([x, z]: Tile): Position => ({ x: (x + .5) * CELL_SIZE, y: (z + .5) * CELL_SIZE });

// The first two emplacements are the tank and APC. Infantry start in and
// around real map buildings, on the same terrain used for move and fire.
const sectors: { id: string; label: string; at: Tile; building: Tile; facing: number; posts: Tile[] }[] = [
  { id: 'flats', label: 'West court', at: [202,160], building: [200,160], facing: Math.PI, posts: [
    [198,159], [203,163], [200,159], [200,160], [200,161], [201,163], [201,164], [204,160],
    [205,157], [205,159], [201,158], [199,162], [202,155], [204,162], [200,155], [203,156], [200,162], [201,161],
    [200.38,159], [200.38,160], [200.38,161], [201.38,163],
  ] },
  { id: 'school', label: 'School', at: [214,155], building: [214,154], facing: -Math.PI / 2, posts: [
    [211,155], [216,157], [213,154], [214,154], [215,154], [214,156], [213,157], [210,157],
    [210,158], [216,151], [217,151], [212,155], [215,155], [218,157], [212,150], [213,150], [215,152], [209,154],
    [213,154.38], [214,154.38], [215,154.38], [214,156.38],
  ] },
  { id: 'market', label: 'Market square', at: [219,164], building: [220,163], facing: Math.PI / 2, posts: [
    [221,165], [217,162], [219,161], [220,161], [220,163], [221,163], [222,163], [219,167],
    [219,168], [222,166], [223,166], [217,164], [218,166], [221,164], [223,167], [225,166], [217,160], [216,159],
    [219,161.38], [220,161.38], [220,163.38], [221,163.38],
  ] },
];

/** A building within each point, reachable without a mouse. */
export function sectorBuilding(index: number) {
  return centre(sectors[index].building);
}

// Each wave has two columns. Their starting roads and first objectives are
// public briefing information, while actual contacts still need line of sight.
interface Column { at: Tile; heading: number; sector: number; next: number }
export const WAVES: { at: number; direction: string; columns: Column[] }[] = [
  { at: 15, direction: 'North', columns: [
    { at: [210,134], heading: 90, sector: 1, next: 0 },
    { at: [226,133], heading: 90, sector: 2, next: 1 },
  ] },
  { at: 75, direction: 'West', columns: [
    { at: [184,155], heading: 0, sector: 0, next: 1 },
    { at: [189,177], heading: -90, sector: 2, next: 0 },
  ] },
  { at: 140, direction: 'South + east', columns: [
    { at: [224,185], heading: -90, sector: 2, next: 0 },
    { at: [242,174], heading: 180, sector: 1, next: 2 },
  ] },
];

interface Attacker {
  id: string;
  wave: number;
  column: number;
  slot: number;
  goal?: number;
  retryAt: number;
}

export interface DefenceState {
  wave: number;
  breach: number;
  cursor: number;
  attackers: Attacker[];
  groups: string[][];
  contested: boolean[];
  result?: string;
}

export function heldSectors(state: GameState) {
  return state.capturePoints.filter(p => p.owner === 'player').length;
}

function setup(): Partial<GameState> {
  const units: Unit[] = [];
  const capturePoints: CapturePoint[] = [];
  const defence: DefenceState = { wave: 0, breach: 0, cursor: 0, attackers: [], groups: [], contested: [] };
  const make = (team: Unit['team'], type: UnitType, pos: Position, facing: number) => {
    const unit = createUnit(type, team, pos.x, pos.y);
    unit.facing = facing;
    unit.order = 'hold_position';
    units.push(unit);
    return unit.id;
  };
  for (const sector of sectors) {
    capturePoints.push({ id: sector.id, pos: centre(sector.at), label: sector.label,
      radius: 3.8 * CELL_SIZE, owner: 'player', progress: 1 });
    defence.groups.push(sector.posts.map((tile, i) => make('player',
      i === 0 ? 'tank' : i === 1 ? 'apc' : 'infantry', centre(tile), sector.facing)));
    defence.contested.push(false);
  }

  // Put the entire force on the board before play. Reserves can be scouted
  // or intercepted, and no new units appear behind the player's lines.
  WAVES.forEach((wave, w) => wave.columns.forEach((col, c) => {
    const angle = col.heading * Math.PI / 180;
    const origin = centre(col.at);
    for (let slot = 0; slot < COLUMN_SIZE; slot++) {
      const along = slot < 2 ? -slot * 1.65 : .9 - Math.floor((slot - 2) / 2) * .64;
      const side = slot < 2 ? 0 : (slot % 2 ? .82 : -.82);
      const pos = {
        x: origin.x + (along * Math.cos(angle) - side * Math.sin(angle)) * CELL_SIZE,
        y: origin.y + (along * Math.sin(angle) + side * Math.cos(angle)) * CELL_SIZE,
      };
      const id = make('enemy', slot === 0 ? 'tank' : slot === 1 ? 'apc' : 'infantry', pos, angle);
      defence.attackers.push({ id, wave: w, column: c, slot, retryAt: 0 });
    }
  }));
  return { units, defence, capturePoints, objectives: [
    { id: 'hold', description: 'Hold at least two sectors when time runs out', status: 'active' },
    { id: 'all', description: 'Finish with all three sectors', optional: true, status: 'active' },
  ] };
}

function directAssault(state: GameState, d: DefenceState) {
  // Budget at most one new path per tick. The two columns advance together
  // without doing an entire wave of A* searches on its first frame.
  const active = d.wave * WAVES[0].columns.length * COLUMN_SIZE;
  for (let i = 0; i < Math.min(active, 6); i++) {
    const a = d.attackers[d.cursor++ % active];
    const wave = WAVES[a.wave];
    // Send the vehicles and lead pair first, followed by small groups.
    const release = wave.at + a.slot * .32 + Math.floor(a.slot / 4) * 11 + a.column * 6;
    if (state.time < release || state.time < a.retryAt) continue;
    const column = wave.columns[a.column];
    // Leave a small guard in a captured sector. The others press on.
    const sector = state.capturePoints[column.sector].owner === 'enemy' && a.slot >= 5
      ? column.next : column.sector;
    const unit = state.units.find(u => u.id === a.id);
    if (!unit?.alive || unit.insideOf || unit.engaging || unit.prone) continue;
    const cp = state.capturePoints[sector];
    if (a.goal === sector && (unit.targetPos || distance(unit.pos, cp.pos) < cp.radius * .92)) continue;
    const bearing = a.slot * 2.4 + a.column * Math.PI;
    const spread = CELL_SIZE * (unit.type === 'infantry' ? .85 + (a.slot % 4) * .57 : 3.1);
    setDestination(unit, state, { x: cp.pos.x + Math.cos(bearing) * spread, y: cp.pos.y + Math.sin(bearing) * spread });
    unit.order = 'attack_move';
    unit.stance = 'aggressive';
    a.goal = sector;
    a.retryAt = state.time + 4;
    break;
  }
}

function updateDefence(state: GameState, dt: number) {
  const d = state.defence!;
  if (state.gameOver) return;
  while (d.wave < WAVES.length && state.time >= WAVES[d.wave].at) {
    const wave = WAVES[d.wave++];
    state.eventLog.unshift({ type: 'objective', time: state.time, message: `Wave ${d.wave} · ${wave.direction}` });
  }
  let friendly = 0, enemy = 0;
  for (const u of state.units) if (u.alive) {
    if (u.team === 'player') friendly++;
    else enemy++;
  }
  state.script.__killsEnemy = d.attackers.length - enemy;
  state.script.__lossesPlayer = d.groups.reduce((n, g) => n + g.length, 0) - friendly;

  const wasBreached = heldSectors(state) < 2;
  state.capturePoints.forEach((cp, i) => {
    let defenders = 0, attackers = 0;
    for (const u of state.units) {
      if (!u.alive || u.insideOf || u.type !== 'infantry' || distance(u.pos, cp.pos) > cp.radius) continue;
      if (u.team === 'player') defenders++;
      else attackers++;
    }
    d.contested[i] = defenders > 0 && attackers > 0;
    // Equal numbers freeze the meter. An empty sector retains its last owner.
    const lead = Math.sign(defenders - attackers);
    const next = cp.progress + lead * dt * 2 / CAPTURE_SECONDS;
    cp.progress = Math.abs(next) >= 1 - 1e-9 ? Math.sign(next) : next;
    const owner = cp.progress <= -1 ? 'enemy' : cp.progress >= 1 ? 'player' : cp.owner;
    if (owner !== cp.owner) {
      cp.owner = owner;
      state.eventLog.unshift({ type: 'objective', time: state.time,
        message: `${cp.label} ${owner === 'enemy' ? 'lost' : 'retaken'}` });
    }
  });
  const held = heldSectors(state);
  // The tick that flipped the second sector completed capture, not the grace period.
  d.breach = held < 2 && wasBreached ? d.breach + dt : 0;
  if (!friendly) d.result = 'Defending force eliminated';
  else if (d.breach + 1e-9 >= BREACH_LIMIT) d.result = 'Two sectors lost for 20 seconds';
  else if (!enemy && held >= 2) d.result = 'All three waves repelled';
  else if (state.time + 1e-9 >= DEFENCE_DURATION) d.result = held >= 2 ? 'The town held' : 'Too few sectors held at the deadline';
  if (d.result) {
    const win = !!friendly && held >= 2;
    state.gameOver = true;
    state.gameResult = win ? 'win' : 'lose';
    state.winner = win ? 'player' : 'enemy';
    state.objectives[0].status = win ? 'complete' : 'failed';
    state.objectives[1].status = win && held === 3 ? 'complete' : 'failed';
    return;
  }
  if (d.wave && !isHumanTeam(state, 'enemy')) directAssault(state, d);
}

export const defenceMission: MissionDef = {
  id: 'defence', name: 'Defence of Leipalingis',
  summary: 'Hold two of three sectors for four minutes. Three waves approach from different roads. Only infantry on foot can take a sector.',
  briefing: 'Garrison buildings and move reserves between the court, school and market. Losing two sectors for 20 seconds ends the defence.',
  rewardKills: false, mapLayout: 'leipalingis_region', mapSeed: 1917,
  init: setup, update: updateDefence,
};
