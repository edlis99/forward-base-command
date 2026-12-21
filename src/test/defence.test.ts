import { beforeAll, describe, expect, it } from 'vitest';
import { createInitialState, createInputState, handleRightClickWorld, update } from '../game/engine';
import { defenceMission, getMission } from '../game/missions';
import { BREACH_LIMIT, DEFENCE_DURATION, heldSectors, sectorBuilding, WAVES } from '../game/missions/defence';
import { selectUnits } from '../game/selection';
import { getTerrainAt, isWorldFootprintPassable } from '../game/terrain';
import type { GameState } from '../game/types';
import { createUnit, distance, isGarrisoned, updateCombat } from '../game/units';
import { BattleFrame, battleStats } from '../scene3d/battleFrame';
import { unitBadgesFor } from '../scene3d/unitBadges';
import { TICK_DT } from '../game/match';

// Rule tests can run without the large terrain. Leave the wave clock at zero.
function exercise() {
  return { ...defenceMission.init(), mission: defenceMission, time: 0, script: {}, eventLog: [] } as GameState;
}

describe('Leipalingis sector control', () => {
  it('requires infantry on foot, freezes ties, and retains ownership until a full capture', () => {
    const s = exercise(), p = s.capturePoints[1];
    const make = (team: 'player' | 'enemy') => createUnit('infantry', team, p.pos.x, p.pos.y);
    const enemy = make('enemy'), friendly = make('player');
    const tank = createUnit('tank', 'enemy', p.pos.x, p.pos.y);
    const rider = make('enemy'), dead = make('enemy');
    rider.insideOf = 'transport';
    dead.alive = false;
    s.units = [enemy, friendly, tank, rider, dead];
    s.mission.update(s, 10);
    expect(s.defence!.contested[1]).toBe(true);
    expect(p.progress).toBe(1);
    friendly.pos.x += p.radius + 1;
    for (let i = 0; i < 319; i++) s.mission.update(s, TICK_DT);
    expect(p.owner).toBe('player');
    s.mission.update(s, TICK_DT);
    expect(p.owner).toBe('enemy');
    expect(s.defence!.contested[1]).toBe(false);
    enemy.pos.x += p.radius + 1;
    s.mission.update(s, 5);
    expect(p.progress).toBe(-1);
    friendly.pos.x = p.pos.x;
    s.mission.update(s, 16);
    expect(p.owner).toBe('player');
  });

  it('starts the 20 s clock on loss, clears it on recovery, then loses after a continuous breach', () => {
    const s = exercise(), [a, b, home] = s.capturePoints;
    const player = createUnit('infantry', 'player', home.pos.x, home.pos.y);
    s.units = [player, ...[a, b].map(p => createUnit('infantry', 'enemy', p.pos.x, p.pos.y))];
    s.mission.update(s, 16);
    expect(heldSectors(s)).toBe(1);
    expect(s.defence!.breach).toBe(0);
    s.mission.update(s, 3);
    s.units[1].alive = false;
    player.pos = { ...a.pos };
    s.mission.update(s, 16);
    expect(heldSectors(s)).toBe(2);
    expect(s.defence!.breach).toBe(0);
    s.units[1].alive = true;
    player.pos = { ...home.pos };
    s.mission.update(s, 16);
    s.mission.update(s, BREACH_LIMIT - TICK_DT);
    expect(s.gameOver).toBeFalsy();
    s.mission.update(s, TICK_DT);
    expect(s.gameResult).toBe('lose');
    expect(s.winner).toBe('enemy');
  });

  it.each([1, 2, 3])('scores the deadline with %i held sectors, even inside the grace period', held => {
    const s = exercise();
    for (const cp of s.capturePoints.slice(held)) { cp.owner = 'enemy'; cp.progress = -1; }
    s.time = DEFENCE_DURATION;
    s.mission.update(s, TICK_DT);
    expect(s.gameResult).toBe(held >= 2 ? 'win' : 'lose');
    expect(s.objectives[1].status).toBe(held === 3 ? 'complete' : 'failed');
    expect(s.defence!.wave).toBe(WAVES.length);
    expect(exercise().defence!.wave).toBe(0);
  });
});

describe('Defence of Leipalingis on the actual map', () => {
  let state: GameState;
  beforeAll(() => { state = createInitialState(getMission('defence')); }, 30000);

  it('places 138 separate units on passable terrain with reachable buildings inside all points', () => {
    expect(state.units.filter(u => u.type === 'infantry')).toHaveLength(120);
    expect(state.units.filter(u => u.type === 'tank' || u.type === 'apc')).toHaveLength(18);
    expect(new Set(state.units.map(u => u.pos.x + ',' + u.pos.y)).size).toBe(138);
    expect(state.units.every(u => isWorldFootprintPassable(state.terrain, u.pos.x, u.pos.y, u.type !== 'infantry'))).toBe(true);
    expect(state.defence!.groups.map(g => g.length)).toEqual([22, 22, 22]);
    expect(state.defence!.attackers).toHaveLength(72);
    state.capturePoints.forEach((cp, i) => {
      const building = sectorBuilding(i);
      expect(distance(cp.pos, building)).toBeLessThan(cp.radius);
      expect(getTerrainAt(state.terrain, building.x, building.y)?.type).toBe('urban');
    });
  });

  it('groups a building garrison without hiding a partial selection or protecting moving troops', () => {
    const s = { ...state, units: structuredClone(state.units) };
    const markers = unitBadgesFor(s), group = markers.find(b => b.ids.length > 1)!;
    expect(markers.flatMap(b => b.ids)).toHaveLength(66);
    expect(isGarrisoned(s, group.unit)).toBe(true);
    group.unit.selected = true;
    expect(unitBadgesFor(s)).toHaveLength(markers.length + 1);
    group.unit.targetPos = s.capturePoints[0].pos;
    expect(isGarrisoned(s, group.unit)).toBe(false);
    expect(unitBadgesFor({ ...s, defence: undefined })).toHaveLength(66);
  });

  it('reduces hit damage and suppression from the same shot only for garrisoned infantry', () => {
    const { x, y } = sectorBuilding(1);
    const shoot = (moving: boolean) => {
      const shooter = createUnit('infantry', 'enemy', x, y + state.cellSize);
      const target = createUnit('infantry', 'player', x, y);
      shooter.facing = -Math.PI / 2;
      shooter.critChance = 0;
      target.inCover = true;
      target.spottedByEnemy = true;
      target.detectionLevel = 1;
      if (moving) target.targetPos = state.capturePoints[1].pos;
      updateCombat(shooter, TICK_DT, { ...state, units: [shooter, target], projectiles: [], random: () => 0 });
      return { damage: target.maxHealth - target.health, suppression: target.suppression };
    };
    const exposed = shoot(true), protectedUnit = shoot(false);
    expect(exposed.damage).toBeGreaterThan(0);
    expect(protectedUnit.damage).toBeCloseTo(exposed.damage * .5);
    expect(protectedUnit.suppression).toBeCloseTo(exposed.suppression * .55);
  });

  it('measures real frame intervals separately from game speed, excluding loading, pauses and hidden tabs', () => {
    const s = { ...state, paused: true }, input = createInputState(), clock = new BattleFrame();
    clock.advance(s, input, 10, true);
    expect(s.time).toBe(0);
    s.paused = false;
    clock.advance(s, input, 10, true);
    clock.advance(s, input, .01, true);
    clock.advance(s, input, 10, false);
    clock.advance(s, input, 10, true);
    const stats = battleStats(s);
    expect(stats.averageFps).toBeCloseTo(100);
    stats.record(.05, 2, 6);
    stats.record(.94, 3, 4);
    expect(stats.slowFrames).toBe(1);
    expect(stats.fps).toBeCloseTo(3);
    expect(stats.worstMs).toBeCloseTo(940);
    expect(stats.msPerTick).toBeCloseTo(2);
    expect(battleStats(state).averageFps).toBe(0);
  });

  it('releases real columns in stages and lets a player win with a late move to the school', () => {
    const s = state, input = createInputState();
    const stepTo = (seconds: number) => {
      while (s.time < seconds - 1e-8 && !s.gameOver) update(s, input, TICK_DT);
    };
    stepTo(14);
    const attackers = s.units.filter(u => u.team === 'enemy');
    expect(attackers.every(u => !u.targetPos)).toBe(true);
    stepTo(40);
    expect(s.defence!.wave).toBe(1);
    expect(attackers.slice(0, 12).some(u => distance(u.pos, u.homePos) > 32)).toBe(true);
    expect(attackers.slice(12, 24).some(u => distance(u.pos, u.homePos) > 32)).toBe(true);
    expect(attackers.slice(24).every(u => !u.targetPos)).toBe(true);
    expect(s.units.some(u => u.lastFireTime > 0)).toBe(true);
    stepTo(110);
    expect(s.defence!.wave).toBe(2);
    // Hulls now intercept sight lines. Reinforce the school shortly after
    // the third wave starts, while the western platoon can still reach it.
    stepTo(WAVES[2].at + 10);
    expect(s.defence!.wave).toBe(3);
    selectUnits(s, s.defence!.groups[0]);
    const school = sectorBuilding(1);
    handleRightClickWorld(school.x, school.y, s);
    expect(s.units.some(u => u.selected && u.coverTarget)).toBe(true);
    stepTo(200);
    expect(s.units.some(u => u.selected && isGarrisoned(s, u) &&
      distance(u.pos, school) < s.capturePoints[1].radius)).toBe(true);
    stepTo(DEFENCE_DURATION + 1);
    expect(s.time).toBeCloseTo(DEFENCE_DURATION);
    expect(s.gameResult).toBe('win');
    expect(heldSectors(s)).toBeGreaterThanOrEqual(2);
    expect(s.script.__killsEnemy).toBeGreaterThan(0);
    expect(s.script.__lossesPlayer).toBeGreaterThan(0);
  }, 60000);
});
