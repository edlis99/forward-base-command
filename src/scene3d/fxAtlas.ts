/**
 * The sprite sheet of the combat effects (smoke, fire, flash, spark, ring, scorch, debris), drawn once from
 * noise instead of loaded: a few billowy smoke variants, fire with a white-hot core, a star-shaped muzzle
 * flash and the rest. Pure data (no canvas, no three.js), so it is cheap to test; CombatFx turns it into a texture.
 */
export const CELL = 128, COLS = 4, ROWS = 3;
export const ATLAS_W = CELL * COLS, ATLAS_H = CELL * ROWS;

/** Cell numbers on the sheet, counted from its bottom left. */
export const TEX = { smoke: [0, 1, 2, 3], fire: [4, 5], star: 6, dot: 7, ring: 8, scorch: 9, chunk: 10, glow: 11 } as const;

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A lattice hash in 0..1. */
function hash(ix: number, iy: number, seed: number) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise in 0..1. */
function noise(x: number, y: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash(ix, iy, seed), hash(ix + 1, iy, seed), sx), mix(hash(ix, iy + 1, seed), hash(ix + 1, iy + 1, seed), sx), sy);
}
/** Fractal noise in 0..1. */
function fbm(x: number, y: number, seed: number, octaves: number) {
  let sum = 0, amp = .5, norm = 0;
  for (let o = 0; o < octaves; o++) { sum += noise(x, y, seed + o * 17) * amp; norm += amp; x = x * 2 + 11.3; y = y * 2 - 7.1; amp *= .5; }
  return sum / norm;
}

type Stop = [number, number, number, number];
/** A colour along a ramp of [position, r, g, b] stops. */
function ramp(t: number, stops: Stop[]): [number, number, number] {
  if (t <= stops[0][0]) return [stops[0][1], stops[0][2], stops[0][3]];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i], k = (t - a[0]) / (b[0] - a[0]);
      return [mix(a[1], b[1], k), mix(a[2], b[2], k), mix(a[3], b[3], k)];
    }
  }
  const l = stops[stops.length - 1];
  return [l[1], l[2], l[3]];
}

type Painter = (u: number, v: number, r: number) => [number, number, number, number];

/** Billowing smoke: a cauliflower-edged blob, denser and darker in the middle. */
const smokePuff = (seed: number): Painter => (u, v, r) => {
  const n1 = fbm(u * 1.5 + seed * 3.1, v * 1.5 - seed * 2.3, seed, 4), n2 = fbm(u * 4.4 + seed * 7, v * 4.4 + seed, seed + 9, 3);
  const d = r + (n1 - .5) * .78 + (n2 - .5) * .3;
  const core = 1 - smooth(.16, .9, d);
  const a = Math.pow(core, 1.3) * (1 - smooth(.8, 1, r));
  const lum = Math.max(.35, Math.min(1, .7 + (n2 - .5) * .5 + (1 - core) * .2));
  return [lum, lum, lum * .98, a];
};

const FIRE_RAMP: Stop[] = [[0, .55, .1, .03], [.22, .95, .32, .06], [.45, 1, .62, .18], [.7, 1, .88, .5], [1, 1, .98, .85]];
/** A fireball: ragged flame with a white-hot core, fading through yellow and orange to dull red. */
const fireball = (seed: number): Painter => (u, v, r) => {
  const n1 = fbm(u * 2.2 + seed * 5.3, v * 2.2 - seed * 1.7, seed + 31, 4), n2 = fbm(u * 5.5 - seed * 2, v * 5.5 + seed * 4, seed + 5, 3);
  const d = r + (n1 - .5) * .72 + (n2 - .5) * .26;
  const heat = Math.max(0, Math.min(1, 1 - d / .95));
  const [cr, cg, cb] = ramp(heat, FIRE_RAMP);
  return [cr, cg, cb, smooth(0, .3, heat) * (1 - smooth(.85, 1, r))];
};

/** A muzzle flash: a hot core, a glow and a few spikes. */
const star: Painter = (u, v, r) => {
  const th = Math.atan2(v, u);
  const spikes = Math.pow(Math.abs(Math.cos(th * 2 + .3)), 16) * Math.pow(Math.max(0, 1 - r), 2.4) * 1.1
    + Math.pow(Math.abs(Math.cos(th * 3 + 1.1)), 24) * Math.pow(Math.max(0, 1 - r), 3) * .6;
  const core = Math.exp(-r * r * 20), glow = Math.exp(-r * r * 6) * .35;
  const a = Math.min(1, core + spikes + glow);
  const w = Math.min(1, core * 1.3);
  return [1, mix(.78, 1, w), mix(.35, .92, w), a * (1 - smooth(.85, 1, r))];
};

/** A spark or ember: a small hot dot. */
const dot: Painter = (u, v, r) => [1, .92, .72, Math.exp(-r * r * 9) * (1 - smooth(.85, 1, r))];

/** The dust ring of a shock wave: a thin, broken ring. */
const ring: Painter = (u, v, r) => {
  const th = Math.atan2(v, u), broken = .3 + 1.1 * fbm(Math.cos(th) * 2.6 + 4, Math.sin(th) * 2.6 - 2, 7, 3);
  const a = Math.exp(-Math.pow((r - .74) / .19, 2)) * broken * (1 - smooth(.9, 1, r));
  return [.96, .9, .78, Math.min(1, a)];
};

/** A burnt patch: irregular, dark, with a few rays. */
const scorch: Painter = (u, v, r) => {
  const th = Math.atan2(v, u), rays = fbm(Math.cos(th) * 2.2 + 5, Math.sin(th) * 2.2 - 3, 3, 3);
  const n = fbm(u * 3 + 9, v * 3 - 4, 11, 3);
  const d = r * (1 + (rays - .5) * .95) + (n - .5) * .3;
  const a = (1 - smooth(.22, .92, d)) * (1 - smooth(.85, 1, r));
  const lum = .55 + n * .6;
  return [.2 * lum, .17 * lum, .13 * lum, a];
};

/** A fragment of earth or metal flung by a blast: a small hard-edged lump. */
const chunk: Painter = (u, v, r) => {
  const n = fbm(u * 2.6 + 2, v * 2.6 - 6, 21, 3), d = r + (n - .5) * .8;
  return [.34 * (.7 + n * .6), .29 * (.7 + n * .6), .22 * (.7 + n * .6), 1 - smooth(.42, .56, d)];
};

/** A wide soft glow, for the light of a fire on the ground and the smoke above it. */
const glow: Painter = (u, v, r) => [1, .78, .45, Math.pow(Math.max(0, 1 - r), 2) * (1 - smooth(.85, 1, r))];

const PAINTERS: Painter[] = [];
for (let i = 0; i < 4; i++) PAINTERS[TEX.smoke[i]] = smokePuff(i + 1);
for (let i = 0; i < 2; i++) PAINTERS[TEX.fire[i]] = fireball(i + 1);
PAINTERS[TEX.star] = star; PAINTERS[TEX.dot] = dot; PAINTERS[TEX.ring] = ring;
PAINTERS[TEX.scorch] = scorch; PAINTERS[TEX.chunk] = chunk; PAINTERS[TEX.glow] = glow;

/** The sheet as RGBA bytes, row 0 at the bottom (the way a data texture is laid out). Colours are straight (not premultiplied). */
export function buildAtlas(): Uint8Array {
  const data = new Uint8Array(ATLAS_W * ATLAS_H * 4);
  for (let cell = 0; cell < PAINTERS.length; cell++) {
    const paint = PAINTERS[cell], ox = (cell % COLS) * CELL, oy = Math.floor(cell / COLS) * CELL;
    for (let py = 0; py < CELL; py++) for (let px = 0; px < CELL; px++) {
      const u = (px + .5) / CELL * 2 - 1, v = (py + .5) / CELL * 2 - 1;
      const [r, g, b, a] = paint(u, v, Math.hypot(u, v));
      const i = ((oy + py) * ATLAS_W + ox + px) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      data[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
  }
  return data;
}
