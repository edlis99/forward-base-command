import { describe, expect, it } from 'vitest';
import type { Explosion, GameState, Projectile, Wreckage } from '../game/types';
import { ATLAS_H, ATLAS_W, CELL, COLS, TEX, buildAtlas } from '../scene3d/fxAtlas';
import { ParticlePool, blast, burnWreck, impact, makeBuffers, muzzleFlash } from '../scene3d/combatParticles';
import { FxDirector, makeTracerBuffers, mulberry32 } from '../scene3d/combatFx';

const flat = () => 0;
const cam = { x: 0, y: 30, z: 20 };
const battle = (over: Partial<GameState> = {}) => ({ units: [], projectiles: [], explosions: [], wreckage: [], ...over }) as unknown as GameState;
const shell = (over: Partial<Projectile> = {}): Projectile => ({ from: { x: 320, y: 320 }, to: { x: 640, y: 352 }, timer: .4, life: .4, hit: true, crit: false, team: 'player', shooter: 'tank', targetType: 'tank', ...over });

/** Alpha of the texel at a fraction (0..1) across a sheet cell. */
function alphaAt(data: Uint8Array, cell: number, fx: number, fy: number) {
  const x = (cell % COLS) * CELL + Math.floor(fx * (CELL - 1)), y = Math.floor(cell / COLS) * CELL + Math.floor(fy * (CELL - 1));
  return data[(y * ATLAS_W + x) * 4 + 3];
}
const rgbAt = (data: Uint8Array, cell: number, fx: number, fy: number) => {
  const x = (cell % COLS) * CELL + Math.floor(fx * (CELL - 1)), y = Math.floor(cell / COLS) * CELL + Math.floor(fy * (CELL - 1)), i = (y * ATLAS_W + x) * 4;
  return [data[i], data[i + 1], data[i + 2]];
};

describe('the effects sprite sheet', () => {
  const data = buildAtlas();
  const cells = [...TEX.smoke, ...TEX.fire, TEX.star, TEX.dot, TEX.ring, TEX.scorch, TEX.chunk, TEX.glow];

  it('is drawn in full, every cell with something in it and clear at its edges (no square borders)', () => {
    expect(data.length).toBe(ATLAS_W * ATLAS_H * 4);
    for (const cell of cells) {
      let solid = 0, edge = 0;
      for (let i = 0; i < CELL; i++) {
        for (let j = 0; j < CELL; j++) if (alphaAt(data, cell, i / (CELL - 1), j / (CELL - 1)) > 40) solid++;
        edge = Math.max(edge, alphaAt(data, cell, i / (CELL - 1), 0), alphaAt(data, cell, i / (CELL - 1), 1), alphaAt(data, cell, 0, i / (CELL - 1)), alphaAt(data, cell, 1, i / (CELL - 1)));
      }
      expect(solid, `cell ${cell} is empty`).toBeGreaterThan(80);
      expect(edge, `cell ${cell} touches its border`).toBeLessThan(6);
    }
  });

  it('draws smoke that is thick in the middle and the four puffs differently', () => {
    for (const cell of TEX.smoke) expect(alphaAt(data, cell, .5, .5)).toBeGreaterThan(200);
    const sample = (cell: number) => [.3, .4, .6, .7].map(f => alphaAt(data, cell, f, .35)).join();
    expect(new Set(TEX.smoke.map(sample)).size).toBe(TEX.smoke.length);
  });

  it('draws fire white-hot in the middle and red-orange towards the edge, and a flash with a bright core', () => {
    for (const cell of TEX.fire) {
      const core = rgbAt(data, cell, .5, .5), rim = rgbAt(data, cell, .5, .17);
      expect(core[2], 'blue of the core').toBeGreaterThan(rim[2]);
      expect(core[1]).toBeGreaterThan(200);
    }
    expect(alphaAt(data, TEX.star, .5, .5)).toBeGreaterThan(240);
  });
});

describe('the particle pool', () => {
  const smokeSpawn = { layer: 'smoke' as const, tex: 0, x: 5, y: 1, z: 5, life: 1, size0: .2, size1: .8 };

  it('lets a particle live its life and then frees its place; a paused clock changes nothing', () => {
    const pool = new ParticlePool(8, flat);
    pool.spawn({ ...smokeSpawn, vy: 1 });
    pool.update(0);
    pool.update(NaN);
    expect(pool.count).toBe(1);
    pool.update(.5);
    expect(pool.count).toBe(1);
    pool.update(.6);
    expect(pool.count).toBe(0);
  });

  it('keeps a particle invisible and still until its delay has passed', () => {
    const pool = new ParticlePool(8, flat), out = makeBuffers(8);
    pool.spawn({ ...smokeSpawn, vy: 2, delay: .3 });
    pool.update(.2);
    expect(pool.fill('smoke', out, cam)).toBe(0);
    pool.update(.2);
    expect(pool.fill('smoke', out, cam)).toBe(1);
    expect(out.pos[1]).toBeCloseTo(1 + 2 * .1, 2); // it has been moving for 0.1 s only
  });

  it('moves with velocity, drag, gravity and wind', () => {
    const pool = new ParticlePool(8, flat), out = makeBuffers(8);
    pool.spawn({ ...smokeSpawn, life: 3, vx: 1, drag: 0, gravity: 0, wind: 0, size0: 0, size1: 0, lift: 0 });
    pool.spawn({ ...smokeSpawn, life: 3, vx: 1, drag: 3, size0: 0, size1: 0, lift: 0 });
    pool.spawn({ ...smokeSpawn, life: 3, y: 5, gravity: 4, size0: 0, size1: 0, lift: 0 });
    pool.spawn({ ...smokeSpawn, life: 3, wind: 1, size0: 0, size1: 0, lift: 0 });
    for (let i = 0; i < 100; i++) pool.update(.01);
    pool.fill('smoke', out, cam);
    expect(out.pos[0]).toBeCloseTo(6, 1); // free flight
    expect(out.pos[3]).toBeCloseTo(5 + (1 - Math.exp(-3)) / 3, 1); // drag shortens it
    expect(out.pos[7]).toBeCloseTo(5 - 2, 1); // falls under gravity: y = 5 - g t^2 / 2
    expect(out.pos[9]).toBeGreaterThan(5.1); // the wind carries it
  });

  it('rests or bounces on the ground it is given and never sinks through it', () => {
    const hill = (x: number) => x * .1;
    const pool = new ParticlePool(8, hill), out = makeBuffers(8), at = { size0: 0, size1: 0, lift: 0, life: 9, x: 2, y: .5, vx: 1.5, vy: -3, gravity: 5 };
    pool.spawn({ ...smokeSpawn, ...at, ground: 'bounce' });
    pool.spawn({ ...smokeSpawn, ...at, ground: 'stop' });
    let rose = false, previous = Infinity;
    for (let i = 0; i < 160; i++) {
      pool.update(.025);
      pool.fill('smoke', out, cam);
      for (let k = 0; k < 2; k++) expect(out.pos[k * 3 + 1]).toBeGreaterThanOrEqual(hill(out.pos[k * 3]) - 1e-6);
      if (out.pos[1] - hill(out.pos[0]) > previous + .02) rose = true; // the bouncing one goes up again after landing
      previous = out.pos[1] - hill(out.pos[0]);
    }
    expect(rose).toBe(true);
    for (let k = 0; k < 2; k++) expect(out.pos[k * 3 + 1] - hill(out.pos[k * 3])).toBeLessThan(.02); // both come to rest on it
  });

  it('keeps a billboard clear of the terrain, and a flat mark just above it', () => {
    const pool = new ParticlePool(8, () => 2), out = makeBuffers(8);
    pool.spawn({ ...smokeSpawn, y: 2, size0: 1, size1: 1, life: 5 });
    pool.spawn({ ...smokeSpawn, y: 2, size0: 1, size1: 1, life: 5, flat: true });
    pool.update(.1);
    pool.fill('smoke', out, { x: 5, y: 3, z: 5 });
    expect(out.pos[1]).toBeGreaterThanOrEqual(2 + .5 * out.data[0] - 1e-6);
    expect(out.pos[4]).toBeCloseTo(2.03, 3);
    expect(out.data[3]).toBe(0);
    expect(out.data[7]).toBe(1);
  });

  it('fades in and out, and enlarges what a far-away camera sees', () => {
    const pool = new ParticlePool(8, flat), out = makeBuffers(8);
    pool.spawn({ ...smokeSpawn, life: 10, a: .8, fadeIn: .2, fadeOut: .6, size0: 1, size1: 1 });
    const alphaNow = () => { pool.fill('smoke', out, cam); return out.color[3]; };
    pool.update(0.01); const born = alphaNow();
    pool.update(2); const peak = alphaNow();
    pool.update(6); const fading = alphaNow();
    expect(born).toBeLessThan(.05);
    expect(peak).toBeCloseTo(.8, 1);
    expect(fading).toBeLessThan(.45);
    const near = (pool.fill('smoke', out, cam), out.data[0]);
    pool.fill('smoke', out, { x: 0, y: 300, z: 300 });
    expect(out.data[0]).toBeGreaterThan(near * 3);
    expect(out.data[0]).toBeLessThanOrEqual(3.5 + 1e-6);
  });

  it('is never overfull: a new particle replaces the one furthest through its life, sparing a fresh burn mark', () => {
    const pool = new ParticlePool(4, flat), out = makeBuffers(4);
    pool.spawn({ ...smokeSpawn, x: 1, life: 100 });
    pool.spawn({ ...smokeSpawn, x: 2, life: 10 });
    pool.update(5);
    pool.spawn({ ...smokeSpawn, x: 3, life: 10 });
    pool.spawn({ ...smokeSpawn, x: 4, life: 10 });
    expect(pool.count).toBe(4);
    pool.spawn({ ...smokeSpawn, x: 9, life: 10 });
    expect(pool.count).toBe(4);
    pool.fill('smoke', out, cam);
    const xs = [out.pos[0], out.pos[3], out.pos[6], out.pos[9]].sort();
    expect(xs).toContain(9);
    expect(xs).not.toContain(2); // the oldest of the 10-second ones went
    expect(xs).toContain(1);
  });

  it('writes only finite numbers', () => {
    const pool = new ParticlePool(900, flat), out = makeBuffers(900), r = mulberry32(7);
    blast(pool, r, { x: 5, z: 5, kind: 'tank' });
    for (let i = 0; i < 80; i++) { pool.update(.05); for (const layer of ['smoke', 'fire'] as const) { const n = pool.fill(layer, out, cam); for (let k = 0; k < n * 4; k++) { expect(Number.isFinite(out.data[k])).toBe(true); expect(Number.isFinite(out.color[k])).toBe(true); } for (let k = 0; k < n * 3; k++) expect(Number.isFinite(out.pos[k])).toBe(true); } }
  });
});

describe('the effect recipes', () => {
  const layers = (pool: ParticlePool) => { const o = makeBuffers(pool.capacity); return { smoke: pool.fill('smoke', o, cam), fire: pool.fill('fire', o, cam) }; };
  const settle = (pool: ParticlePool) => pool.update(.001) as void;

  it('gives a tank gun a flash, flame and smoke, and a rifle only a small flash', () => {
    const gun = new ParticlePool(900, flat), rifle = new ParticlePool(900, flat);
    muzzleFlash(gun, mulberry32(1), { x: 5, y: .12, z: 5, dx: 1, dz: 0, heavy: true, light: false, warm: 0 });
    muzzleFlash(rifle, mulberry32(1), { x: 5, y: .11, z: 5, dx: 1, dz: 0, heavy: false, light: true, warm: 1 });
    settle(gun); settle(rifle);
    const g = layers(gun), r = layers(rifle);
    expect(g.fire).toBeGreaterThanOrEqual(3);
    expect(g.smoke).toBeGreaterThanOrEqual(4);
    expect(r.fire).toBe(1);
    expect(r.smoke).toBeLessThanOrEqual(1);
  });

  it('makes a vehicle blast with fire, smoke, debris and a lasting burn mark, and a soldier\'s death a small puff of dirt without fire', () => {
    const tank = new ParticlePool(900, flat), man = new ParticlePool(900, flat), out = makeBuffers(900);
    blast(tank, mulberry32(2), { x: 8, z: 8, kind: 'tank' });
    blast(man, mulberry32(2), { x: 8, z: 8, kind: 'infantry' });
    tank.update(.2); man.update(.2);
    const t = layers(tank), m = layers(man);
    expect(t.fire).toBeGreaterThan(10);
    expect(t.smoke).toBeGreaterThan(10);
    expect(m.fire).toBe(0);
    expect(m.smoke).toBeGreaterThan(0);
    expect(m.smoke + m.fire).toBeLessThan((t.smoke + t.fire) / 3);
    // The burn mark: a flat, ground-hugging mark that outlasts the smoke by a long way.
    tank.update(30);
    const n = tank.fill('smoke', out, cam);
    expect(n).toBe(1);
    expect(out.data[3]).toBe(1);
    tank.update(70);
    expect(tank.count).toBe(0);
  });

  it('is the same every time for the same seed, and different for another', () => {
    const run = (seed: number) => { const pool = new ParticlePool(900, flat), out = makeBuffers(900); blast(pool, mulberry32(seed), { x: 3, z: 4, kind: 'tank' }); pool.update(.3); pool.fill('fire', out, cam); return Array.from(out.pos.slice(0, 30)).join(); };
    expect(run(5)).toBe(run(5));
    expect(run(5)).not.toBe(run(6));
  });

  it('sparks on armour, dust on earth', () => {
    const armour = new ParticlePool(900, flat), earth = new ParticlePool(900, flat);
    impact(armour, mulberry32(3), { x: 5, y: .1, z: 5, hit: true, crit: false, heavy: true, light: false, armour: true });
    impact(earth, mulberry32(3), { x: 5, y: 0, z: 5, hit: false, crit: false, heavy: true, light: false, armour: false });
    settle(armour); settle(earth);
    expect(layers(armour).fire).toBeGreaterThan(5);
    expect(layers(earth).fire).toBeLessThanOrEqual(1);
    expect(layers(earth).smoke).toBeGreaterThan(2);
  });

  it('burns a wreck: flames and black smoke at first, thin smoke and no flames much later', () => {
    const run = (age: number) => {
      const pool = new ParticlePool(900, flat), em = { smoke: 0, fire: 0 };
      for (let t = 0; t < 5; t += .05) { burnWreck(pool, mulberry32(4), em, { x: 5, z: 5, age: age + t, heli: false }, .05); pool.update(.05); }
      return layers(pool);
    };
    const early = run(2), late = run(70);
    expect(early.fire).toBeGreaterThan(2);
    expect(early.smoke).toBeGreaterThan(8);
    expect(late.fire).toBe(0);
    expect(late.smoke).toBeGreaterThan(2);
    expect(late.smoke).toBeLessThan(early.smoke);
  });
});

describe('the effects director', () => {
  const count = (d: FxDirector) => { const o = makeBuffers(900); return d.fill('smoke', o, cam) + d.fill('fire', o, cam); };

  it('flashes a shot once however many frames it is seen, and lands it once', () => {
    const d = new FxDirector(flat), p = shell(), state = battle({ projectiles: [p] });
    d.sync(state, 0);
    const first = count(d);
    expect(first).toBeGreaterThan(0);
    d.sync(state, 0); d.sync(state, 0);
    expect(count(d)).toBe(first);
    // Over three-quarters of the way: it lands, with an impact.
    p.timer = .1;
    d.sync(state, 0);
    const landed = count(d);
    expect(landed).toBeGreaterThan(first);
    d.sync(state, 0); p.timer = .02; d.sync(state, 0);
    expect(count(d)).toBe(landed);
  });

  it('still lands a round that left the list between two frames', () => {
    const d = new FxDirector(flat), p = shell({ shooter: 'infantry', targetType: 'infantry', hit: false, timer: .2, life: .2 }), state = battle({ projectiles: [p] });
    d.sync(state, 0);
    const fired = count(d);
    state.projectiles = [];
    d.sync(state, 0);
    expect(count(d)).toBeGreaterThan(fired);
    d.sync(state, 0);
    expect(count(d)).toBeGreaterThan(fired);
  });

  it('blasts a destroyed unit once, by what it was', () => {
    const e: Explosion = { pos: { x: 640, y: 640 }, radius: 24, timer: .8, maxTimer: .8, kind: 'tank' };
    const small: Explosion = { pos: { x: 700, y: 640 }, radius: 24, timer: .8, maxTimer: .8, kind: 'infantry' };
    const d = new FxDirector(flat), state = battle({ explosions: [e] });
    d.sync(state, 0);
    const big = count(d);
    d.sync(state, 0);
    expect(count(d)).toBe(big);
    state.explosions = [small];
    d.sync(state, 0);
    const added = count(d) - big;
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThan(big / 3);
  });

  it('keeps smoke after the shot is gone, and clears everything for a new battle', () => {
    const d = new FxDirector(flat), state = battle({ projectiles: [shell()] });
    d.sync(state, 0);
    state.projectiles = [];
    d.sync(state, .6);
    expect(count(d)).toBeGreaterThan(0);
    d.sync(battle(), 0);
    expect(count(d)).toBe(0);
  });

  it('lights a burning vehicle wreck and ignores a fallen soldier', () => {
    const tank: Wreckage = { pos: { x: 640, y: 640 }, type: 'tank', timer: 88, team: 'enemy' };
    const man: Wreckage = { pos: { x: 700, y: 640 }, type: 'infantry', timer: 88, team: 'enemy' };
    const d = new FxDirector(flat), state = battle({ wreckage: [man] });
    for (let i = 0; i < 40; i++) d.sync(state, .05);
    expect(count(d)).toBe(0);
    state.wreckage = [tank];
    for (let i = 0; i < 40; i++) d.sync(state, .05);
    expect(count(d)).toBeGreaterThan(10);
    // Paused: nothing more is made.
    const before = count(d);
    for (let i = 0; i < 40; i++) d.sync(state, 0);
    expect(count(d)).toBe(before);
  });

  it('smokes an enemy wreck only while its hulk is in sight, as the model is drawn', () => {
    const wreck: Wreckage = { pos: { x: 640, y: 640 }, type: 'tank', timer: 80, team: 'enemy' };
    const hulk = { alive: false, team: 'enemy', type: 'tank', pos: { x: 640, y: 640 }, spottedByEnemy: false } as unknown as GameState['units'][number];
    const d = new FxDirector(flat), state = battle({ wreckage: [wreck], units: [hulk] });
    for (let i = 0; i < 40; i++) d.sync(state, .05);
    expect(count(d)).toBe(0); // unspotted: no column over the fog
    hulk.spottedByEnemy = true;
    for (let i = 0; i < 40; i++) d.sync(state, .05);
    expect(count(d)).toBeGreaterThan(5);
    // A friendly wreck always smokes.
    const mine = new FxDirector(flat), own = battle({ wreckage: [{ ...wreck, team: 'player' }], units: [{ ...hulk, team: 'player' } as typeof hulk] });
    for (let i = 0; i < 40; i++) mine.sync(own, .05);
    expect(count(mine)).toBeGreaterThan(5);
  });

  it('draws a bolt for each round in flight: the tail behind the head, heavier for a shell, gone when it has arrived', () => {
    const d = new FxDirector(flat), out = makeTracerBuffers(8);
    const state = battle({ projectiles: [shell({ timer: .2 }), shell({ shooter: 'infantry', life: .2, timer: .1, team: 'enemy' }), shell({ timer: .02 })] });
    expect(d.tracers(state, out, cam)).toBe(2); // the third has arrived
    for (let i = 0; i < 2; i++) {
      expect(out.head[i * 3]).toBeGreaterThanOrEqual(out.tail[i * 3]);
      expect(out.color[i * 4 + 3]).toBeGreaterThan(0);
    }
    expect(out.width[0]).toBeGreaterThan(out.width[1]);
    // Friendly rounds are cool, enemy rounds warm.
    expect(out.color[2]).toBeGreaterThan(out.color[0]);
    expect(out.color[4]).toBeGreaterThan(out.color[6]);
    for (const a of [out.tail, out.head, out.width, out.color]) for (const v of a) expect(Number.isFinite(v)).toBe(true);
  });
});
