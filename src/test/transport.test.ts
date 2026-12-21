import { beforeAll, describe, expect, it } from 'vitest';
import { applyCommand } from '../game/commands';
import { createInitialState, createInputState, update } from '../game/engine';
import { leipalingisMission } from '../game/missions';
import { screenedByArmour } from '../game/rampGeometry';
import { setTerrain } from '../game/terrain';
import { createUnit, updateCombat } from '../game/units';
import type { GameState } from '../game/types';

let base: GameState;
beforeAll(() => {
  base = createInitialState({ ...leipalingisMission, mapLayout: 'farmhouse_complex',
    init: () => ({}), update: () => {} }, undefined, {controllers: { player: 'human', enemy: 'human' }});
  for (let y = 22; y <= 40; y++) for (let x = 22; x <= 40; x++) {
    setTerrain(base.terrain, x, y, 'open');
    Object.assign(base.terrain[y][x], { elevation: 1, concealment: 0, prop: undefined });
  }
});
function setup(angle = 0, front = false) {
  const carrier = createUnit('apc', 'player', 1008, 1008);
  const first = createUnit('infantry', 'player', 1008, 1008);
  const second = createUnit('infantry', 'player', 1008, 1008);
  const d = front ? 78 : -78;
  const shooter = createUnit('infantry', 'enemy', 1008 + d * Math.cos(angle), 1008 + d * Math.sin(angle));
  shooter.facing = angle + (front ? Math.PI : 0);
  shooter.attackTarget = first.id;
  shooter.order = 'attack';
  carrier.facing = angle;
  carrier.spottedByEnemy = true;
  carrier.detectionLevel = 1;
  carrier.passengers = [first.id, second.id];
  first.insideOf = second.insideOf = carrier.id;
  carrier.stance = first.stance = second.stance = 'hold_fire';
  const state: GameState = { ...base, units: [carrier, first, second, shooter], script: {}, random: () => .2,
    projectiles: [], commandMarkers: [], explosions: [], wreckage: [], eventLog: [], playerSquads: [], ghostContacts: [] };
  const input = createInputState();
  const ticks = (n: number) => { for (let i=0; i<n; i++) update(state, input, .05); };
  const unload = () => applyCommand(state, 'player', {type:'disembark', unitIds:[carrier.id]});
  return {state, first, second, carrier, shooter, ticks, unload};
}

describe('APC transfers under fire', () => {
  it('protects waiting passengers and applies normal damage, suppression and impact height on the first exposed tick', () => {
    const {state, first, second, carrier, shooter, ticks, unload} = setup();
    expect(unload().ok).toBe(true);
    ticks(13);
    expect(carrier.ramp?.angle).toBeGreaterThan(Math.PI/2);
    expect(first.insideOf).toBe(carrier.id);
    expect(first.health).toBe(first.maxHealth);
    expect(shooter.ammo).toBe(shooter.maxAmmo);
    state.paused = true;
    ticks(20);
    expect(first.insideOf).toBe(carrier.id);
    state.paused = false;
    ticks(1);
    expect(first.insideOf).toBeNull();
    expect(first.transfer?.lift).toBeGreaterThan(0);
    expect(first.health).toBeLessThan(first.maxHealth);
    expect(first.suppression).toBeGreaterThan(0);
    expect(first.lastDamageTime).toBe(state.time);
    expect(state.projectiles[0]).toMatchObject({ to:first.pos, hit:true, targetLift:first.transfer?.lift });
    expect(carrier.passengers).toEqual([second.id]);
    expect(second.health).toBe(second.maxHealth);
    const hp = first.health;
    shooter.stance = 'hold_fire';
    ticks(52);
    expect(first.health).toBe(hp);
    expect(first.transfer).toBeUndefined();
    expect(carrier.ramp).toBeUndefined();
  });

  it('allows automatic fire to switch from the carrier to the newly exposed passenger', () => {
    const {first, shooter, carrier, ticks, unload} = setup();
    shooter.order = 'idle';
    shooter.attackTarget = carrier.id;
    shooter.attackTimer = .85;
    unload(); ticks(18);
    expect(shooter.attackTarget).toBe(first.id);
    expect(first.transfer?.lift).toBeGreaterThan(0);
    expect(first.health).toBeLessThan(first.maxHealth);
  });

  it('keeps a casualty where struck while the next soldier continues out', () => {
    const {first, second, carrier, shooter, ticks, unload} = setup();
    first.health = 1;
    unload(); ticks(14);
    expect(first.alive).toBe(false);
    expect(first.transfer).toBeUndefined();
    expect(shooter.kills).toBe(1);
    expect(carrier.passengers).toEqual([second.id]);
    expect(second.health).toBe(second.maxHealth);
    shooter.stance = 'hold_fire';
    const fell = {...first.pos};
    ticks(60);
    expect(first.pos).toEqual(fell);
    expect(carrier.passengers).toEqual([]);
    expect(second.insideOf).toBeNull();
    expect(second.alive).toBe(true);
    expect(second.health).toBe(second.maxHealth);
  });

  it.each([0, Math.PI/2, -2.37])('blocks fire through the hull at yaw %f even on a shared contact', angle => {
    const {state, first, carrier, shooter, ticks, unload} = setup(angle,true);
    unload(); ticks(15);
    expect(first.transfer?.lift).toBeGreaterThan(0);
    expect(first.spottedByEnemy).toBe(false);
    // A different observer sees the ramp. Even a direct order cannot fire through the hull.
    first.detectionLevel = 1;
    first.spottedByEnemy = true;
    expect(screenedByArmour(state, shooter, first)).toBe(true);
    updateCombat(shooter, .05, state);
    expect(shooter.ammo).toBe(shooter.maxAmmo);
    expect(first.health).toBe(first.maxHealth);
    expect(first.suppression).toBe(0);
    expect(state.projectiles).toHaveLength(0);
    // Move to the side of the ramp without crossing the hull.
    shooter.pos.x = first.pos.x - 75*Math.sin(angle);
    shooter.pos.y = first.pos.y + 75*Math.cos(angle);
    shooter.facing = angle - Math.PI/2;
    expect(screenedByArmour(state, shooter, first)).toBe(false);
    updateCombat(shooter, .05, state);
    expect(first.health).toBeLessThan(first.maxHealth);
    expect(carrier.health).toBe(carrier.maxHealth);
  });

  it('keeps protecting a dismounted soldier behind the hull until it moves out of the way', () => {
    const {state, first, carrier, shooter, ticks, unload} = setup(0,true);
    shooter.stance = 'hold_fire';
    unload(); ticks(74);
    expect(first.transfer).toBeUndefined();
    shooter.pos.y = carrier.pos.y + (carrier.pos.y - first.pos.y) * 78 / (carrier.pos.x - first.pos.x);
    expect(screenedByArmour(state, shooter, first)).toBe(true);
    expect(screenedByArmour(state, first, shooter)).toBe(true);
    carrier.pos.y -= 24;
    expect(screenedByArmour(state, shooter, first)).toBe(false);
  });

  it('can hit a soldier walking up the ramp but cannot hit him in his seat', () => {
    const {state, first, second, carrier, shooter, ticks} = setup();
    carrier.passengers = [second.id];
    first.insideOf = null;
    first.pos.x -= 14;
    first.spottedByEnemy = true;
    first.detectionLevel = 1;
    shooter.attackTimer = .8;
    expect(applyCommand(state,'player',{type:'board',unitIds:[first.id],apcId:carrier.id}).ok).toBe(true);
    ticks(17);
    expect(first.transfer?.lift).toBeGreaterThan(0);
    expect(first.health).toBeLessThan(first.maxHealth);
    const hp = first.health;
    ticks(40);
    expect(first.insideOf).toBe(carrier.id);
    expect(first.health).toBe(hp);
    expect(carrier.passengers).toEqual([second.id,first.id]);
  });

  it('finishes the ramp before obeying a fresh hold order, remaining vulnerable', () => {
    const {state, first, shooter, ticks, unload} = setup();
    shooter.attackTimer = 1;
    unload(); ticks(14);
    applyCommand(state,'player',{type:'hold',unitIds:[first.id]});
    expect(first.transfer?.lift).toBeGreaterThan(0);
    ticks(7);
    expect(first.transfer?.lift).toBeGreaterThan(0);
    expect(first.health).toBeLessThan(first.maxHealth);
    ticks(10);
    expect(first.transfer).toBeUndefined();
    expect(first.order).toBe('hold_position');
    expect(first.homePos).toEqual(first.pos);
  });

  it('clears the queue on loss of the carrier without ejecting an exposed soldier twice', () => {
    const {first, second, carrier, shooter, ticks, unload} = setup();
    carrier.health = 1;
    shooter.attackTarget = carrier.id;
    shooter.attackTimer = .79;
    unload(); ticks(18);
    expect(carrier.alive).toBe(false);
    expect(carrier.ramp).toBeUndefined();
    expect(carrier.passengers).toHaveLength(0);
    expect(first.health).toBe(first.maxHealth);
    expect(second.health).toBeLessThan(second.maxHealth);
    for (const man of [first,second]) {
      expect(man.insideOf).toBeNull();
      expect(man.transfer).toBeUndefined();
    }
  });
});
