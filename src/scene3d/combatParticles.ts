import { TEX } from './fxAtlas';

/**
 * Particles for the combat effects, and the recipes that spawn them: muzzle flashes, shell impacts, blasts and
 * the fire and smoke of wrecks. Pure TypeScript (positions in cells, y up), so the behaviour is testable;
 * CombatFx draws the particles as camera-facing sprites. Nothing here allocates per frame: every particle lives
 * in a pool allocated once.
 */

/** Which sprite batch draws a particle: normal blending (smoke, dust, earth) or additive (flash, fire, sparks). */
export type Layer = 'smoke' | 'fire';
export type Rgb = [number, number, number];
type Rnd = () => number;
export type GroundAt = (x: number, z: number) => number;

/** Everything a particle is born with; unset fields take the defaults below. Colours may exceed 1 (hot, for the additive layer). */
export interface Spawn {
  layer: Layer; tex: number;
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  /** Velocity lost per second (exponential). */
  drag?: number;
  /** Downward acceleration, cells/s²; negative rises (hot smoke). */
  gravity?: number;
  /** How far the wind carries it (0..1). */
  wind?: number;
  life: number;
  /** Seconds before it appears (it is invisible and still until then). */
  delay?: number;
  size0: number; size1: number;
  /** Growth curve: size follows 1 - (1 - age)^ease, so a high value swells fast and then settles. */
  ease?: number;
  rot?: number; spin?: number;
  c0?: Rgb; c1?: Rgb;
  /** Peak opacity, and the fractions of its life it fades in over and starts to fade out at. */
  a?: number; fadeIn?: number; fadeOut?: number;
  /** Lies flat on the ground (a ring or a burn mark) instead of facing the camera. */
  flat?: boolean;
  /** Keeps its centre this many sizes above the ground (a flat one: this many cells), so it is not cut off by the terrain. */
  lift?: number;
  /** What it does on reaching the ground: nothing, rest there, or bounce. */
  ground?: 'none' | 'stop' | 'bounce';
  /** Not enlarged when the camera is far away (burn marks). */
  fixed?: boolean;
}

export interface Particle extends Required<Omit<Spawn, 'delay'>> { age: number; gy: number }

/** Wind over the battlefield (cells/s), the same way the chimney smoke leans. */
const WIND_X = .14, WIND_Z = .05;
const WHITE: Rgb = [1, 1, 1];

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Buffers CombatFx uploads to the GPU, one set per batch; positions and colours of the particles in a layer. */
export interface ParticleBuffers {
  /** x, y, z of each centre. */
  pos: Float32Array;
  /** size, rotation, sprite number, flat (0 or 1). */
  data: Float32Array;
  /** r, g, b, a. */
  color: Float32Array;
}
export const makeBuffers = (capacity: number): ParticleBuffers => ({
  pos: new Float32Array(capacity * 3), data: new Float32Array(capacity * 4), color: new Float32Array(capacity * 4),
});

export class ParticlePool {
  private items: Particle[];
  private n = 0;
  constructor(readonly capacity: number, public ground: GroundAt) {
    this.items = Array.from({ length: capacity }, () => ({
      layer: 'smoke', tex: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, drag: 0, gravity: 0, wind: 0, life: 1, size0: 1, size1: 1, ease: 1.6,
      rot: 0, spin: 0, c0: WHITE, c1: WHITE, a: 1, fadeIn: .08, fadeOut: .5, flat: false, lift: .5, ground: 'none', fixed: false, age: 0, gy: 0,
    } as Particle));
  }
  /** Particles alive (including those still waiting for their delay). */
  get count() { return this.n; }
  clear() { this.n = 0; }

  spawn(s: Spawn): Particle {
    let p: Particle;
    if (this.n < this.capacity) p = this.items[this.n++];
    else {
      // Full: replace whatever has lived the largest share of its life (a long-lived burn mark is spared by that measure).
      let at = 0, worst = -1;
      for (let i = 0; i < this.n; i++) { const q = this.items[i], k = q.age / q.life; if (k > worst) { worst = k; at = i; } }
      p = this.items[at];
    }
    p.layer = s.layer; p.tex = s.tex; p.x = s.x; p.y = s.y; p.z = s.z;
    p.vx = s.vx ?? 0; p.vy = s.vy ?? 0; p.vz = s.vz ?? 0;
    p.drag = s.drag ?? 0; p.gravity = s.gravity ?? 0; p.wind = s.wind ?? 0;
    p.life = Math.max(.01, s.life); p.age = -(s.delay ?? 0);
    p.size0 = s.size0; p.size1 = s.size1; p.ease = s.ease ?? 1.6; p.rot = s.rot ?? 0; p.spin = s.spin ?? 0;
    p.c0 = s.c0 ?? WHITE; p.c1 = s.c1 ?? p.c0; p.a = s.a ?? 1; p.fadeIn = s.fadeIn ?? .08; p.fadeOut = s.fadeOut ?? .5;
    p.flat = s.flat ?? false; p.lift = s.lift ?? (p.flat ? .03 : .5); p.ground = s.ground ?? 'none'; p.fixed = s.fixed ?? false;
    p.gy = this.ground(s.x, s.z);
    return p;
  }

  /** Advances every particle by dt seconds of game time; a dt of 0 (paused) changes nothing. */
  update(dt: number) {
    if (!(dt > 0)) return;
    for (let i = 0; i < this.n;) {
      const p = this.items[i], waiting = p.age < 0;
      p.age += dt;
      if (p.age >= p.life) { const last = --this.n; this.items[i] = this.items[last]; this.items[last] = p; continue; }
      i++;
      if (p.age < 0) continue;
      // The frame in which a delayed particle appears moves it only for the part of the frame it was there.
      const step = waiting ? p.age : dt;
      const k = Math.exp(-p.drag * step);
      p.vx *= k; p.vy *= k; p.vz *= k;
      p.vy -= p.gravity * step;
      p.x += (p.vx + WIND_X * p.wind) * step; p.y += p.vy * step; p.z += (p.vz + WIND_Z * p.wind) * step;
      p.rot += p.spin * step;
      p.gy = this.ground(p.x, p.z);
      if (p.ground !== 'none' && p.y < p.gy) {
        p.y = p.gy;
        if (p.ground === 'bounce') { p.vy = Math.abs(p.vy) * .3; p.vx *= .55; p.vz *= .55; if (p.vy < .15) p.ground = 'stop'; } else { p.vy = 0; p.vx *= .5; p.vz *= .5; }
      }
    }
  }

  /**
   * Writes the particles of one layer into the buffers and returns how many. A camera far away sees them
   * enlarged (as the command markers are), so a battle stays readable when zoomed out.
   */
  fill(layer: Layer, out: ParticleBuffers, cam: { x: number; y: number; z: number }): number {
    let count = 0;
    for (let i = 0; i < this.n; i++) {
      const p = this.items[i];
      if (p.layer !== layer || p.age < 0) continue;
      const u = Math.min(1, p.age / p.life);
      let size = p.size0 + (p.size1 - p.size0) * (1 - Math.pow(1 - u, p.ease));
      if (!p.fixed) size *= Math.max(1, Math.min(3.5, Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) / 45));
      const y = Math.max(p.y, p.gy + (p.flat ? p.lift : p.lift * size));
      const alpha = p.a * (p.fadeIn > 0 ? smooth(0, p.fadeIn, u) : 1) * (1 - smooth(p.fadeOut, 1, u));
      const j = count * 3, d = count * 4;
      out.pos[j] = p.x; out.pos[j + 1] = y; out.pos[j + 2] = p.z;
      out.data[d] = size; out.data[d + 1] = p.rot; out.data[d + 2] = p.tex; out.data[d + 3] = p.flat ? 1 : 0;
      const t = u * u * (3 - 2 * u);
      out.color[d] = p.c0[0] + (p.c1[0] - p.c0[0]) * t; out.color[d + 1] = p.c0[1] + (p.c1[1] - p.c0[1]) * t; out.color[d + 2] = p.c0[2] + (p.c1[2] - p.c0[2]) * t;
      out.color[d + 3] = alpha;
      if (++count >= out.pos.length / 3) break;
    }
    return count;
  }
}

// ---------- recipes ----------
const TAU = Math.PI * 2;
const range = (r: Rnd, a: number, b: number) => a + (b - a) * r();
const pick = <T,>(list: readonly T[], r: Rnd) => list[Math.floor(r() * list.length) % list.length];

const SOOT0: Rgb = [.1, .09, .085], SOOT1: Rgb = [.4, .38, .35];
const GUNSMOKE0: Rgb = [.82, .79, .74], GUNSMOKE1: Rgb = [.66, .64, .6];
const DUST0: Rgb = [.74, .64, .48], DUST1: Rgb = [.66, .59, .48];
const HOT0: Rgb = [1.5, 1.15, .6], HOT1: Rgb = [.8, .24, .06];

export function bootDust(pool: ParticlePool, r: Rnd, x: number, z: number) {
  pool.spawn({
    layer: 'smoke', tex: pick(TEX.smoke, r), x, y: pool.ground(x,z) + .008, z,
    vx: range(r,-.022,.022), vz: range(r,-.022,.022), vy: .05, drag: .85, wind: .18,
    life: .54, size0: .018, size1: .092, lift: .055, a: .29,
    c0: DUST0, c1: DUST1, fadeIn: .043, fadeOut: .31, rot: r()*TAU, spin: range(r,-1,1),
  });
}

/** One alternating puff per length of track, with stronger lift on gravel. */
export function vehicleDust(pool: ParticlePool, r: Rnd, x: number, z: number, loose: boolean) {
  pool.spawn({
    layer: 'smoke', tex: pick(TEX.smoke, r), x, y: pool.ground(x,z) + .04, z,
    vx: range(r, -.07, .07), vz: range(r, -.07, .07), vy: .09, drag: .6, wind: .65,
    life: loose ? 1.65 : 1.1, size0: .09, size1: loose ? .5 : .31, lift: .24,
    a: loose ? .34 : .2, c0: DUST0, c1: DUST1, fadeIn: .09, fadeOut: .27,
    rot: r() * TAU, spin: range(r, -.42, .42),
  });
}

export interface Shot {
  /** The muzzle (cells) and the unit direction of fire on the ground plane. */
  x: number; y: number; z: number; dx: number; dz: number;
  /** A tank's gun, a rifle, anything between (an APC's gun). */
  heavy: boolean; light: boolean;
  /** 0 for a friendly flash, 1 for an enemy one: hotter and more orange. */
  warm: number;
}

/** The flash, flame and gun smoke of a shot. */
export function muzzleFlash(pool: ParticlePool, r: Rnd, m: Shot) {
  const { x, y, z, dx, dz } = m;
  const white: Rgb = m.warm > .5 ? [1.5, 1.05, .6] : [1.6, 1.35, .9];
  const rot = r() * TAU;
  if (m.light) {
    pool.spawn({ layer: 'fire', tex: TEX.star, x, y, z, life: .06, size0: .048, size1: .077, rot, c0: white, c1: HOT1, a: 1, fadeIn: 0, fadeOut: .3 });
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + dx * .009, y, z: z + dz * .009, vx: dx * .14, vz: dz * .14, vy: .052, drag: 2.8, wind: .16, life: range(r, .44, .75),
      size0: .023, size1: .115, c0: GUNSMOKE0, c1: GUNSMOKE1, a: .37, rot });
    return;
  }
  if (!m.heavy) {
    pool.spawn({ layer: 'fire', tex: TEX.star, x, y, z, life: .08, size0: .26, size1: .34, rot, c0: white, c1: HOT1, a: 1, fadeIn: 0, fadeOut: .3 });
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + dx * .08, y, z: z + dz * .08, vx: dx * .8, vz: dz * .8, vy: .08, drag: 1.6, wind: .5, life: range(r, .8, 1.1),
      size0: .08, size1: .38, c0: GUNSMOKE0, c1: GUNSMOKE1, a: .3, rot });
    return;
  }
  // A tank gun: a long flash, a lick of flame, gun smoke thrown forward, and the ground kicked up in front.
  pool.spawn({ layer: 'fire', tex: TEX.star, x: x + dx * .1, y, z: z + dz * .1, life: .11, size0: .62, size1: .9, rot, c0: white, c1: HOT1, a: 1, fadeIn: 0, fadeOut: .3 });
  pool.spawn({ layer: 'fire', tex: pick(TEX.fire, r), x: x + dx * .18, y, z: z + dz * .18, vx: dx * 1.6, vz: dz * 1.6, drag: 5, life: .24, size0: .2, size1: .56, rot: r() * TAU,
    c0: HOT0, c1: HOT1, a: .95, fadeIn: .05, fadeOut: .35, ease: 1.8 });
  pool.spawn({ layer: 'fire', tex: TEX.glow, x: x + dx * .1, y, z: z + dz * .1, life: .16, size0: 1.1, size1: 1.3, c0: [1.2, .8, .4], c1: [.8, .35, .1], a: .4, fadeIn: 0, fadeOut: .2 });
  for (let i = 0; i < 4; i++) {
    const s = range(r, .8, 2.4), side = (r() - .5) * .6;
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + dx * range(r, .12, .4), y: y + range(r, -.03, .04), z: z + dz * range(r, .12, .4),
      vx: dx * s - dz * side, vz: dz * s + dx * side, vy: range(r, .05, .3), drag: 2.2, gravity: -.1, wind: .6, life: range(r, 1.3, 2),
      size0: .18, size1: range(r, .75, 1.05), c0: GUNSMOKE0, c1: GUNSMOKE1, a: .55, fadeIn: .1, fadeOut: .4, rot: r() * TAU, spin: (r() - .5) * .5 });
  }
  const gx = x + dx * .55, gz = z + dz * .55, g = pool.ground(gx, gz);
  for (let i = 0; i < 3; i++) {
    const a = r() * TAU, s = range(r, .5, 1.1);
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: gx + Math.cos(a) * .08, y: g + .04, z: gz + Math.sin(a) * .08, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: .08, drag: 2.4,
      wind: .5, life: range(r, .9, 1.4), size0: .14, size1: range(r, .45, .7), c0: DUST0, c1: DUST1, a: .34, fadeIn: .12, rot: r() * TAU });
  }
}

export interface Impact {
  /** Where it lands (cells), at the height of the thing it hits. */
  x: number; y: number; z: number;
  hit: boolean; crit: boolean;
  /** The shooter: how heavy the round is. */
  heavy: boolean; light: boolean;
  /** Hit a vehicle (sparks and a flash) rather than a soldier (dust) or the ground. */
  armour: boolean;
}

/** What a round does where it lands: sparks on armour, a puff of earth, dust. */
export function wallChips(pool:ParticlePool, r:Rnd, face:{x:number; z:number; nx:number; nz:number}, y:number) {
  const {x,z,nx,nz}=face;
  pool.spawn({layer:'smoke',tex:pick(TEX.smoke,r),x:x+nx*.003,y,z:z+nz*.003,vx:nx*.077,vz:nz*.077,
    vy:.035,drag:2.1,wind:.18,life:.42,size0:.018,size1:.097,c0:DUST0,c1:DUST1,a:.66,
    rot:r()*TAU,fadeIn:.045});
  for (let i=0;i<5;i++) {
    const normal=.038+.12*r(), lateral=(r()-.5)*.24;
    pool.spawn({layer:'smoke',tex:TEX.chunk,x,y,z,vx:nx*normal-nz*lateral,vz:nz*normal+nx*lateral,
      vy:r()*.15,gravity:1.04,drag:.4,life:.58,size0:.004+r()*.004,size1:.003,
      c0:DUST0,c1:DUST1,rot:r()*TAU,a:1,fadeIn:0,fadeOut:.69,ground:'stop'});
  }
}

export function impact(pool: ParticlePool, r: Rnd, m: Impact) {
  const g = pool.ground(m.x, m.z), k = m.heavy ? 1 : m.light ? .45 : .7;
  if (m.hit && m.armour) {
    pool.spawn({ layer: 'fire', tex: TEX.star, x: m.x, y: m.y, z: m.z, life: .09, size0: .3 * k + (m.crit ? .15 : 0), size1: .42 * k + (m.crit ? .2 : 0), rot: r() * TAU, c0: [1.6, 1.3, .8], c1: HOT1, a: 1, fadeIn: 0, fadeOut: .3 });
    const sparks = Math.round((m.heavy ? 8 : 4) + (m.crit ? 6 : 0));
    for (let i = 0; i < sparks; i++) {
      const a = r() * TAU, s = range(r, .8, 2.6) * (m.heavy ? 1 : .7);
      pool.spawn({ layer: 'fire', tex: TEX.dot, x: m.x, y: m.y, z: m.z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: range(r, .3, 1.6), gravity: 5, drag: .5, life: range(r, .3, .65),
        size0: .06 * k + .02, size1: .02, c0: [1.6, 1.15, .55], c1: [1, .3, .08], a: 1, fadeIn: 0, fadeOut: .5, ground: 'stop' });
    }
    if (m.crit || m.heavy) pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: m.x, y: m.y, z: m.z, vy: .35, drag: .9, gravity: -.2, wind: .6, life: range(r, 1, 1.5),
      size0: .12 * k, size1: .5 * k, c0: SOOT0, c1: SOOT1, a: .5, fadeIn: .1, rot: r() * TAU });
    return;
  }
  // Earth, or a soldier hit: a puff of dust with a few lumps.
  pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: m.x, y: m.hit ? m.y : g + .03, z: m.z, vy: .12 * k + .05, drag: 1.4, wind: .5, life: range(r, .7, 1.1) + k * .3,
    size0: .08 * k + .03, size1: .36 * k + .08, c0: DUST0, c1: DUST1, a: m.hit ? .4 : .5, fadeIn: .08, rot: r() * TAU, ground: 'stop' });
  const lumps = m.hit ? 0 : m.heavy ? 5 : m.light ? 1 : 3;
  for (let i = 0; i < lumps; i++) {
    const a = r() * TAU, s = range(r, .4, 1.5) * k;
    pool.spawn({ layer: 'smoke', tex: TEX.chunk, x: m.x, y: m.hit ? m.y : g + .03, z: m.z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: range(r, .8, 2) * (.5 + k * .5), gravity: 7, drag: .2, life: range(r, .4, .8),
      size0: .035 + k * .02, size1: .03 + k * .015, a: 1, fadeIn: 0, fadeOut: .7, ground: 'stop', rot: r() * TAU });
  }
  if (m.heavy && !m.hit) pool.spawn({ layer: 'fire', tex: TEX.star, x: m.x, y: g + .12, z: m.z, life: .08, size0: .25, size1: .35, rot: r() * TAU, c0: [1.4, 1.1, .7], c1: HOT1, a: .8, fadeIn: 0, fadeOut: .3 });
}

export type BlastKind = 'tank' | 'apc' | 'helicopter' | 'infantry';
export interface Blast { x: number; z: number; kind: BlastKind }

/** A unit destroyed: for a vehicle a fireball with a rising column of black smoke, a dust ring, debris, sparks and a burn mark; for a soldier a puff of dirt. */
export function blast(pool: ParticlePool, r: Rnd, b: Blast) {
  const { x, z } = b, g = pool.ground(x, z);
  if (b.kind === 'infantry') {
    for (let i = 0; i < 3; i++) {
      const a = r() * TAU, s = range(r, .1, .35);
      pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + Math.cos(a) * .03, y: g + .06, z: z + Math.sin(a) * .03, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: .15, drag: 1.2, wind: .5,
        life: range(r, .7, 1.1), size0: .08, size1: range(r, .26, .38), c0: DUST0, c1: DUST1, a: .38, fadeIn: .1, rot: r() * TAU, ground: 'stop' });
    }
    for (let i = 0; i < 4; i++) {
      const a = r() * TAU, s = range(r, .3, 1);
      pool.spawn({ layer: 'smoke', tex: TEX.chunk, x, y: g + .06, z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: range(r, 1, 2.2), gravity: 7, drag: .2, life: range(r, .4, .75),
        size0: .04, size1: .035, fadeOut: .7, ground: 'stop', rot: r() * TAU });
    }
    return;
  }
  const heli = b.kind === 'helicopter', cy = g + (heli ? 1 : .22), big = heli ? 1.5 : b.kind === 'apc' ? 1.15 : 1.3;
  // The flash, and a glow that lights the ground round it.
  pool.spawn({ layer: 'fire', tex: TEX.star, x, y: cy + .05, z, life: .16, size0: 1 * big, size1: 1.5 * big, rot: r() * TAU, c0: [1.9, 1.6, 1], c1: [1.2, .6, .2], a: 1, fadeIn: 0, fadeOut: .25 });
  pool.spawn({ layer: 'fire', tex: TEX.glow, x, y: cy, z, life: .5, size0: 2.2 * big, size1: 1.5 * big, c0: [1.3, .75, .32], c1: [.5, .15, .04], a: .6, fadeIn: .02, fadeOut: .3, ease: 1.2 });
  // The fireball: several billows swelling out of each other.
  for (let i = 0; i < 5; i++) {
    const a = r() * TAU, off = range(r, 0, .14) * big;
    pool.spawn({ layer: 'fire', tex: pick(TEX.fire, r), x: x + Math.cos(a) * off, y: cy + range(r, -.04, .16) * big, z: z + Math.sin(a) * off, vx: Math.cos(a) * .35, vz: Math.sin(a) * .35, vy: range(r, .3, .8), drag: 1.8, gravity: -.5,
      delay: i * .035, life: range(r, .5, .8), size0: .36 * big, size1: range(r, 1, 1.35) * big, c0: HOT0, c1: HOT1, a: .95, fadeIn: .05, fadeOut: .45, ease: 1.9, rot: r() * TAU, spin: (r() - .5) * 1.2 });
  }
  // The column of black smoke, rising from the fire and leaning with the wind.
  for (let i = 0; i < 10; i++) {
    const a = r() * TAU, off = range(r, 0, .14) * big;
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + Math.cos(a) * off, y: cy + i * .03, z: z + Math.sin(a) * off, vx: (r() - .5) * .3, vz: (r() - .5) * .3, vy: range(r, 1.3, 2.1), drag: .75, gravity: -.2, wind: .7,
      delay: .06 + i * .055, life: range(r, 2.2, 3.4), size0: .4 * big, size1: range(r, 1.2, 1.7) * big, c0: SOOT0, c1: SOOT1, a: .82, fadeIn: .12, fadeOut: .5, rot: r() * TAU, spin: (r() - .5) * .5 });
  }
  // The shock wave: a ring of dust running out over the ground, and dust puffs ahead of it.
  pool.spawn({ layer: 'smoke', tex: TEX.ring, x, y: g + .03, z, flat: true, life: .65, size0: .4, size1: 2.6 * big, ease: 2.4, rot: r() * TAU, c0: [1, .95, .85], c1: [.85, .8, .72], a: .5, fadeIn: 0, fadeOut: .3, fixed: true });
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU + r() * .6, s = range(r, 1.5, 2.6);
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: x + Math.cos(a) * .1, y: g + .05, z: z + Math.sin(a) * .1, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: .1, drag: 3, wind: .5,
      delay: .03, life: range(r, 1, 1.5), size0: .22, size1: range(r, .7, 1.1), c0: DUST0, c1: DUST1, a: .5, fadeIn: .1, rot: r() * TAU, ground: 'stop' });
  }
  // Debris thrown up and falling back, and sparks.
  for (let i = 0; i < 12; i++) {
    const a = r() * TAU, s = range(r, .8, 2.3);
    pool.spawn({ layer: 'smoke', tex: TEX.chunk, x, y: cy, z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: range(r, 2.2, 3.8), gravity: 6.5, drag: .2, life: range(r, 1, 1.6),
      size0: range(r, .07, .12), size1: range(r, .06, .1), fadeOut: .8, ground: 'bounce', rot: r() * TAU, spin: (r() - .5) * 8 });
  }
  for (let i = 0; i < 16; i++) {
    const a = r() * TAU, s = range(r, 1, 3.2);
    pool.spawn({ layer: 'fire', tex: TEX.dot, x, y: cy, z, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: range(r, .8, 2.8), gravity: 4.5, drag: .5, life: range(r, .5, 1.1),
      size0: .1, size1: .03, c0: [1.6, 1.15, .55], c1: [1, .3, .08], a: 1, fadeIn: 0, fadeOut: .5, ground: 'stop' });
  }
  // The burn mark stays under the wreck.
  pool.spawn({ layer: 'smoke', tex: TEX.scorch, x, y: g + .03, z, flat: true, delay: .12, life: 90, size0: 1.1, size1: 1.15, ease: 1, rot: r() * TAU, a: .5, fadeIn: .004, fadeOut: .75, fixed: true });
}

/** A burning wreck's emitter state: how much smoke and flame it owes the next frames. */
export interface WreckFire { smoke: number; fire: number }
/** Seconds the flames of a wreck last, and the smoke thins over (the wreck itself stays 90 s). */
export const WRECK_FLAMES = 25, WRECK_SMOKE = 90;

/** Smoke and flames of a wrecked vehicle, a little more each frame it is burning. `age` is the seconds since it was destroyed. */
export function burnWreck(pool: ParticlePool, r: Rnd, em: WreckFire, w: { x: number; z: number; age: number; heli: boolean }, dt: number) {
  const g = pool.ground(w.x, w.z), strength = Math.max(.15, 1 - w.age / WRECK_SMOKE), flames = Math.max(0, 1 - w.age / WRECK_FLAMES);
  const top = w.heli ? .15 : .24;
  em.smoke += dt * (1.2 + 3.6 * strength);
  for (; em.smoke >= 1; em.smoke -= 1) {
    pool.spawn({ layer: 'smoke', tex: pick(TEX.smoke, r), x: w.x + (r() - .5) * .1, y: g + top, z: w.z + (r() - .5) * .1, vx: (r() - .5) * .08, vz: (r() - .5) * .08, vy: range(r, .55, .85), drag: .4, gravity: -.15, wind: .85,
      life: range(r, 4, 6), size0: .22, size1: range(r, .9, 1.3) * (.6 + .4 * strength), c0: SOOT0, c1: SOOT1, a: .25 + .5 * strength, fadeIn: .15, fadeOut: .5, rot: r() * TAU, spin: (r() - .5) * .4 });
  }
  if (flames > 0) {
    em.fire += dt * (4 + 9 * flames);
    for (; em.fire >= 1; em.fire -= 1) {
      pool.spawn({ layer: 'fire', tex: pick(TEX.fire, r), x: w.x + (r() - .5) * .22, y: g + top * .6 + r() * .08, z: w.z + (r() - .5) * .22, vy: range(r, .5, 1), drag: 1.5, gravity: -.3, life: range(r, .35, .6),
        size0: .12 + .16 * flames, size1: .03, c0: HOT0, c1: HOT1, a: .85 * Math.min(1, flames * 2.5), fadeIn: .1, fadeOut: .4, rot: r() * TAU });
    }
    if (r() < dt * 5) pool.spawn({ layer: 'fire', tex: TEX.glow, x: w.x, y: g + top, z: w.z, life: .35, size0: .8, size1: .6, c0: [1.2, .7, .3], c1: [.6, .2, .05], a: .3 * flames, fadeIn: .2, fadeOut: .5 });
  }
}
