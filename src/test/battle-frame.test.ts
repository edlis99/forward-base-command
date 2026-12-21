import { describe, expect, it } from 'vitest';
import { createInitialState, createInputState, handleRightClickWorld } from '../game/engine';
import { stateDigest } from '../game/match';
import { leipalingisMission } from '../game/missions';
import { createUnit } from '../game/units';
import { BattleFrame, blendPose, drawPose } from '../scene3d/battleFrame';

function battle() {
  const state = createInitialState({ ...leipalingisMission, mapLayout: 'farmhouse_complex',
    init: () => ({}), update: () => {} }, undefined, { seed: 777 });
  for (const row of state.terrain.slice(8, 24)) for (const c of row.slice(8, 24)) {
    Object.assign(c, { type: 'open', blocksMovement: false, vehicleImpassable: false, traction: 1, movementCost: 1, fatigueRate: 0 });
  }
  const u = createUnit('infantry', 'player', 400, 400);
  u.selected = true;
  state.units.push(u);
  handleRightClickWorld(690, 400, state);
  const clock = new BattleFrame(), input = createInputState();
  const advance = (dt: number, running = true) => clock.advance(state, input, dt, running);
  advance(0);
  return { state, u, advance };
}

describe('battle presentation clock', () => {
  it('plays the same five seconds at 12, 30, 60 and 144 frames per second', () => {
    const end = [12, 30, 60, 144].map(fps => {
      const { state, u, advance } = battle();
      for (let i = 0; i < fps * 5; i++) advance(1 / fps);
      expect(state.time).toBeCloseTo(5, 6);
      expect(u.pos.x).toBeGreaterThan(480);
      return stateDigest(state);
    });
    expect(new Set(end).size).toBe(1);
  });

  it('fills the space between ticks without changing unit positions or moving during pause', () => {
    const { state, u, advance } = battle();
    advance(.05);
    const start = drawPose(u).x, end = u.pos.x;
    expect(end).toBeGreaterThan(start);
    advance(.025);
    expect(drawPose(u).x).toBeCloseTo((start + end) / 2);
    expect(u.pos.x).toBe(end);
    state.paused = true;
    expect(advance(1)).toBe(0);
    expect(drawPose(u).x).toBeCloseTo((start + end) / 2);
    state.paused = false;
    expect(advance(2)).toBe(0);
    expect(advance(5, false)).toBe(0);
    expect(advance(1)).toBe(0);
    expect(state.time).toBeCloseTo(.05);
    state.timeScale = 2;
    advance(.05);
    expect(state.time).toBeCloseTo(.15);
    state.timeScale = .25;
    advance(.1);
    expect(state.time).toBeCloseTo(.2);
    advance(30);
    expect(state.time).toBeCloseTo(.35);
  });

  it('starts on the sill and interpolates foot height in step with the ramp', () => {
    const u = createUnit('infantry', 'player', 90, 100);
    u.transfer = { direction: 'out', carrier: 'vehicle', steps: [], lift: .06 };
    const pose = { x: 0, y: 0, facing: 0, lift: 0 };
    blendPose(pose, {x: 100, y: 100, facing: 0, aboard: true}, u, .1);
    expect(pose.x).toBe(90);
    expect(pose.lift).toBeCloseTo(.06);
    u.pos.x = 88;
    u.transfer.lift = .03;
    blendPose(pose, {...pose}, u, .5);
    expect(pose.x).toBe(89);
    expect(pose.lift).toBeCloseTo(.045);
  });

  it('turns across the angle seam by the short arc and snaps only on relocations', () => {
    const u = createUnit('tank', 'player', 12, 10);
    u.facing = -Math.PI + .1;
    const pose = { x: 0, y: 0, facing: 0 };
    const previous = { x: 10, y: 10, facing: Math.PI - .1 };
    blendPose(pose, previous, u, .5);
    expect(pose.facing).toBeCloseTo(Math.PI);
    expect(pose.x).toBe(11);
    u.pos.x = 100;
    blendPose(pose, previous, u, .5);
    expect(pose.x).toBe(100);
  });
});
