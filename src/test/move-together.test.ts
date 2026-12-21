import { beforeAll, describe, expect, it } from 'vitest';
import { applyCommand } from '../game/commands';
import { createInitialState, createInputState, update } from '../game/engine';
import { leipalingisMission } from '../game/missions';
import { CELL_SIZE, MAP_COLS, MAP_ROWS } from '../game/constants';
import { GameState, TerrainCell, Unit, UnitType } from '../game/types';
import { issueSquadMove, spacingRadius } from '../game/playerSquads';
import { setTerrain } from '../game/terrain';
import { createUnit, distance } from '../game/units';
import { selectedUnits, selectUnits } from '../game/selection';

let base: GameState;
beforeAll(() => { base = createInitialState({ ...leipalingisMission, mapLayout: 'farmhouse_complex', init: () => ({}) }); });

function fixture(types: UnitType[], at: (i: number) => [number, number]): GameState {
  const terrain = Array.from({ length: MAP_ROWS }, (_, y) => Array.from({ length: MAP_COLS }, (_, x): TerrainCell => ({
    type: 'open', x: x * CELL_SIZE, y: y * CELL_SIZE, coverBonus: 0, concealment: 0,
    movementCost: 1, elevation: 1, blocksLOS: false, blocksMovement: false,
    vehicleImpassable: false, trampled: false, traction: 1, fatigueRate: 0,
  })));
  return { ...base, terrain, units: types.map((type, i) => createUnit(type, 'player', ...at(i))),
    script: {}, time: 0, playerSquads: [], nextMoveGroupId: 1, selectionRoster: [], previewSelected: new Set(), eventLog: [],
    capturePoints: [], gameOver: false };
}
const input = createInputState();
function run(state: GameState, seconds: number, each?: () => void) {
  for (let i = 0; i < seconds * 20; i++) { update(state, input, .05); each?.(); }
}
const spread = (units: Unit[]) => Math.max(...units.flatMap(a => units.map(b => distance(a.pos, b.pos))));
const nearest = (u: Unit, all: Unit[]) => Math.min(...all.filter(o => o !== u).map(o => distance(o.pos, u.pos)));

describe('moving together', () => {
  it('keeps infantry with the armour round a wood, not taking the short cut through it alone', () => {
    const state = fixture(['tank', 'infantry', 'infantry', 'tank'], i => [1000, 960 + i * 40]);
    for (let y = 22; y <= 40; y++) for (let x = 40; x <= 50; x++) setTerrain(state.terrain, x, y, 'forest');
    issueSquadMove(state, state.units, { x: 1900, y: 1020 }, { facing: 0 });
    let worst = 0;
    run(state, 150, () => { if (state.units.every(u => u.targetPos)) worst = Math.max(worst, ...state.units.map(u => nearest(u, state.units))); });
    // Each on its own route, the infantry went through the trees and the tanks
    // round them, some 300 px apart.
    expect(worst).toBeLessThan(120);
    expect(state.units.every(u => !u.targetPos && u.pos.x > 1750)).toBe(true);
  });

  it('runs vehicles single file through a gap at their interval, without bumping', () => {
    const state = fixture(['tank', 'apc', 'tank', 'apc'], i => [700 + (i % 2) * 48, 960 + Math.floor(i / 2) * 64]);
    // A wood with one track through it.
    for (let y = 20; y <= 42; y++) for (let x = 34; x <= 52; x++) if (y !== 31) setTerrain(state.terrain, x, y, 'forest');
    issueSquadMove(state, state.units, { x: 2000, y: 1000 }, { facing: 0 });
    let bumps = 0;
    run(state, 160, () => {
      for (const a of state.units) for (const b of state.units)
        if (a.id < b.id && (a.targetPos || b.targetPos) && distance(a.pos, b.pos) < (spacingRadius(a) + spacingRadius(b)) * .85) bumps++;
    });
    expect(bumps).toBe(0);
    expect(state.units.every(u => !u.targetPos && u.pos.x > 1800)).toBe(true);
  });

  it('sends armour that cannot get in to the nearest ground it can reach, still with its group', () => {
    const state = fixture(['tank', 'infantry', 'tank'], i => [1000, 980 + i * 32]);
    // The destination is a clearing ringed by trees: no way in for a tank.
    for (let y = 20; y <= 42; y++) for (let x = 50; x <= 70; x++) setTerrain(state.terrain, x, y, 'forest');
    for (let y = 28; y <= 34; y++) for (let x = 57; x <= 63; x++) setTerrain(state.terrain, x, y, 'open');
    issueSquadMove(state, state.units, { x: 60 * CELL_SIZE, y: 31 * CELL_SIZE }, { facing: 0 });
    const tanks = state.units.filter(u => u.type === 'tank');
    expect(tanks.every(t => t.targetPos && t.squadId != null && t.groupSpeedCap != null)).toBe(true);
    expect(state.eventLog[0].message).toMatch(/cannot get there/);
    run(state, 120);
    expect(tanks.every(t => t.pos.x > 45 * CELL_SIZE && t.pos.x < 50 * CELL_SIZE)).toBe(true);
    expect(distance(tanks[0].pos, tanks[1].pos)).toBeGreaterThan(spacingRadius(tanks[0]) * 2 - 1);
  });
});

describe('boarding with the rest of the force', () => {
  it('keeps the vehicles waiting while the infantry board, then all move out with them aboard', () => {
    const state = fixture(['infantry', 'infantry', 'tank', 'apc'], i => (i < 2 ? [900, 1000 + i * 30] : i === 2 ? [1000, 1100] : [1050, 1000]));
    const [a, b, tank, apc] = state.units;
    expect(applyCommand(state, 'player', { type: 'board', unitIds: [a.id, b.id], apcId: apc.id }).ok).toBe(true);
    run(state, .5);
    // The player now sends the tank and the still-boarding infantry on.
    expect(applyCommand(state, 'player', { type: 'move', unitIds: [a.id, b.id, tank.id], x: 2000, y: 1000 }).ok).toBe(true);
    expect(a.boardTarget).toBe(apc.id);
    expect(apc.squadId).toBe(tank.squadId);
    const tankStart = { ...tank.pos };
    let movedEarly = false;
    for (let i = 0; i < 20 * 30 && (!a.insideOf || !b.insideOf); i++) {
      update(state, input, .05);
      if (!(a.insideOf && b.insideOf) && distance(tank.pos, tankStart) > 4) movedEarly = true;
    }
    expect(a.insideOf).toBe(apc.id); expect(b.insideOf).toBe(apc.id);
    expect(movedEarly).toBe(false);
    run(state, 90);
    expect(tank.pos.x).toBeGreaterThan(1800); expect(apc.pos.x).toBeGreaterThan(1800);
    expect(apc.passengers).toEqual([a.id, b.id]);
  });

  it('lets infantry ordered on their own give up boarding', () => {
    const state = fixture(['infantry', 'apc'], i => (i ? [1200, 1000] : [900, 1000]));
    const [soldier, apc] = state.units;
    applyCommand(state, 'player', { type: 'board', unitIds: [soldier.id], apcId: apc.id });
    applyCommand(state, 'player', { type: 'move', unitIds: [soldier.id], x: 600, y: 1000 });
    expect(soldier.boardTarget).toBeNull();
    expect(apc.squadId).toBeNull();
  });

  it('selects the infantry getting out of a selected APC and has them hold for orders', () => {
    const state = fixture(['apc', 'infantry', 'infantry'], () => [1000, 1000]);
    const [apc, ...riders] = state.units;
    for (const r of riders) { r.insideOf = apc.id; apc.passengers.push(r.id); }
    selectUnits(state, [apc.id]);
    expect(applyCommand(state, 'player', { type: 'disembark', unitIds: [apc.id] }).ok).toBe(true);
    run(state, 4);
    expect(riders.every(r => !r.insideOf && r.selected && r.order === 'hold_position')).toBe(true);
    expect(selectedUnits(state).map(u => u.id).sort()).toEqual([apc.id, ...riders.map(r => r.id)].sort());
  });

  it('leaves the selection alone when an unselected APC unloads', () => {
    const state = fixture(['apc', 'infantry'], () => [1000, 1000]);
    const [apc, rider] = state.units;
    rider.insideOf = apc.id; apc.passengers.push(rider.id);
    applyCommand(state, 'player', { type: 'disembark', unitIds: [apc.id] });
    run(state, 4);
    expect(rider.insideOf).toBeNull(); expect(rider.selected).toBe(false);
  });
});
