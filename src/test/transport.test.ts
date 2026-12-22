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

describe('ramp interruptions', () => {
  it('backs down from the current step, waits for the foot before holding and stays exposed', () => {
    const {state, first, second, carrier, shooter, ticks} = setup();
    carrier.passengers = [second.id];
    first.insideOf = null;
    first.pos.x -= 14;
    first.spottedByEnemy = true;
    first.detectionLevel = 1;
    shooter.attackTimer = 1.15;
    applyCommand(state,'player',{type:'board',unitIds:[first.id],apcId:carrier.id});
    ticks(19);
    const start = first.transfer!.lift;
    const x = first.pos.x;
    expect(start).toBeGreaterThan(.02);
    applyCommand(state,'player',{type:'hold',unitIds:[first.id]});
    ticks(1);
    expect(first.pos.x).toBeLessThan(x);
    expect(x - first.pos.x).toBeLessThan(.3);
    expect(first.transfer!.lift).toBeLessThan(start);
    expect(first.transfer!.lift).toBeGreaterThan(0);
    const pausedAt = {...first.pos};
    state.paused = true;
    ticks(40);
    expect(first.pos).toEqual(pausedAt);
    state.paused = false;
    ticks(4);
    expect(first.health).toBeLessThan(first.maxHealth);
    expect(first.transfer!.lift).toBeGreaterThan(0);
    ticks(14);
    expect(first.insideOf).toBeNull();
    expect(carrier.passengers).toEqual([second.id]);
    expect(first.transfer).toBeUndefined();
    expect(first.order).toBe('hold_position');
    expect(first.homePos).toEqual(first.pos);
    expect(first.pos.x).toBeCloseTo(carrier.pos.x - .326*32);
  });

  it('waits for solid ground before digging, including a cancellation at the top step', () => {
    const {state, first, second, carrier, shooter, ticks} = setup();
    carrier.passengers = [second.id];
    first.insideOf = null;
    first.pos.x -= 14;
    shooter.stance = 'hold_fire';
    applyCommand(state,'player',{type:'board',unitIds:[first.id],apcId:carrier.id});
    ticks(27);
    expect(first.transfer!.lift).toBeCloseTo(.062);
    applyCommand(state,'player',{type:'dig',unitIds:[first.id]});
    ticks(9);
    expect(first.transfer!.lift).toBeGreaterThan(0);
    expect(first.digTimer).toBe(0);
    expect(carrier.ramp!.angle).toBeGreaterThan(Math.PI/2);
    ticks(12);
    expect(first.transfer).toBeUndefined();
    expect(first.digTimer).toBeGreaterThan(0);
    expect(first.insideOf).toBeNull();
    expect(first.order).toBe('entrench');
  });

  it('delays the next boarder until the reversing soldier has cleared the ramp', () => {
    const {state, first, second, carrier, shooter, ticks} = setup();
    carrier.passengers = [];
    first.insideOf = second.insideOf = null;
    first.pos.x -= 14;
    second.pos.x -= 19;
    shooter.stance = 'hold_fire';
    applyCommand(state,'player',{type:'board',unitIds:[first.id,second.id],apcId:carrier.id});
    ticks(25);
    const close = carrier.ramp!.close;
    applyCommand(state,'player',{type:'move',unitIds:[first.id],x:930,y:972});
    ticks(1);
    expect(carrier.ramp!.close).toBeGreaterThan(close);
    expect(first.transfer!.reverseAt).toBeDefined();
    for (let i=0; i<40 && first.transfer; i++) {
      expect(second.transfer!.lift).toBe(0);
      expect(carrier.ramp!.angle).toBeGreaterThan(Math.PI/2);
      ticks(1);
    }
    ticks(50);
    expect(first.pos.x).toBeLessThan(carrier.pos.x - .326*32);
    expect(first.insideOf).toBeNull();
    expect(second.insideOf).toBe(carrier.id);
    expect(carrier.passengers).toEqual([second.id]);
  });

  it('holds the remaining passengers inside if another vehicle rolls under the ramp', () => {
    const {state, first, second, carrier, shooter, ticks, unload} = setup();
    shooter.stance = 'hold_fire';
    unload(); ticks(8);
    state.units.push(createUnit('tank','player',carrier.pos.x-14,carrier.pos.y));
    ticks(45);
    expect(first.insideOf).toBe(carrier.id);
    expect(second.insideOf).toBe(carrier.id);
    expect(first.transfer).toBeUndefined();
    expect(second.transfer).toBeUndefined();
    expect(carrier.ramp).toBeUndefined();
  });

  it.each([0, Math.PI/2, -2.37])('routes around the hull from rear fire at yaw %f and reserves separate sheltered slots', angle => {
    const {state, first, second, carrier, shooter, ticks, unload} = setup(angle);
    unload(); ticks(14);
    expect(first.transfer?.threat?.pos).toEqual(shooter.pos);
    shooter.stance = 'hold_fire';
    ticks(14);
    expect(first.transfer?.diverted).toBe(true);
    for (let i=0;i<60;i++) {
      ticks(1);
      const dx = (first.pos.x - carrier.pos.x)/32, dy = (first.pos.y - carrier.pos.y)/32;
      const along = dx*Math.cos(angle) + dy*Math.sin(angle);
      const lateral = dy*Math.cos(angle) - dx*Math.sin(angle);
      if (along > -.218 && along < .234) expect(Math.abs(lateral)).toBeGreaterThan(.093);
    }
    expect(Math.hypot(first.pos.x-second.pos.x, first.pos.y-second.pos.y)).toBeGreaterThan(4.7);
    for (const u of [first,second]) {
      expect(u.transfer).toBeUndefined();
      expect(screenedByArmour(state, shooter, u)).toBe(true);
      expect(u.inCover).toBe(false);
    }
    const hp = first.health;
    shooter.stance = 'defend';
    shooter.attackTarget = first.id;
    first.spottedByEnemy = true;
    updateCombat(shooter,.05,state);
    expect(first.health).toBe(hp);
  });

  it('reacts to a near miss, not later movement of the unseen shooter', () => {
    const {state, first, carrier, shooter, ticks, unload} = setup();
    shooter.pos = {x:carrier.pos.x - 9,y:carrier.pos.y - 78};
    shooter.facing = Math.PI/2;
    state.random = () => .99;
    unload(); ticks(14);
    expect(first.health).toBe(first.maxHealth);
    const source = {...shooter.pos};
    expect(first.transfer?.threat?.pos).toEqual(source);
    shooter.stance = 'hold_fire';
    shooter.pos.y += 156;
    ticks(16);
    expect(first.transfer?.threat?.pos).toEqual(source);
    expect(first.transfer?.diverted).toBe(true);
    ticks(30);
    expect(first.pos.y).toBeGreaterThan(carrier.pos.y);
    expect(screenedByArmour(state, shooter, first)).toBe(false);
    shooter.pos = source;
    expect(screenedByArmour(state, shooter, first)).toBe(true);
  });
});

describe('full carrier clearance', () => {
  it.each([[ -78, 0 ],[ -31,-74 ],[ -9, -78 ]])('keeps four soldiers apart during a dismount under fire from %i, %i', (dx,dy) => {
    const {state, first, second, carrier, shooter, ticks, unload} = setup();
    const group = [first,second];
    for (let i=0; i<2; i++) {
      const u = createUnit('infantry','player',carrier.pos.x,carrier.pos.y);
      u.insideOf = carrier.id;
      u.stance = 'hold_fire';
      group.push(u);
      carrier.passengers.push(u.id);
      state.units.push(u);
    }
    shooter.pos = {x:carrier.pos.x + dx,y:carrier.pos.y + dy};
    shooter.facing = Math.atan2(-dy, -dx-7);
    unload(); ticks(14);
    expect(first.transfer?.threat).toBeDefined();
    shooter.stance = 'hold_fire';
    // Cancel pursuit as well as firing so the shot angle stays constant.
    applyCommand(state,'enemy',{type:'hold',unitIds:[shooter.id]});
    const origin = {...shooter.pos};
    let minimum = Infinity;
    for (let tick=0; tick<125; tick++) {
      ticks(1);
      const walking = group.filter(u=>!u.insideOf);
      for (const [i,u] of walking.entries()) for (const v of walking.slice(i+1)) {
        minimum = Math.min(minimum, Math.hypot(u.pos.x-v.pos.x,u.pos.y-v.pos.y)/32);
      }
    }
    expect(carrier.passengers.length).toBe(0);
    expect(shooter.pos).toEqual(origin);
    expect(minimum).toBeGreaterThan(.065);
    for (const u of group) {
      expect(u.transfer).toBeUndefined();
      expect(screenedByArmour(state, shooter, u)).toBe(true);
    }
  });
});
