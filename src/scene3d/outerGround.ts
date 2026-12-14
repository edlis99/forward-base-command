import * as THREE from 'three';
import type { TerrainCell } from '../game/types';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { fbm, groundHeightAt } from './terrainHeight';
import { GROUND_TINT, groundTone } from './groundGeometry';

/**
 * The countryside beyond the board. The ground carries on past the board's edge: at the edge it is the board's
 * own ground (the same heights, the same soil), and further out it settles into gently rolling pasture under a
 * patchwork of fields (farmland.ts), drawn with the same material as the board so nothing changes at the join.
 */
const W = MAP_COLS, H = MAP_ROWS;

/**
 * The ground beyond the board is laid in bands round it, each on a lattice of its own: fine where it meets the
 * board (the board's own vertices are half a cell apart), coarser the further out it lies. `to` is the band's
 * outer edge as a distance from the board (cells), `step` its lattice spacing. Each `to` is a multiple of its
 * own step and of the next band's, so the lattices line up, and a step is twice the one inside it.
 */
export const OUTER_BANDS: ReadonlyArray<{ to: number; step: number }> = [
  { to: 6, step: .5 }, { to: 14, step: 1 }, { to: 32, step: 2 }, { to: 64, step: 4 }, { to: 640, step: 8 },
];

export interface OuterLayout {
  /** Vertex positions on the ground plane (cells). */
  x: number[];
  z: number[];
  /** Triangles of three vertex indices, counter-clockwise seen from above. */
  indices: number[];
}

/**
 * The mesh's layout, without heights: a frame of lattice quads round a `w` x `h` board, band by band. Where a
 * band meets the finer one inside it, its inner row of quads takes the finer lattice's midpoints as vertices
 * (three triangles instead of two), so the bands share every vertex along their join and nothing cracks.
 * Needs `w` and `h` to be multiples of the widest step.
 */
export function outerLayout(w = W, h = H, bands: ReadonlyArray<{ to: number; step: number }> = OUTER_BANDS): OuterLayout {
  const x: number[] = [], z: number[] = [], indices: number[] = [];
  // Vertices sit on half-cell positions, so one is found by its position in half cells.
  const known = new Map<number, number>();
  const at = (px: number, pz: number) => {
    const key = (Math.round(px * 2) + 8192) * 16384 + (Math.round(pz * 2) + 8192);
    let i = known.get(key);
    if (i === undefined) { i = x.length; x.push(px); z.push(pz); known.set(key, i); }
    return i;
  };
  // A triangle, wound so the surface faces up.
  const tri = (a: number, b: number, c: number) => {
    const cross = (x[b] - x[a]) * (z[c] - z[a]) - (z[b] - z[a]) * (x[c] - x[a]);
    if (cross < 0) indices.push(a, b, c); else if (cross > 0) indices.push(a, c, b);
  };
  type Inner = { side: 'x0' | 'x1' | 'z0' | 'z1'; lo: number; hi: number };
  /** A rectangle of lattice quads. `inner` is the side that meets the finer band, from `lo` to `hi` along it. */
  const strip = (x0: number, z0: number, x1: number, z1: number, step: number, inner?: Inner) => {
    const nx = Math.round((x1 - x0) / step), nz = Math.round((z1 - z0) / step);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const xa = x0 + i * step, xb = xa + step, za = z0 + j * step, zb = za + step;
      const a = at(xa, za), b = at(xb, za), c = at(xa, zb), d = at(xb, zb);
      // The quad's inner edge P-Q, the edge across from it P2-Q2, and the midpoint of P-Q, when it has a finer band beside it.
      let seam: [number, number, number, number, number] | null = null;
      if (inner) {
        const along = inner.side[0] === 'z' ? [xa, xb] : [za, zb];
        if (along[0] >= inner.lo && along[1] <= inner.hi) {
          if (inner.side === 'z1' && j === nz - 1) seam = [c, d, a, b, at((xa + xb) / 2, zb)];
          else if (inner.side === 'z0' && j === 0) seam = [a, b, c, d, at((xa + xb) / 2, za)];
          else if (inner.side === 'x1' && i === nx - 1) seam = [b, d, a, c, at(xb, (za + zb) / 2)];
          else if (inner.side === 'x0' && i === 0) seam = [a, c, b, d, at(xa, (za + zb) / 2)];
        }
      }
      if (seam) {
        const [p, q, p2, q2, m] = seam;
        tri(m, p, p2); tri(m, p2, q2); tri(m, q2, q);
      } else if ((i + j) % 2 === 0) { tri(a, c, b); tri(b, c, d); } else { tri(a, c, d); tri(a, d, b); }
    }
  };
  let from = 0;
  bands.forEach(({ to, step }, k) => {
    // The north and south strips run the frame's whole width, the west and east ones fill the height between them.
    strip(-to, -to, w + to, -from, step, k ? { side: 'z1', lo: -from, hi: w + from } : undefined);
    strip(-to, h + from, w + to, h + to, step, k ? { side: 'z0', lo: -from, hi: w + from } : undefined);
    strip(-to, -from, -from, h + from, step, k ? { side: 'x1', lo: -from, hi: h + from } : undefined);
    strip(w + from, -from, w + to, h + from, step, k ? { side: 'x0', lo: -from, hi: h + from } : undefined);
    from = to;
  });
  return { x, z, indices };
}

/** How far (cells) a point lies outside the board: 0 on it or in it. */
export function outerDistance(gx: number, gz: number) {
  return Math.hypot(Math.max(-gx, 0, gx - W), Math.max(-gz, 0, gz - H));
}

/** The distance over which the board's own relief fades out into the plain (cells). */
export const OUTER_FALLOFF = 120;
const PLAIN_LEVEL = .9;

/** The plain the board's relief settles into: low, long swells about the board's average height. */
export function plainHeight(gx: number, gz: number) {
  return PLAIN_LEVEL + (fbm(gx * .009 + 41.3, gz * .009 + 7.9) - .5) * 3 + (fbm(gx * .035 + 3.7, gz * .035 + 19.1) - .5) * .8;
}

/**
 * The ground's height beyond the board: at the board's edge exactly its own (the board's height function carries
 * on outside, from the edge cells), easing into the plain over OUTER_FALLOFF cells. The bed of a water the edge
 * cuts (`waters`, from `edgeWaters`) is filled in beyond it (see `filledBed`).
 */
export function outerHeight(terrain: TerrainCell[][], gx: number, gz: number, waters: ReadonlyArray<EdgeWater> = []) {
  const d = outerDistance(gx, gz), plain = plainHeight(gx, gz);
  if (d >= OUTER_FALLOFF) return plain;
  const t = 1 - d / OUTER_FALLOFF, k = t * t * (3 - 2 * t);
  let ground = groundHeightAt(terrain, gx, gz);
  for (const w of waters) ground = filledBed(terrain, w, gx, gz, ground);
  return ground * k + plain * (1 - k);
}

/** The margin (cells) beside a water's own width, over which the bed it dug is filled in bank to bank. */
const FILL_MARGIN = 2.5;

/**
 * The board's height function carries the ground on from the edge cells, and with it the bed of a lake or a river
 * that meets the edge: a long trench running on straight out, which no water fills (what is painted over it is
 * farmland.ts's). So the bed is filled in beyond the edge, across what the water dug, from bank to bank at the
 * banks' own heights: a lake's by the end of its rounded end, a stream's from 3 to 14 cells out. At the edge itself,
 * and further than FILL_MARGIN from the water's width, the ground is as it was.
 */
function filledBed(terrain: TerrainCell[][], w: EdgeWater, gx: number, gz: number, ground: number): number {
  const rx = gx - w.x, rz = gz - w.z, along = rx * w.dx + rz * w.dz;
  if (along <= 0) return ground;
  const s = -rx * w.dz + rz * w.dx, reach = w.half + FILL_MARGIN;
  const fill = (w.lake ? smooth(along, 0, w.length) : smooth(along, 3, 14)) * (1 - smooth(Math.abs(s), w.half + .5, reach));
  if (fill <= 0) return ground;
  // The banks' heights at this distance from the edge, one each side, and the straight slope between them.
  const at = (m: number) => groundHeightAt(terrain, gx - w.dz * m, gz + w.dx * m);
  const left = at(-reach - s), right = at(reach - s);
  return ground + (left + (right - left) * (s + reach) / (2 * reach) - ground) * fill;
}

// ---------- Soil and colour ----------
/** What the ground is: weights of the surface textures (grass, field, forest floor) and its tint. */
interface Soil { a: [number, number, number]; tint: THREE.Color }
const PASTURE: Soil = { a: [1, 0, 0], tint: new THREE.Color(GROUND_TINT.open) };
const FIELD: Soil = { a: [0, 1, 0], tint: new THREE.Color(GROUND_TINT.tall_grass) };
const FOREST: Soil = { a: [0, 0, 1], tint: new THREE.Color(GROUND_TINT.forest) };

const smooth = (x: number, from: number, to: number) => { const t = Math.max(0, Math.min(1, (x - from) / (to - from))); return t * t * (3 - 2 * t); };

/** What a cell of the board's edge is, taken outwards: grass unless it is woods or meadow. */
const soilOf = (c: TerrainCell): Soil => c.type === 'forest' ? FOREST : c.type === 'tall_grass' || c.yard === 'garden' || c.yard === 'orchard' ? FIELD : PASTURE;

export interface OuterLand { rgb: [number, number, number]; a: [number, number, number] }

/**
 * Ground colour and surface weights at a point beyond the board: the soil of the board's edge cells taken
 * outwards (the four cells round the point, blended as the board's own ground blends them), turning to pasture
 * over the first six cells (further out an isolated wood or meadow cell would show as a long stripe); the farmland over it is drawn per pixel (farmland.ts).
 */
export function outerLand(terrain: TerrainCell[][], gx: number, gz: number, o: OuterLand) {
  const m = smooth(outerDistance(gx, gz), .5, 6);
  o.a[0] = o.a[1] = o.a[2] = 0; o.rgb[0] = o.rgb[1] = o.rgb[2] = 0;
  // Past six cells it is pasture alone: the board's edge cells are not even looked at.
  if (m < 1) {
    const cell = (cx: number, cz: number) => terrain[Math.max(0, Math.min(H - 1, cz))][Math.max(0, Math.min(W - 1, cx))];
    const u = gx - .5, v = gz - .5, ix = Math.floor(u), iz = Math.floor(v), fx = u - ix, fz = v - iz;
    mixSoil(o, soilOf(cell(ix, iz)), (1 - fx) * (1 - fz) * (1 - m));
    mixSoil(o, soilOf(cell(ix + 1, iz)), fx * (1 - fz) * (1 - m));
    mixSoil(o, soilOf(cell(ix, iz + 1)), (1 - fx) * fz * (1 - m));
    mixSoil(o, soilOf(cell(ix + 1, iz + 1)), fx * fz * (1 - m));
  }
  mixSoil(o, PASTURE, m);
  // The same patchiness as the board's ground.
  const tone = groundTone(gx, gz);
  o.rgb[0] = Math.min(1, o.rgb[0] * tone.light * tone.red);
  o.rgb[1] = Math.min(1, o.rgb[1] * tone.light);
  o.rgb[2] = Math.min(1, o.rgb[2] * tone.light * tone.blue);
}

/** Adds a soil to a blend, `w` parts of it (none for a weight of nothing). */
function mixSoil(o: OuterLand, s: Soil, w: number) {
  if (w <= 0) return;
  o.a[0] += s.a[0] * w; o.a[1] += s.a[1] * w; o.a[2] += s.a[2] * w;
  o.rgb[0] += s.tint.r * w; o.rgb[1] += s.tint.g * w; o.rgb[2] += s.tint.b * w;
}

/** How far (cells) the board's woods carry on beyond its edge before the countryside's own woods take over. */
export const WOOD_REACH = 48;
/** How far (cells) along the edge a point out there looks, for the share of woods it takes from the edge. */
const WOOD_BLUR = 8;

/**
 * How much of a wood the board's edge hands on to the ground beyond it, at a point out there: 0 to 1. It is the share
 * of the board's edge cells near the point (a few cells either way along the edge, the nearer the more) that are
 * woods, fading out over WOOD_REACH cells; the farmland shader (farmland.ts) lets stands of trees stand where it is
 * high, so a wood that reaches the board's edge goes on past it, thinning out, instead of stopping in a straight line
 * there. Looking along the edge (not at one cell) keeps the join between woods and clearings from being ruled
 * straight out across the countryside.
 */
export function outerWood(terrain: TerrainCell[][], gx: number, gz: number): number {
  const fade = 1 - smooth(outerDistance(gx, gz), 4, WOOD_REACH);
  if (fade <= 0) return 0;
  const cell = (cx: number, cz: number) => terrain[Math.max(0, Math.min(H - 1, cz))][Math.max(0, Math.min(W - 1, cx))].type === 'forest' ? 1 : 0;
  const outX = gx < 0 || gx >= W, outZ = gz < 0 || gz >= H;
  const cx = Math.max(0, Math.min(W - 1, Math.floor(gx))), cz = Math.max(0, Math.min(H - 1, Math.floor(gz)));
  // Along the edge the point faces: in x for the north and south edges, in z for the west and east ones; at a corner, the corner cell alone.
  const rx = outZ && !outX ? WOOD_BLUR : 0, rz = outX && !outZ ? WOOD_BLUR : 0;
  let sum = 0, weight = 0;
  for (let dz = -rz; dz <= rz; dz += 2) {
    const wz = 1 - Math.abs(dz) / (WOOD_BLUR + 2);
    for (let dx = -rx; dx <= rx; dx += 2) {
      const w = wz * (1 - Math.abs(dx) / (WOOD_BLUR + 2));
      sum += w * cell(cx + dx, cz + dz);
      weight += w;
    }
  }
  return sum / weight * fade;
}

/** A stream or a lake that meets the board's edge, for the farmland shader to carry on past it (painted: farmland.ts). */
export interface EdgeWater {
  /** Where the water leaves the board (cells) and the unit direction it goes on in, away from the board. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** Half its width at the edge (cells). */
  half: number;
  /** A lake ends in a rounded end `length` cells out; a stream runs on, `length` cells, to the end of the countryside. */
  lake: boolean;
  length: number;
}

/** Water this many cells wide where it meets the edge is a lake the edge cuts through, not a stream. */
const LAKE_WIDTH = 6;
/** A lake's rounded end reaches this many half widths past the edge. */
const LAKE_REACH = 1.3;
/** Most waters carried on. */
export const EDGE_WATER_MAX = 8;

/**
 * The streams and lakes that meet the board's edge, widest first, each as where it leaves the board and which way it
 * goes on (straight out, from the middle of the run of water cells on the edge). A river that crosses the board's
 * edge goes on past it, and a lake the edge cuts ends beyond it in a rounded end, so neither stops in a straight cut.
 * Water at a corner is left alone: it could go on either way.
 */
export function edgeWaters(terrain: TerrainCell[][]): EdgeWater[] {
  const wet = (cx: number, cz: number) => { const c = terrain[cz]?.[cx]; return !!c && (c.type === 'water' || !!c.bridge); };
  const edges: Array<{ n: number; cell: (i: number) => [number, number]; at: (i: number) => [number, number]; out: [number, number] }> = [
    { n: W, cell: i => [i, 0], at: i => [i, 0], out: [0, -1] },
    { n: W, cell: i => [i, H - 1], at: i => [i, H], out: [0, 1] },
    { n: H, cell: i => [0, i], at: i => [0, i], out: [-1, 0] },
    { n: H, cell: i => [W - 1, i], at: i => [W, i], out: [1, 0] },
  ];
  const found: EdgeWater[] = [];
  for (const e of edges) {
    let start = -1;
    for (let i = 0; i <= e.n; i++) {
      const water = i < e.n && wet(...e.cell(i));
      if (water && start < 0) start = i;
      if (water || start < 0) continue;
      const width = i - start;
      if (start > 0 && i < e.n) {
        const [x, z] = e.at(start + width / 2), lake = width >= LAKE_WIDTH;
        found.push({ x, z, dx: e.out[0], dz: e.out[1], half: width / 2, lake, length: lake ? width / 2 * LAKE_REACH : OUTER_BANDS[OUTER_BANDS.length - 1].to });
      }
      start = -1;
    }
  }
  return found.sort((a, b) => b.half - a.half).slice(0, EDGE_WATER_MAX);
}

/**
 * The height of a mesh's own surface at a point of the ground plane, or NaN where it has none. Its triangles are
 * flat, which the height function they sample is not quite (a few decimetres in the coarse bands far out), so
 * what is laid on the ground (roads) takes its height from the triangles, not from the function, and lies on them.
 */
export function surfaceSampler(geometry: THREE.BufferGeometry): (gx: number, gz: number) => number {
  const pos = geometry.getAttribute('position').array, index = geometry.getIndex()!.array;
  const BUCKET = 8;
  const bucketOf = (bx: number, bz: number) => (bx + 4096) * 8192 + (bz + 4096);
  const buckets = new Map<number, number[]>();
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const x0 = Math.floor(Math.min(pos[a], pos[b], pos[c]) / BUCKET), x1 = Math.floor(Math.max(pos[a], pos[b], pos[c]) / BUCKET);
    const z0 = Math.floor(Math.min(pos[a + 2], pos[b + 2], pos[c + 2]) / BUCKET), z1 = Math.floor(Math.max(pos[a + 2], pos[b + 2], pos[c + 2]) / BUCKET);
    for (let bz = z0; bz <= z1; bz++) for (let bx = x0; bx <= x1; bx++) {
      const k = bucketOf(bx, bz), list = buckets.get(k);
      if (list) list.push(t); else buckets.set(k, [t]);
    }
  }
  return (gx, gz) => {
    const list = buckets.get(bucketOf(Math.floor(gx / BUCKET), Math.floor(gz / BUCKET)));
    if (!list) return NaN;
    for (const t of list) {
      const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
      // Barycentric weights of the point in the triangle, on the ground plane.
      const ex = pos[b] - pos[a], ez = pos[b + 2] - pos[a + 2], fx = pos[c] - pos[a], fz = pos[c + 2] - pos[a + 2];
      const det = ex * fz - ez * fx;
      if (Math.abs(det) < 1e-12) continue;
      const px = gx - pos[a], pz = gz - pos[a + 2];
      const u = (px * fz - pz * fx) / det, v = (ex * pz - ez * px) / det;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return pos[a + 1] + (pos[b + 1] - pos[a + 1]) * u + (pos[c + 1] - pos[a + 1]) * v;
    }
    return NaN;
  };
}

/** The ground beyond the board as one mesh: heights, soil, colours and normals ready for the landscape material. */
export function buildOuterGround(terrain: TerrainCell[][]): THREE.BufferGeometry {
  const layout = outerLayout();
  const n = layout.x.length;
  const positions = new Float32Array(n * 3), colors = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  const splatA = new Float32Array(n * 3), splatB = new Float32Array(n * 3), edgeWood = new Float32Array(n);
  const land: OuterLand = { rgb: [0, 0, 0], a: [0, 0, 0] };
  const waters = edgeWaters(terrain);
  for (let i = 0; i < n; i++) {
    const gx = layout.x[i], gz = layout.z[i];
    positions[i * 3] = gx; positions[i * 3 + 1] = outerHeight(terrain, gx, gz, waters); positions[i * 3 + 2] = gz;
    uvs[i * 2] = gx; uvs[i * 2 + 1] = gz;
    outerLand(terrain, gx, gz, land);
    colors.set(land.rgb, i * 3);
    splatA.set(land.a, i * 3);
    edgeWood[i] = outerWood(terrain, gx, gz);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('splatA', new THREE.BufferAttribute(splatA, 3));
  geo.setAttribute('splatB', new THREE.BufferAttribute(splatB, 3));
  geo.setAttribute('edgeWood', new THREE.BufferAttribute(edgeWood, 1));
  geo.setIndex(layout.indices);
  geo.computeVertexNormals();
  return geo;
}
