import { geography as snapshot, GEOGRAPHIC_SCALE, PLAYABLE_CELLS, MAIN_CELLS, mapHeightAt } from './geography';
export { PLAYABLE_CELLS, MAIN_CELLS };
/** How far (elevation units) a water surface sits below its shore. */
const WATER_BELOW_SHORE = .06;
import { TerrainCell, TerrainType } from '../types';
import { CELL_SIZE, MAP_COLS, MAP_ROWS } from '../constants';
import { orchardShare, planSettlements } from './townPlan';
import { SETTLEMENTS, settlementAt } from './settlements';

type Point = number[];
export interface MapRoad { class: string; id: number; name: string; ref: string; paved: boolean; width: number; points: Point[]; }
export const MAP_ATTRIBUTION = snapshot.source;
export const MAP_SOURCE_DATE = snapshot.downloaded;

// Clip imported ways at the campaign boundary. Their OSM endpoints can lie
// many kilometres outside the downloaded box. Coordinates are grid units.
function clipSegment(a: Point, b: Point): [Point, Point] | null {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let lo = 0, hi = 1;
  for (const [p, q] of [[-dx, a[0]], [dx, MAP_COLS - a[0]], [-dy, a[1]], [dy, MAP_ROWS - a[1]]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) lo = Math.max(lo, r); else hi = Math.min(hi, r);
    if (lo > hi) return null;
  }
  return [[a[0] + lo * dx, a[1] + lo * dy], [a[0] + hi * dx, a[1] + hi * dy]];
}

const RAW_ROADS: MapRoad[] = snapshot.roads.flatMap(road => {
  const sections: Point[][] = [];
  let current: Point[] = [];
  for (let i = 1; i < road.points.length; i++) {
    const segment = clipSegment(road.points[i - 1], road.points[i]);
    if (!segment) { if (current.length > 1) sections.push(current); current = []; continue; }
    if (current.length && Math.hypot(current[current.length - 1][0] - segment[0][0], current[current.length - 1][1] - segment[0][1]) > 0.01) {
      sections.push(current); current = [];
    }
    if (!current.length) current.push(segment[0]);
    current.push(segment[1]);
  }
  if (current.length > 1) sections.push(current);
  // Designed map: widths set by the vehicles that use them (a tank is about
  // 0.22 cell wide, an APC 0.26; one cell is about 16 m). Two of them pass
  // each other on an ordinary road with room to spare, a farm track takes one
  // with a margin, main roads are wider still.
  // The old field track now serves the apartment courts on both sides.
  if (snapshot.designed && road.id === 487) return sections.map(points => ({
    ...road, points, name: 'Courtyard street', class: 'residential', paved: true, width: .47,
  }));
  const width = snapshot.designed
    ? (/primary/.test(road.class) ? .95 : /secondary/.test(road.class) ? .82 : road.class === 'track' ? .38 : road.class === 'residential' ? .58 : .7)
    : /primary|secondary/.test(road.class) ? 1.35 : road.class === 'track' ? .38 : .88;
  return sections.map(points => ({ ...road, width, points }));
});

/**
 * Round a road's corners into arcs: the map data is a coarse polyline, and
 * its sharp kinks read as zig-zags. Each corner gets an arc of about
 * `radius` cells, shortened where its segments are short, so neighbouring
 * arcs never overlap. Junction points (another road's end, or a vertex two
 * roads share) stay exactly where they are, so junctions never come apart.
 */
function roundCorners(points: Point[], radius: number, junctions: Point[]): Point[] {
  if (points.length < 3) return points;
  const near = (p: Point, q: Point, d: number) => Math.abs(p[0] - q[0]) < d && Math.abs(p[1] - q[1]) < d && Math.hypot(p[0] - q[0], p[1] - q[1]) < d;
  // How far from B along B->A (or B->C) the arc may reach before meeting a junction on that segment.
  const room = (b: Point, a: Point) => {
    const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
    let free = len * .45;
    const ux = (a[0] - b[0]) / (len || 1), uy = (a[1] - b[1]) / (len || 1);
    for (const j of junctions) {
      if (j[0] < Math.min(a[0], b[0]) - .2 || j[0] > Math.max(a[0], b[0]) + .2 || j[1] < Math.min(a[1], b[1]) - .2 || j[1] > Math.max(a[1], b[1]) + .2) continue;
      const t = (j[0] - b[0]) * ux + (j[1] - b[1]) * uy;
      if (t <= 0 || t >= len) continue;
      if (Math.hypot(b[0] + ux * t - j[0], b[1] + uy * t - j[1]) < .15) free = Math.min(free, t - .1);
    }
    return free;
  };
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (l1 < 1e-6 || l2 < 1e-6) { out.push(b); continue; }
    const u1 = [(b[0] - a[0]) / l1, (b[1] - a[1]) / l1], u2 = [(c[0] - b[0]) / l2, (c[1] - b[1]) / l2];
    const turn = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    if (turn < .12 || turn > 2.6 || junctions.some(j => near(j, b, .3))) { out.push(b); continue; }
    const tanHalf = Math.tan(turn / 2);
    const d = Math.min(radius * tanHalf, room(b, a), room(b, c));
    if (d < .15) { out.push(b); continue; }
    const r = d / tanHalf, side = u1[0] * u2[1] - u1[1] * u2[0] > 0 ? 1 : -1;
    const p1 = [b[0] - u1[0] * d, b[1] - u1[1] * d];
    const centre = [p1[0] - u1[1] * r * side, p1[1] + u1[0] * r * side];
    const steps = Math.max(2, Math.ceil(turn / .17));
    for (let k = 0; k <= steps; k++) {
      const ang = side * turn * k / steps, cos = Math.cos(ang), sin = Math.sin(ang);
      const vx = p1[0] - centre[0], vy = p1[1] - centre[1];
      out.push([centre[0] + vx * cos - vy * sin, centre[1] + vx * sin + vy * cos]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

// Local streets inside the designed Leipalingis plan. Endpoints lie on
// existing streets. Keep them in the same graph as roads used by units.
if (snapshot.designed) RAW_ROADS.push(
  { id: snapshot.roads.length + 1, class: 'residential', name: 'West lane', ref: '', paved: true, width: .49,
    points: [[198.682, 162.648], [198.8, 156.8], [203.25, 156.8], [203.15, 160.7], [204.314, 168.042]] },
  { id: snapshot.roads.length + 2, class: 'residential', name: 'South lane', ref: '', paved: true, width: .49,
    points: [[222.2565, 171], [231.7, 171], [232.4, 171.5], [232.4, 174.843]] },
);

const ROAD_JUNCTIONS: Point[] = (() => {
  const ends = RAW_ROADS.flatMap(r => [r.points[0], r.points[r.points.length - 1]]);
  // Interior vertices shared by two roads are junctions too.
  const count = new Map<string, { p: Point; n: number }>();
  for (const r of RAW_ROADS) for (const p of r.points.slice(1, -1)) {
    const k = `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
    const e = count.get(k) ?? { p, n: 0 }; e.n++; count.set(k, e);
  }
  return [...ends, ...[...count.values()].filter(e => e.n > 1).map(e => e.p)];
})();
const CORNER_RADIUS = (cls: string) => /primary|secondary/.test(cls) ? 3 : cls === 'track' ? 1.4 : cls === 'residential' ? 1.6 : 2;

const ROUNDED_ROADS: MapRoad[] = snapshot.designed
  ? RAW_ROADS.map(road => ({ ...road, points: roundCorners(road.points, CORNER_RADIUS(road.class), ROAD_JUNCTIONS) }))
  : RAW_ROADS;

/** Water cells before any road is painted: the same water polygons, streams
 * and fords that buildLeipalingis paints first (it checks they agree). */
const WATER_BEFORE_ROADS: Set<number> = (() => {
  const wet = new Set<number>();
  if (!snapshot.designed) return wet;
  for (const area of snapshot.areas) {
    if (area.kind !== 'water') continue;
    const holes: Point[][] = 'holes' in area ? area.holes : [];
    const minX = Math.max(0, Math.floor(Math.min(...area.points.map(p => p[0])))), maxX = Math.min(MAP_COLS - 1, Math.ceil(Math.max(...area.points.map(p => p[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...area.points.map(p => p[1])))), maxY = Math.min(MAP_ROWS - 1, Math.ceil(Math.max(...area.points.map(p => p[1]))));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++)
      if (inside(x + .5, y + .5, area.points) && !holes.some(h => inside(x + .5, y + .5, h))) wet.add(y * MAP_COLS + x);
  }
  const disc = (cx: number, cy: number, radius: number, add: boolean) => {
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (x < 0 || y < 0 || x >= MAP_COLS || y >= MAP_ROWS || Math.hypot(x + .5 - cx, y + .5 - cy) > radius) continue;
      if (add) wet.add(y * MAP_COLS + x); else wet.delete(y * MAP_COLS + x);
    }
  };
  for (const stream of snapshot.streams) for (let i = 1; i < stream.length; i++) {
    const [a, b] = [stream[i - 1], stream[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
    for (let k = 0; k <= n; k++) disc(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, snapshot.streamWidth, true);
  }
  for (const [fx, fy] of snapshot.fords) disc(fx, fy, 2.2, false);
  return wet;
})();
const wetAt = (x: number, y: number) => WATER_BEFORE_ROADS.has(Math.floor(y) * MAP_COLS + Math.floor(x));

function distToPath(x: number, y: number, path: Point[]) {
  // Straightening the crossings asks this millions of times: squared distances pick the nearest segment (no
  // Math.hypot in the loop), and the distance itself is taken from that one segment alone.
  let bestSq = Infinity, nearX = 0, nearY = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], ax = a[0], ay = a[1], vx = b[0] - ax, vy = b[1] - ay, l2 = vx * vx + vy * vy || 1;
    const along = ((x - ax) * vx + (y - ay) * vy) / l2, t = along < 0 ? 0 : along > 1 ? 1 : along;
    const dx = ax + vx * t - x, dy = ay + vy * t - y, sq = dx * dx + dy * dy;
    if (sq < bestSq) { bestSq = sq; nearX = dx; nearY = dy; }
  }
  return bestSq === Infinity ? Infinity : Math.hypot(nearX, nearY);
}

/**
 * A bridge. `embanked`: the road runs along the water on an embankment and the
 * bridge carries it only where the stream passes under it, so the deck stops at
 * its railings and the span's ends lie on the embankment.
 */
export interface RoadCrossing { roads: Set<MapRoad>; width: number; info: NonNullable<TerrainCell['bridge']>; path: Point[]; embanked?: boolean }

interface Piece { road: MapRoad; reversed: boolean }
interface Chain { pieces: Piece[]; roads: MapRoad[]; points: Point[] }
interface ChainSample { x: number; y: number; s: number; nx: number; ny: number }

/**
 * Map data often splits a road where it meets a river, so crossings are
 * found on chains of road pieces joined end to end: the same class of road,
 * with the same name or no name (two different unnamed roads are not one road).
 */
function buildChains(roads: MapRoad[]): Chain[] {
  const chains: Chain[] = [];
  const used = new Set<MapRoad>();
  const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < .05;
  for (const road of roads) {
    if (used.has(road)) continue;
    used.add(road);
    const chain: Chain = { pieces: [{ road, reversed: false }], roads: [road], points: [...road.points] };
    for (let grew = true; grew;) {
      grew = false;
      for (const other of roads) {
        if (used.has(other) || other.class !== road.class || (other.name !== road.name && !!other.name && !!road.name)) continue;
        const head = chain.points[0], tail = chain.points[chain.points.length - 1];
        const o0 = other.points[0], o1 = other.points[other.points.length - 1];
        let piece: Piece | null = null, atEnd = true;
        if (near(tail, o0)) piece = { road: other, reversed: false };
        else if (near(tail, o1)) piece = { road: other, reversed: true };
        else if (near(head, o1)) { piece = { road: other, reversed: false }; atEnd = false; }
        else if (near(head, o0)) { piece = { road: other, reversed: true }; atEnd = false; }
        if (!piece) continue;
        const pts = piece.reversed ? [...other.points].reverse() : other.points;
        chain.points = atEnd ? [...chain.points, ...pts.slice(1)] : [...pts.slice(0, -1), ...chain.points];
        if (atEnd) chain.pieces.push(piece); else chain.pieces.unshift(piece);
        chain.roads.push(other); used.add(other); grew = true;
      }
    }
    chains.push(chain);
  }
  return chains;
}

function sampleChain(points: Point[]) {
  const samples: ChainSample[] = [];
  let s0 = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i], len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    const nx = -(by - ay) / len, ny = (bx - ax) / len, n = Math.max(1, Math.ceil(len / .1));
    for (let k = samples.length ? 1 : 0; k <= n; k++) samples.push({ x: ax + (bx - ax) * k / n, y: ay + (by - ay) * k / n, s: s0 + len * k / n, nx, ny });
    s0 += len;
  }
  const at = (s: number): Point => {
    let lo = 0, hi = samples.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (samples[mid].s <= s) lo = mid; else hi = mid; }
    const p = samples[lo], q = samples[hi], f = q.s > p.s ? Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s))) : 0;
    return [p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f];
  };
  return { samples, at, length: s0 };
}

/**
 * Bridges: where a road's centre line runs over water with water on BOTH
 * sides of it, the road crosses on a bridge from bank to bank. A road that
 * only runs along a bank or brushes a lake keeps its edge on land (an
 * embankment); marking those as bridge left decks lying beside the water.
 */
function crossingRuns(chain: Chain) {
  const { samples, at, length } = sampleChain(chain.points);
  /** `inner`: for a crossing part-way along a run beside the water, where the stream passes under the road (indices into `run`). */
  const runs: { run: ChainSample[]; width: number; inner?: [number, number] }[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (!wetAt(samples[i].x, samples[i].y)) continue;
    let j = i;
    // One crossing, even where a sliver of land or an islet interrupts the water.
    for (let k = j + 1; k < samples.length && samples[k].s - samples[j].s <= 1.3; k++) if (wetAt(samples[k].x, samples[k].y)) j = k;
    const run = samples.slice(i, j + 1), first = i, last = j;
    i = j;
    // A road ending in the water, or running along it for a long way, is not a bridge.
    if (first === 0 || last === samples.length - 1 || run[run.length - 1].s - run[0].s > 14) continue;
    // Water on both sides of the road (within two cells of its edge) at
    // some point over the run. Along a bank the land side has none.
    const width = Math.max(...chain.roads.map(r => r.width));
    const wetSide = (p: ChainSample, dir: number) =>
      [.3, .8, 1.4, 2].some(o => wetAt(p.x + p.nx * dir * (width / 2 + o), p.y + p.ny * dir * (width / 2 + o)));
    const both = run.map(p => wetSide(p, 1) && wetSide(p, -1)), across = both.filter(Boolean).length;
    if (across >= Math.max(2, run.length * .2)) { runs.push({ run, width }); continue; }
    // A road running along the water that crosses it part-way: the stream passes from one side of
    // the road to the other. Only that stretch is a bridge; along the banks the road stays on its
    // embankment (bridging the whole run laid a long deck beside the water, and leaving it out left
    // the road under the water where the stream passes).
    let from = -1, to = -2;
    for (let a = 0; a < both.length; a++) {
      if (!both[a]) continue;
      let b = a;
      while (b + 1 < both.length && both[b + 1]) b++;
      if (b - a > to - from) { from = a; to = b; }
      a = b;
    }
    if (to - from + 1 < 8) continue;
    const side = (part: ChainSample[]) => Math.sign(part.filter(p => wetSide(p, 1) && !wetSide(p, -1)).length - part.filter(p => wetSide(p, -1) && !wetSide(p, 1)).length);
    const before = side(run.slice(Math.max(0, from - 15), from)), after = side(run.slice(to + 1, to + 16));
    if (!before || !after || before === after) continue;
    // The span reaches a little over a cell onto the embankment each side, so its ends lie beyond the deck.
    const lo = Math.max(0, from - 12), hi = Math.min(run.length - 1, to + 12);
    runs.push({ run: run.slice(lo, hi + 1), width, inner: [from - lo, to - lo] });
  }
  return { samples, at, length, runs };
}

function findCrossings(roads: MapRoad[]): RoadCrossing[] {
  const crossings: RoadCrossing[] = [];
  for (const chain of buildChains(roads)) {
    const { samples, at, length, runs } = crossingRuns(chain);
    for (const { run, width, inner } of runs) {
      // The span runs from land to land: about a cell beyond the water at each end (or, part-way
      // along a road on the bank, from embankment to embankment).
      let sa = Math.max(0, run[0].s - (inner ? 0 : 1)), sb = Math.min(length, run[run.length - 1].s + (inner ? 0 : 1));
      while (!inner && sa > 0 && wetAt(...at(sa) as [number, number])) sa = Math.max(0, sa - .25);
      while (!inner && sb < length && wetAt(...at(sb) as [number, number])) sb = Math.min(length, sb + .25);
      const wetFrom = run[inner ? inner[0] : 0].s, wetTo = run[inner ? inner[1] : run.length - 1].s;
      const path: Point[] = [at(sa)];
      for (const p of samples) if (p.s > sa && p.s < sb && Math.abs(p.s - Math.round(p.s)) < .05) path.push([p.x, p.y]);
      path.push(at(sb));
      // River direction at the crossing: abutments are built along the banks.
      const m = at((wetFrom + wetTo) / 2), flow = riverAxis(m[0], m[1]) ?? undefined;
      crossings.push({ roads: new Set(chain.roads), width, path, embanked: !!inner, info: { a: at(sa), b: at(sb), width, paved: chain.roads.some(r => r.paved),
        tin: (wetFrom - sa) / (sb - sa), tout: (wetTo - sa) / (sb - sa), flow } });
    }
  }
  return crossings;
}

/** Direction of the river (flow axis) at a point, from the water around it; null on open water. */
function riverAxis(x: number, y: number): [number, number] | null {
  let n = 0, mx = 0, my = 0;
  const cells: Point[] = [];
  for (let cy = Math.floor(y - 4); cy <= Math.floor(y + 4); cy++) for (let cx = Math.floor(x - 4); cx <= Math.floor(x + 4); cx++) {
    if (Math.hypot(cx + .5 - x, cy + .5 - y) > 4 || !WATER_BEFORE_ROADS.has(cy * MAP_COLS + cx)) continue;
    cells.push([cx + .5, cy + .5]); mx += cx + .5; my += cy + .5; n++;
  }
  if (n < 6) return null;
  mx /= n; my /= n;
  let a = 0, b = 0, c = 0;
  for (const [px, py] of cells) { a += (px - mx) ** 2; b += (px - mx) * (py - my); c += (py - my) ** 2; }
  const mean = (a + c) / 2, dev = Math.sqrt(((a - c) / 2) ** 2 + b * b);
  // Elongated water only: a river or stream, not a lake.
  if (mean - dev <= 0 ? false : (mean + dev) / (mean - dev) < 2.2) return null;
  const theta = .5 * Math.atan2(2 * b, a - c);
  return [Math.cos(theta), Math.sin(theta)];
}

/**
 * Straighten skewed crossings: where a road meets a river at a slant, its
 * approach bends on land so the bridge crosses straight over (shorter,
 * square to both banks), the way old country roads do. The road keeps its
 * route up to a few cells before the river and from a few cells after it;
 * between, smooth curves lead onto a straight span along the river's normal.
 * Skipped where the curves would leave dry land, stray far from the old
 * road, or pass another road; junctions on the old span move onto the new one.
 */
function straightenCrossings(roads: MapRoad[]) {
  let changed = false;
  for (const chain of buildChains(roads)) {
    const { samples, at, length, runs } = crossingRuns(chain);
    // Highways keep their alignment (modern skew bridges); the fairness of the
    // two mains is measured along them.
    if (chain.roads.some(r => /primary/.test(r.class))) continue;
    for (const { run, width, inner } of runs) {
      // A crossing part-way along a road on the bank keeps the road's line.
      if (inner) continue;
      const sIn = run[0].s, sOut = run[run.length - 1].s, sMid = (sIn + sOut) / 2;
      const mid = at(sMid), t0 = at(sMid - .5), t1 = at(sMid + .5);
      const tl = Math.hypot(t1[0] - t0[0], t1[1] - t0[1]) || 1, tangent = [(t1[0] - t0[0]) / tl, (t1[1] - t0[1]) / tl];
      const axis = riverAxis(mid[0], mid[1]);
      if (!axis) continue;
      let d: [number, number] = [-axis[1], axis[0]];
      if (d[0] * tangent[0] + d[1] * tangent[1] < 0) d = [-d[0], -d[1]];
      const skew = Math.acos(Math.min(1, Math.abs(d[0] * tangent[0] + d[1] * tangent[1])));
      if (skew < .44) continue;
      // Banks along the river's normal through the middle of the crossing.
      const bank = (sign: number) => {
        let t = 0, dry = 0;
        for (; t < 6 && dry < .3; t += .1) dry = wetAt(mid[0] + d[0] * sign * t, mid[1] + d[1] * sign * t) ? 0 : dry + .1;
        return t < 6 ? t - dry : null;
      };
      const tIn = bank(-1), tOut = bank(1);
      if (tIn === null || tOut === null) continue;
      const pIn: Point = [mid[0] - d[0] * (tIn + .7), mid[1] - d[1] * (tIn + .7)];
      const pOut: Point = [mid[0] + d[0] * (tOut + .7), mid[1] + d[1] * (tOut + .7)];
      // Only where it makes the bridge much shorter: small gains are not worth
      // moving a road (and every move shifts travel times on the map).
      if (tIn + tOut + 1.4 > (sOut - sIn + 2) * .72) continue;
      // Rejoin the old route a few cells from the water on each side: as far
      // out as the land allows (longest first), for gentle bends.
      const tangentAt = (s: number) => {
        const p = at(s - .3), q = at(s + .3), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      };
      const bezier = (p0: Point, p1: Point, p2: Point, p3: Point, n: number) => Array.from({ length: n - 1 }, (_, i) => {
        const t = (i + 1) / n, u = 1 - t;
        return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
          u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]] as Point;
      });
      const tryApproach = (approach: number) => {
        const sA = sIn - approach, sB = sOut + approach;
        if (sA < .5 || sB > length - .5) return null;
        const A = at(sA), B = at(sB), tA = tangentAt(sA), tB = tangentAt(sB);
        const kIn = Math.hypot(pIn[0] - A[0], pIn[1] - A[1]) * .4, kOut = Math.hypot(B[0] - pOut[0], B[1] - pOut[1]) * .4;
        const curveIn = bezier(A, [A[0] + tA[0] * kIn, A[1] + tA[1] * kIn], [pIn[0] - d[0] * kIn, pIn[1] - d[1] * kIn], pIn, 18);
        const curveOut = bezier(pOut, [pOut[0] + d[0] * kOut, pOut[1] + d[1] * kOut], [B[0] - tB[0] * kOut, B[1] - tB[1] * kOut], B, 18);
        const route: Point[] = [A, ...curveIn, pIn, pOut, ...curveOut, B];
        // The approach curves must stay on land and near the old road.
        const old = samples.filter(p => p.s >= sA && p.s <= sB).map(p => [p.x, p.y] as Point);
        for (const part of [[A, ...curveIn, pIn], [pOut, ...curveOut, B]]) for (let i = 1; i < part.length; i++) {
          const [ax, ay] = part[i - 1], [bx, by] = part[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / .1));
          for (let k = 0; k <= n; k++) {
            const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
            if (wetAt(x, y) || distToPath(x, y, old) > 3) return null;
          }
        }
        // Other roads: those ending on the old crossing stretch are moved onto
        // the new route on their own bank; any other road passing nearby rules
        // this approach out.
        const own = new Set(chain.roads);
        const moved: { road: MapRoad; index: number }[] = [];
        for (const other of roads) {
          if (own.has(other)) continue;
          for (const index of [0, other.points.length - 1]) {
            const e = other.points[index];
            if (distToPath(e[0], e[1], old) < width / 2 + .8) moved.push({ road: other, index });
          }
          // Sample the other road finely (not just its vertices) wherever it comes near the new route.
          const endsHere = (x: number, y: number) => moved.some(m => m.road === other && Math.hypot(other.points[m.index][0] - x, other.points[m.index][1] - y) < 1.6);
          for (let i = 1; i < other.points.length; i++) {
            const [ax, ay] = other.points[i - 1], [bx, by] = other.points[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / .2));
            for (let k = 0; k <= n; k++) {
              const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
              if (!endsHere(x, y) && distToPath(x, y, route) < 1) return null;
            }
          }
        }
        // Each moved junction stays on its own bank: walk the side road from its
        // end to its first dry point clear of the old crossing; it joins the new
        // route at the nearest point of the approach on that side.
        const routeIn: Point[] = [A, ...curveIn, pIn], routeOut: Point[] = [pOut, ...curveOut, B];
        const joins: { road: MapRoad; index: number; at: Point; dry: Point; cut: number }[] = [];
        for (const { road, index } of moved) {
          const pts = index ? [...road.points].reverse() : road.points;
          let found: { dry: Point; cut: number } | null = null;
          for (let i = 1, walked = 0; i < pts.length && !found && walked < 8; i++) {
            const [ax, ay] = pts[i - 1], [bx, by] = pts[i], len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(len / .1));
            for (let k = 1; k <= n && !found; k++) {
              const q: Point = [ax + (bx - ax) * k / n, ay + (by - ay) * k / n];
              if (!wetAt(q[0], q[1]) && distToPath(q[0], q[1], old) > width / 2 + .6) found = { dry: q, cut: k === n ? i + 1 : i };
            }
            walked += len;
          }
          if (!found) return null;
          const side = (found.dry[0] - mid[0]) * d[0] + (found.dry[1] - mid[1]) * d[1];
          const part = side < 0 ? routeIn : routeOut;
          let join: Point = part[0], bd = Infinity;
          for (let i = 1; i < part.length; i++) {
            const [ax, ay] = part[i - 1], [bx, by] = part[i], vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy || 1;
            const t = Math.max(0, Math.min(1, ((found.dry[0] - ax) * vx + (found.dry[1] - ay) * vy) / l2)), q: Point = [ax + vx * t, ay + vy * t];
            const dd = Math.hypot(q[0] - found.dry[0], q[1] - found.dry[1]);
            if (dd < bd) { bd = dd; join = q; }
          }
          // The short link from the side road to the route must be on land too.
          for (let k = 0; k <= 10; k++) if (wetAt(join[0] + (found.dry[0] - join[0]) * k / 10, join[1] + (found.dry[1] - join[1]) * k / 10)) return null;
          joins.push({ road, index, at: join, ...found });
        }
        return { sA, sB, A, B, route, joins };
      };
      const plan = (width >= .6 ? [5, 4, 3.2] : [3.5, 3.2, 2.6]).map(tryApproach).find(p => p);
      if (!plan) continue;
      const { sA, sB, A, B, route, joins } = plan;
      // Splice the new route into the chain's pieces at the same chain positions.
      let routeLen = 0;
      const routeS = route.map((p, i) => (i ? (routeLen += Math.hypot(p[0] - route[i - 1][0], p[1] - route[i - 1][1])) : 0));
      const onRoute = (f: number): Point => {
        const target = f * routeLen;
        for (let i = 1; i < route.length; i++) if (routeS[i] >= target) {
          const g = (target - routeS[i - 1]) / ((routeS[i] - routeS[i - 1]) || 1);
          return [route[i - 1][0] + (route[i][0] - route[i - 1][0]) * g, route[i - 1][1] + (route[i][1] - route[i - 1][1]) * g];
        }
        return route[route.length - 1];
      };
      const toS = (f: number) => sA + f * (sB - sA);
      let pieceStart = 0;
      for (const piece of chain.pieces) {
        const pts = piece.reversed ? [...piece.road.points].reverse() : piece.road.points;
        const ss: number[] = [];
        let acc = pieceStart;
        pts.forEach((p, i) => { if (i) acc += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]); ss.push(acc); });
        const s0 = ss[0], s1 = ss[ss.length - 1];
        pieceStart = s1;
        if (s1 <= sA || s0 >= sB) continue;
        const next: Point[] = [];
        pts.forEach((p, i) => { if (ss[i] < sA - 1e-6) next.push(p); });
        if (s0 <= sA) next.push(A); else next.push(onRoute((s0 - sA) / (sB - sA)));
        route.forEach((p, i) => { const s = toS(routeS[i] / routeLen); if (s > Math.max(s0, sA) + 1e-6 && s < Math.min(s1, sB) - 1e-6) next.push(p); });
        if (s1 >= sB) next.push(B); else next.push(onRoute((s1 - sA) / (sB - sA)));
        pts.forEach((p, i) => { if (ss[i] > sB + 1e-6) next.push(p); });
        piece.road.points = piece.reversed ? next.reverse() : next;
      }
      for (const j of joins) {
        const pts = j.index ? [...j.road.points].reverse() : j.road.points;
        const next: Point[] = [j.at, j.dry, ...pts.slice(j.cut)];
        j.road.points = j.index ? next.reverse() : next;
      }
      changed = true;
      // Chain geometry changed: later runs of this chain are handled on the next pass.
      break;
    }
  }
  return changed;
}

/**
 * The map data sometimes joins a side road onto a main road in the middle of
 * a bridge. Move that junction to the bridge's end on the bank: the side road
 * keeps its own route as far as its last point on land beside the crossing,
 * then turns straight onto the main road at the bridge end, instead of
 * stopping short in the river, filling it in, or getting its own second
 * bridge that meets the first in mid-river.
 */
function moveJunctionsOffBridges(roads: MapRoad[], crossings: RoadCrossing[]) {
  let changed = false;
  for (const c of crossings) for (const road of roads) {
    if (c.roads.has(road)) continue;
    // Stretches of this road that are themselves crossings (its own bridge).
    const ownWet = crossings.filter(o => o !== c && o.roads.has(road));
    for (const tail of [false, true]) {
      const pts = tail ? [...road.points].reverse() : road.points;
      const end = pts[0];
      if (distToPath(end[0], end[1], c.path) > c.width / 2 + 1.2) continue;
      // Walk back along the road from its end (finely) to the first point
      // from which a straight lane to one of the bridge ends stays on land
      // (the road itself may run on an embankment along the bank, but not on
      // its own bridge); take the bridge end reached soonest.
      const dryLine = (p: Point, bank: number[]) => {
        const len = Math.hypot(bank[0] - p[0], bank[1] - p[1]), n = Math.max(2, Math.ceil(len / .25));
        for (let k = 1; k <= n; k++) {
          const x = p[0] + (bank[0] - p[0]) * k / n, y = p[1] + (bank[1] - p[1]) * k / n;
          if (len * k / n < .6) continue;
          if (wetAt(x, y) && Math.hypot(x - bank[0], y - bank[1]) > .7) return false;
        }
        return true;
      };
      const onOwnBridge = (q: Point) => ownWet.some(o => wetAt(q[0], q[1]) && distToPath(q[0], q[1], o.path) < o.width / 2 + .6);
      let best: { walked: number; point: Point; index: number; bank: number[] } | null = null;
      for (const bank of [c.info.a, c.info.b]) {
        let walked = 0;
        for (let i = 1; i < pts.length && walked < 12 && !(best && walked >= best.walked); i++) {
          const p0 = pts[i - 1], p1 = pts[i], len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), n = Math.max(1, Math.ceil(len / .1));
          let hit: Point | null = null;
          for (let k = 1; k <= n && !hit; k++) {
            const q: Point = [p0[0] + (p1[0] - p0[0]) * k / n, p0[1] + (p1[1] - p0[1]) * k / n];
            if (distToPath(q[0], q[1], c.path) > c.width / 2 + .5 && !onOwnBridge(q) && dryLine(q, bank)) hit = q;
            else if (k === n) walked += len;
          }
          if (hit) {
            const w = walked + Math.hypot(hit[0] - p0[0], hit[1] - p0[1]);
            if (!best || w < best.walked) best = { walked: w, point: hit, index: i, bank };
            break;
          }
        }
      }
      if (!best) continue;
      const bank = best.bank, cut = best.index;
      const keep = Math.hypot(pts[cut][0] - best.point[0], pts[cut][1] - best.point[1]) > .05 ? [best.point, ...pts.slice(cut)] : pts.slice(cut);
      const rerouted = [[bank[0], bank[1]], ...keep];
      road.points = tail ? rerouted.reverse() : rerouted;
      changed = true;
    }
  }
  return changed;
}

/** Crossings on the final road network, after straightening and moving junctions. */
export const ROAD_CROSSINGS: RoadCrossing[] = (() => {
  if (!snapshot.designed) return [];
  for (let pass = 0; pass < 4 && straightenCrossings(ROUNDED_ROADS); pass++);
  let crossings = findCrossings(ROUNDED_ROADS);
  if (moveJunctionsOffBridges(ROUNDED_ROADS, crossings)) crossings = findCrossings(ROUNDED_ROADS);
  return crossings;
})();
export const LEIPALINGIS_ROADS: MapRoad[] = ROUNDED_ROADS;

function place(name: string) {
  const p = snapshot.places.find(p => p.name === name)!;
  return { x: Math.round(p.point[0]), y: Math.round(p.point[1]) };
}
// The fifth staging area stays on the northern approach, outside the
// inserted town. Route 180 skirts the west side and heads south.
const northRoad = LEIPALINGIS_ROADS.filter(r => r.name === 'Kaštonų g.').flatMap(r => r.points)
  .filter(p => p[1] >= 4 * GEOGRAPHIC_SCALE && p[1] < 16 * GEOGRAPHIC_SCALE).sort((a, b) => a[1] - b[1])[0];
export const LEIPALINGIS_ANCHORS = {
  leipalingis: place('Leipalingis'), jovaisiai: place('Jovaišiai'),
  didziasalis: place('Didžiasalis'), versiai: place('Veršiai'), straciunai: place('Stračiūnai'),
  seirijai: { x: Math.round(northRoad?.[0] ?? 97 * GEOGRAPHIC_SCALE), y: Math.round(northRoad?.[1] ?? 8 * GEOGRAPHIC_SCALE) },
};

/** Stage on an actual road outside the town, never clear the centre to spawn. */
export const STAGING_AREAS = Object.fromEntries(
  Object.entries(LEIPALINGIS_ANCHORS).filter(([id]) => id !== 'leipalingis').map(([id, anchor]) => {
    if (id === 'seirijai') return [id, anchor];
    const town = SETTLEMENTS.find(s => s.id === id)!;
    const dx = town.x - LEIPALINGIS_ANCHORS.leipalingis.x, dy = town.y - LEIPALINGIS_ANCHORS.leipalingis.y;
    const length = Math.hypot(dx, dy);
    const desired = [town.x + dx / length * (town.rx + 4), town.y + dy / length * (town.ry + 4)];
    let best = { ...anchor, score: Infinity };
    for (const road of LEIPALINGIS_ROADS.filter(r => r.class !== 'track')) {
      for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1], b = road.points[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
        for (let j = 0; j <= steps; j++) {
          const x = a[0] + (b[0] - a[0]) * j / steps, y = a[1] + (b[1] - a[1]) * j / steps;
          if (x < 4 || x > MAP_COLS - 5 || y < 4 || y > MAP_ROWS - 5) continue;
          if (SETTLEMENTS.some(s => ((x - s.x) / (s.rx + 3)) ** 2 + ((y - s.y) / (s.ry + 3)) ** 2 < 1)) continue;
          const score = Math.hypot(x - desired[0], y - desired[1]);
          if (score < best.score) best = { x: Math.floor(x), y: Math.floor(y), score };
        }
      }
    }
    return [id, { x: best.x, y: best.y }];
  })
) as Record<Exclude<keyof typeof LEIPALINGIS_ANCHORS, 'leipalingis'>, { x: number; y: number }>;

function inside(x: number, y: number, ring: Point[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

type Setter = (grid: TerrainCell[][], x: number, y: number, type: TerrainType) => void;

/** Real geographic topology; widened roads and representative buildings for play. */
export function buildLeipalingis(grid: TerrainCell[][], rand: () => number, set: Setter) {
  // Fields, forests and water are OSM polygons, not random circular blobs.
  for (const area of [...snapshot.areas].sort((a, b) =>
    ['field', 'forest', 'water'].indexOf(a.kind) - ['field', 'forest', 'water'].indexOf(b.kind))) {
    const minX = Math.max(0, Math.floor(Math.min(...area.points.map(p => p[0]))));
    const maxX = Math.min(MAP_COLS - 1, Math.ceil(Math.max(...area.points.map(p => p[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...area.points.map(p => p[1]))));
    const maxY = Math.min(MAP_ROWS - 1, Math.ceil(Math.max(...area.points.map(p => p[1]))));
    const holes: Point[][] = 'holes' in area ? area.holes : [];
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      if (!inside(x + 0.5, y + 0.5, area.points) || holes.some(h => inside(x + 0.5, y + 0.5, h))) continue;
      set(grid, x, y, area.kind === 'field' ? (rand() < 0.24 ? 'tall_grass' : 'open') : area.kind as TerrainType);
    }
  }

  // Designed map: streams (crossed by bridges where roads pass, and by muddy fords).
  const designed = snapshot.designed;
  const paintDisc = (cx: number, cy: number, radius: number, type: TerrainType) => {
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      if (grid[y]?.[x] && Math.hypot(x + .5 - cx, y + .5 - cy) <= radius) set(grid, x, y, type);
    }
  };
  for (const stream of snapshot.streams) for (let i = 1; i < stream.length; i++) {
    const [a, b] = [stream[i - 1], stream[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
    for (let k = 0; k <= n; k++) paintDisc(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, snapshot.streamWidth, 'water');
  }
  for (const [fx, fy] of snapshot.fords) paintDisc(fx, fy, 2.2, 'mud');
  // Water before roads. Bridges were planned from WATER_BEFORE_ROADS when the
  // road list was built; it must match what was just painted.
  const waterBefore = new Set<number>();
  for (let y = 0; y < MAP_ROWS; y++) for (let x = 0; x < MAP_COLS; x++) if (grid[y][x].type === 'water') waterBefore.add(y * MAP_COLS + x);
  if (designed && (waterBefore.size !== WATER_BEFORE_ROADS.size || [...waterBefore].some(i => !WATER_BEFORE_ROADS.has(i))))
    console.warn('Leipalingis: painted water differs from the water bridges were planned on');

  // Crossings were found once, from the same water, when the road list was built.
  const crossings = ROAD_CROSSINGS;
  // Deck cells: water under the crossing road and its gravel shoulder. Water
  // beside a deck stays water, so the river keeps flowing under the bridge.
  const deckOf = new Map<number, RoadCrossing>(), keepWater = new Set<number>();
  for (const c of crossings) {
    const xs = c.path.map(p => p[0]), ys = c.path.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys) - 2); y <= Math.ceil(Math.max(...ys) + 2); y++)
      for (let x = Math.floor(Math.min(...xs) - 2); x <= Math.ceil(Math.max(...xs) + 2); x++) {
        const idx = y * MAP_COLS + x;
        if (!waterBefore.has(idx)) continue;
        const d = distToPath(x + .5, y + .5, c.path);
        if (c.embanked) {
          // Only over the stream (as far as the railings): beyond, the road is on its embankment.
          const [ax, ay] = c.info.a, [bx, by] = c.info.b, L = Math.hypot(bx - ax, by - ay) || 1;
          const t = ((x + .5 - ax) * (bx - ax) + (y + .5 - ay) * (by - ay)) / (L * L);
          if (t < c.info.tin - .35 / L || t > c.info.tout + .35 / L) continue;
        }
        if (d <= c.width / 2 + .12 + .36) { if (!deckOf.has(idx)) deckOf.set(idx, c); }
        else if (d <= c.width / 2 + .45 + .36 + .3) keepWater.add(idx);
      }
  }

  // Road shoulders remain traversable for the calibrated vehicle footprint. Tracks are slower and do not acquire asphalt bonuses.
  const paintSegment = (road: MapRoad, a: Point, b: Point, radius: number, type: TerrainType) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(length * 3));
    for (let i = 0; i <= steps; i++) {
      const x = a[0] + (b[0] - a[0]) * i / steps, y = a[1] + (b[1] - a[1]) * i / steps;
      for (let cy = Math.floor(y - radius); cy <= Math.ceil(y + radius); cy++) {
        for (let cx = Math.floor(x - radius); cx <= Math.ceil(x + radius); cx++) {
          if (!grid[cy]?.[cx] || Math.hypot(cx + 0.5 - x, cy + 0.5 - y) > radius + 0.36) continue;
          if (type !== 'road' && grid[cy][cx].type === 'road') continue;
          const idx = cy * MAP_COLS + cx, crossing = deckOf.get(idx);
          // The river flows on beside a bridge; a deck carries only its own road and shoulder.
          if (keepWater.has(idx) && !crossing) continue;
          // A grass verge never fills in water: only the road itself may push a bank back.
          if (type === 'open' && designed && waterBefore.has(idx)) continue;
          if (crossing && (type === 'open' || !crossing.roads.has(road))) continue;
          set(grid, cx, cy, type);
          grid[cy][cx].roadName = road.name;
          if (crossing) grid[cy][cx].bridge = crossing.info;
        }
      }
    }
  };
  for (const road of LEIPALINGIS_ROADS) for (let i = 1; i < road.points.length; i++) {
    // Widen only vehicular routes. Clearing every forest track as a road
    // shoulder would erase most woodland at this campaign scale.
    if (road.class !== 'track') paintSegment(road, road.points[i - 1], road.points[i], road.width / 2 + .45, 'open');
  }
  for (const road of LEIPALINGIS_ROADS) for (let i = 1; i < road.points.length; i++) {
    paintSegment(road, road.points[i - 1], road.points[i], road.width / 2 + .12, 'gravel');
  }
  for (const road of LEIPALINGIS_ROADS) for (let i = 1; i < road.points.length; i++) {
    paintSegment(road, road.points[i - 1], road.points[i], road.width / 2, road.paved ? 'road' : 'gravel');
  }
  // Bridge approaches are cleared: no trees or hedges right beside a deck or
  // at its ends (they grew over the railings and hid where the road went).
  for (const c of crossings) {
    const [a, b] = [c.info.a, c.info.b], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    const reach: Point[] = [[a[0] - ux * 1.5, a[1] - uy * 1.5], ...c.path, [b[0] + ux * 1.5, b[1] + uy * 1.5]];
    const xs = reach.map(p => p[0]), ys = reach.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys) - 3); y <= Math.ceil(Math.max(...ys) + 3); y++)
      for (let x = Math.floor(Math.min(...xs) - 3); x <= Math.ceil(Math.max(...xs) + 3); x++) {
        const cell = grid[y]?.[x];
        if (!cell || (cell.type !== 'forest' && cell.type !== 'hedgerow') || distToPath(x + .5, y + .5, reach) > c.width / 2 + 1.4) continue;
        set(grid, x, y, 'open');
      }
  }
  // Irregular meadow patches fill unsurveyed agricultural ground. These are
  // gameplay vegetation, not additional claimed geographic features.
  for (let y = 0; y < MAP_ROWS; y++) for (let x = 0; x < MAP_COLS; x++) {
    const c = grid[y][x];
    if (!designed && c.type === 'open' && !c.roadName && Math.sin(x * .31) + Math.cos(y * .27) + Math.sin((x + y) * .19) > .9) {
      set(grid, x, y, 'tall_grass');
    }
  }

  // Designed map: hedgerows and tree lines along field edges (with gaps to pass through).
  for (const hedge of snapshot.hedges) for (let i = 1; i < hedge.length; i++) {
    const [a, b] = [hedge[i - 1], hedge[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(a[0] + (b[0] - a[0]) * k / n), y = Math.floor(a[1] + (b[1] - a[1]) * k / n);
      const c = grid[y]?.[x];
      if (c && !c.roadName && (c.type === 'open' || c.type === 'tall_grass')) set(grid, x, y, 'hedgerow');
    }
  }

  // Every settlement keeps an open square at its centre (where its objective
  // sits): houses, yards and props there walled the point into a pocket.
  const onSquare = (x: number, y: number) =>
    designed && SETTLEMENTS.some(t => Math.hypot(x + .5 - t.x, y + .5 - t.y) < 1.6);
  const free = (x: number, y: number) => {
    const c = grid[y]?.[x];
    return c && !c.publicSpace && !c.yard && !c.roadName && (c.type === 'open' || c.type === 'tall_grass') && !onSquare(x, y);
  };
  const placeProp = (x: number, y: number, prop: NonNullable<TerrainCell['prop']>, angle: number) => {
    if (!free(x, y)) return;
    set(grid, x, y, 'sandbag');
    const cell = grid[y][x];
    cell.prop = prop; cell.propAngle = angle;
    cell.coverBonus = { logs: 0.48, hay: 0.22, stone_wall: 0.62, wreck: 0.58, barricade: 0.52, boulder: 0.45, scrub: 0.08 }[prop];
    cell.concealment = prop === 'scrub' ? 0.5 : prop === 'hay' ? 0.38 : 0.12;
  };

  // Dense named centres and sparse intervening farms: the earlier uniform
  // scatter erased the distinction between a village and the countryside.
  const count: Record<string, number> = {};
  /** Designed map: apartment blocks and brick houses in town centres, wooden houses and barns elsewhere. */
  const designedKind = (town: ReturnType<typeof settlementAt>, x: number, y: number): NonNullable<TerrainCell['buildingKind']> => {
    const r = deterministic(x + 17, y + 41);
    if (!town) return r < .45 ? 'barn' : r < .52 ? 'workshop' : 'house';
    const q = ((x + .5 - town.x) / town.rx) ** 2 + ((y + .5 - town.y) / town.ry) ** 2;
    // Dzūkija villages are mostly timber homes, with a few granaries, barns
    // and brick civic buildings. Apartment blocks belong only in town cores.
    if (town.id === 'leipalingis') return q < .56 && r < .67 ? 'brick' : r < .055 ? 'workshop'
      : r < .13 ? 'barn' : 'house';
    if (town.id === 'seirijai') return q < .59 && r < .57 ? 'brick'
      : r < .05 ? 'workshop' : r < .14 ? 'barn' : 'house';
    if (town.size === 'town') return q < .46 && r < .33 ? 'brick'
      : r < .09 ? 'workshop' : r < .24 ? 'barn' : 'house';
    if (q < .42 && r > .7 && town.size === 'village') return 'brick';
    return r < .21 ? 'barn' : r < .25 ? 'workshop' : 'house';
  };
  const deterministic = (x: number, y: number) => Math.abs(Math.sin(x * 71.17 + y * 31.63) * 43758.5) % 1;
  // Use the nearest segment on the actual curve. Looking at the first road
  // cell in a 3x3 neighbourhood could turn a front door towards a side lot.
  const roadBoxes = LEIPALINGIS_ROADS.map(r => {
    const xs = r.points.map(p => p[0]), ys = r.points.map(p => p[1]);
    return { r, x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, y0: Math.min(...ys) - 3, y1: Math.max(...ys) + 3 };
  });
  const frontage = (px: number, py: number) => {
    let best = 3, street: { angle: number; verge: number; paved: boolean } | null = null;
    for (const { r, x0, x1, y0, y1 } of roadBoxes) {
      if (px < x0 || px > x1 || py < y0 || py > y1) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [ax, ay] = r.points[i - 1], [bx, by] = r.points[i];
        const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / L2));
        const d = Math.hypot(ax + vx * t - px, ay + vy * t - py);
        if (d >= best) continue;
        best = d;
        const turn = (ax - px) * -vy + (ay - py) * vx < 0 ? Math.PI : 0;
        street = { angle: Math.atan2(vy, vx) + turn, verge: d - r.width / 2, paved: r.paved };
      }
    }
    return street;
  };
  if (designed) planSettlements(grid, set, frontage, count, onSquare);
  /** Big-town core (centre settlements only), where houses may share walls and fill back lots. */
  const inCore = (town: ReturnType<typeof settlementAt>, x: number, y: number) => {
    if (town?.size !== 'centre') return false;
    const dx = x + .5 - town.x, dy = y + .5 - town.y;
    // The Seirijai street grid extends along Vytauto and Kęstučio.
    // Leave the eastern farm track and the western bypass sparsely built.
    if (town.id === 'seirijai') return (dx / 14) ** 2 + (dy / 16) ** 2 < 1;
    return (dx / town.rx) ** 2 + (dy / town.ry) ** 2 < .38;
  };
  /** `back`: a barn behind its farmhouse or a core back-lot building, not street frontage. */
  const building = (x: number, y: number, angle: number, offset?: [number, number], back = false) => {
    const town = settlementAt(x + .5, y + .5);
    if (!free(x, y)) return false;
    if (designed && town) {
      // Houses stand on streets: frontage right beside one, outbuildings at most 2 cells back.
      const reach = back ? 2 : 1;
      let street = false;
      for (let dy = -reach; dy <= reach && !street; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const n = grid[y + dy]?.[x + dx];
        if (n && (n.type === 'road' || n.type === 'gravel')) { street = true; break; }
      }
      if (!street) return false;
    }
    if (designed) {
      const at = (dx: number, dy: number) => grid[y + dy]?.[x + dx];
      const ring = [-1, 0, 1].flatMap(dy => [-1, 0, 1].map(dx => [dx, dy])).filter(([dx, dy]) => dx || dy);
      // No houses on the shore: a cell of bank between any building and water.
      if (ring.some(([dx, dy]) => at(dx, dy)?.type === 'water')) return false;
      // Short groups along the busiest village streets. Keep gardens
      // between detached homes elsewhere and leave farmsteads isolated.
      const solid = inCore(town, x, y);
      const shortRow = !back && town?.size === 'town' &&
        Math.hypot(x + .5 - town.x, y + .5 - town.y) < 5.2 &&
        deterministic(x + 76, y + 23) > .42 &&
        ring.filter(([dx,dy]) => at(dx,dy)?.type === 'urban').length <= 1;
      if (!solid && !shortRow && town && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => at(dx, dy)?.type === 'urban')) return false;
      // Back-lot houses outside the cores stand clear on all sides: diagonal
      // neighbours leave gaps a vehicle cannot pass and wall off pockets.
      if (!solid && town && back && ring.some(([dx, dy]) => at(dx, dy)?.type === 'urban')) return false;
      if (!solid && !town && ring.some(([dx, dy]) => at(dx, dy)?.type === 'urban')) return false;
    }
    if (town && (count[town.id] ?? 0) >= (town.size === 'centre' ? 320 : town.size === 'town' ? 160 : 110)) return false;
    set(grid, x, y, 'urban');
    const c = grid[y][x]; c.settlementId = town?.id;
    const street = designed && !back ? frontage(x + .5, y + .5) : null;
    const inRow = inCore(town, x, y) || (town?.size === 'town' &&
      Math.hypot(x + .5 - town.x, y + .5 - town.y) < 5.2);
    const jitter = deterministic(x + 2, y + 7) - .5;
    c.propAngle = street ? street.angle + jitter * (inRow ? .028 : .097)
      : designed && back ? frontage(x + .5, y + .5)?.angle ?? angle : angle;
    if (street) {
      // Compact street wall in the centres, longer front gardens further out.
      // Keep every house in its own collision cell, with extra clearance for
      // adjoining buildings. The offset is shared by smoke, trees and paths.
      const buildingLine = (inRow ? .66 : town ? .86 : 1.24) + jitter * (inRow ? .08 : .39);
      const shiftLimit = inRow ? .11 : .21;
      const shift = Math.max(-shiftLimit, Math.min(shiftLimit, street.verge - buildingLine));
      const along = (deterministic(x + 93, y + 13) - .5) * (inRow ? .065 : .20);
      const sin = Math.sin(c.propAngle), cos = Math.cos(c.propAngle);
      c.buildingOffset = [along * cos - shift * sin, along * sin + shift * cos];
    } else if (designed && back && inRow) {
      // On back-to-back plots bias the houses towards their own frontages,
      // leaving room for the roof overhangs behind them.
      c.buildingOffset = [-.055 * Math.sin(c.propAngle), .055 * Math.cos(c.propAngle)];
    } else if (designed && offset) {
      const bound = inRow ? .06 : .14;
      c.buildingOffset = offset.map(n => Math.max(-bound, Math.min(bound, n))) as [number, number];
    }
    // Set the two diagonal Seirijai homes back from the projecting
    // corners of the school and the shop facing the square.
    if (designed && town?.id === 'seirijai' && ((x === 224 && y === 46) || (x === 232 && y === 52))) {
      const [dx, dz] = c.buildingOffset ?? [0, 0];
      c.buildingOffset = [dx + (x === 232 ? .132 : 0), dz + (x === 232 ? .025 : .09)];
    }
    c.buildingKind = designed ? designedKind(town, x, y) : town?.id === 'didziasalis' && deterministic(x, y) > .65 ? 'barn' : 'house';
    if (town) count[town.id] = (count[town.id] ?? 0) + 1;
    // Yard details are added after all buildings, so props cannot erase frontage.
    return true;
  };
  const seirijaiLots = new Set<number>();
  for (const [bx, by, angle] of snapshot.buildings) {
    let x = Math.floor(bx), y = Math.floor(by);
    if (!grid[y]?.[x]) continue;
    const town = settlementAt(bx, by);
    if (town?.id === 'seirijai') {
      // Preserve the OSM plot clusters even if the nearest cell was reserved
      // for a road, a public building or its forecourt.
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++)
        seirijaiLots.add((y + dz) * MAP_COLS + x + dx);
    }
    // The OSM import thinned its rural buildings; the designed map places farmsteads on purpose.
    if (!town && !designed && deterministic(bx, by) > .055) continue;
    if (!free(x, y)) {
      if (!town) continue;
      let best: { x: number; y: number; d: number } | null = null;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (!free(x + dx, y + dy) || settlementAt(x + dx, y + dy)?.id !== town.id) continue;
        const d = dx * dx + dy * dy;
        if (!best || d < best.d) best = { x: x + dx, y: y + dy, d };
      }
      if (!best) continue;
      x = best.x; y = best.y;
    }
    if (!town && [-2, 0, 2].some(dy => [-2, 0, 2].some(dx => grid[y + dy]?.[x + dx]?.type === 'urban'))) continue;
    // Keep where the real building stands inside its cell (only when it was not moved to a free neighbour).
    building(x, y, angle, x === Math.floor(bx) && y === Math.floor(by) ? [bx - x - .5, by - y - .5] : undefined);
  }
  // Representative frontage fills coarse-grid omissions beside real roads.
  // These are stylised buildings, not a claim about exact real-world footprints.
  for (const town of SETTLEMENTS) {
    const mappedLot = (x: number, y: number) => town.id !== 'seirijai' || seirijaiLots.has(y * MAP_COLS + x);
    for (let y = Math.floor(town.y - town.ry); y <= town.y + town.ry; y++) {
      for (let x = Math.floor(town.x - town.rx); x <= town.x + town.rx; x++) {
        if (!mappedLot(x, y) || settlementAt(x + .5, y + .5)?.id !== town.id || !free(x, y)) continue;
        if ((count[town.id] ?? 0) >= (town.id === 'leipalingis' ? 265 : town.size === 'centre' ? 180 : town.size === 'hamlet' ? 30 : town.size === 'town' ? 85 : 60)) continue;
        // Village back lanes (gravel) get frontage too, not only the paved road.
        const isStreet = (c?: TerrainCell) => c?.type === 'road' || (designed && c?.type === 'gravel');
        const nearStreet = [-2, -1, 1, 2].some(d => isStreet(grid[y]?.[x + d]) || isStreet(grid[y + d]?.[x]));
        // Roadside houses in small villages are spaced by garden plots and
        // fenced yards; only the two town cores have continuous frontage.
        const density = town.id === 'leipalingis' ? .16 : town.size === 'centre' ? .30 : town.size === 'town' ? .24 : town.size === 'village' ? .36 : .42;
        if (nearStreet && deterministic(x, y) > density) building(x, y,
          designed ? (deterministic(x + 5, y) - .5) * .14 : 0,
          designed ? [(deterministic(x, y + 8) - .5) * .28, (deterministic(x + 8, y) - .5) * .28] : undefined);
      }
    }
    if (designed && (town.size === 'centre' || town.size === 'town')) {
      // Back lots: built up in the two big-town cores; elsewhere in towns only
      // behind a frontage garden (the garden rule keeps them off other houses),
      // so a town is denser than a village without turning into solid clumps.
      const target = town.id === 'leipalingis' ? 290 : town.size === 'centre' ? 240 : 60;
      for (let y = Math.floor(town.y - town.ry); y <= town.y + town.ry; y++) for (let x = Math.floor(town.x - town.rx); x <= town.x + town.rx; x++) {
        if ((count[town.id] ?? 0) >= target) break;
        if (!mappedLot(x, y) || settlementAt(x + .5, y + .5)?.id !== town.id || !free(x, y)) continue;
        const lot = inCore(town, x, y) ? x % 3 !== 0 : town.size === 'town';
        if (lot && deterministic(x + 3, y + 9) > (town.size === 'town' ? .15 : .3)) building(x, y, (deterministic(x, y) - .5) * .3,
          [(deterministic(x, y + 4) - .5) * .2, (deterministic(x + 4, y) - .5) * .2], true);
      }
    }
    const candidates = grid.flat().filter(c => c.type === 'urban' && !c.estate && c.settlementId === town.id)
      .sort((a, b) => Math.hypot(a.x / CELL_SIZE - town.x, a.y / CELL_SIZE - town.y) - Math.hypot(b.x / CELL_SIZE - town.x, b.y / CELL_SIZE - town.y));
    if (candidates[0] && town.id !== 'seirijai') candidates[0].buildingKind = town.landmark;
  }

  // Farmsteads: one modest granary or barn BEHIND selected timber houses,
  // not randomly scattered in front of the street. Historic Dzūkija plots
  // combine the roadside pirkia with yard, svirnas, shed and garden.
  if (designed) {
    const homes = grid.flat().filter(c => c.type === 'urban' &&
      c.buildingKind === 'house' && c.settlementId);
    for (const home of homes) {
      const hx = home.x / CELL_SIZE, hy = home.y / CELL_SIZE;
      if (deterministic(hx + 173, hy + 59) > .22) continue;
      const settlement = SETTLEMENTS.find(t => t.id === home.settlementId);
      if (!settlement || settlement.size === 'centre') continue;
      const a = home.propAngle ?? 0;
      // Snap orientation to one cardinal neighbour: roads can bend at
      // arbitrary angles, but game cover/yard logic uses four-cell adjacency.
      const dxRoad = Math.sin(a), dyRoad = -Math.cos(a);
      const eastWest = Math.abs(dxRoad) > Math.abs(dyRoad);
      const backX = eastWest ? Math.sign(dxRoad) : 0;
      const backY = eastWest ? 0 : Math.sign(dyRoad);
      const sideX = -backY, sideY = backX;
      // Two-cell gap leaves a usable yard/footpath between structures.
      const candidates: [number, number][] = [
        [hx + backX * 2, hy + backY * 2],
        [hx + backX * 2 + sideX, hy + backY * 2 + sideY],
        [hx + backX * 2 - sideX, hy + backY * 2 - sideY],
      ];
      for (const [xx, yy] of candidates) {
        if (!free(xx, yy) || settlementAt(xx + .5, yy + .5)?.id !== home.settlementId) continue;
        if (building(xx, yy, a, undefined, true)) {
          grid[yy][xx].buildingKind = 'barn';
          grid[yy][xx].propAngle = a;
          break;
        }
      }
    }
  }

  // Adjacent gardens and service yards leave entrances open. Add after houses
  // so cover props never consume the limited building placement space.
  for (const row of grid) for (const house of row) {
    if (house.type !== 'urban' || !house.settlementId || house.estate) continue;
    const x = house.x / CELL_SIZE, y = house.y / CELL_SIZE;
    const a = house.propAngle ?? 0;
    const dxRoad = Math.sin(a), dyRoad = -Math.cos(a);
    const eastWest = Math.abs(dxRoad) > Math.abs(dyRoad);
    const backX = eastWest ? Math.sign(dxRoad) : 0;
    const backY = eastWest ? 0 : Math.sign(dyRoad);
    const sideX = -backY, sideY = backX;
    // Prefer the rear garden, then side yards, never block a street entrance
    // unless no other cell is available.
    const offsets = [[backX, backY], [sideX, sideY], [-sideX, -sideY],
      [-backX, -backY]]; 
    for (const [dx, dy] of offsets) {
      const xx = x + dx, yy = y + dy;
      if (!free(xx, yy) || settlementAt(xx + .5, yy + .5)?.id !== house.settlementId) continue;
      set(grid, xx, yy, 'open');
      const yard = grid[yy][xx];
      yard.yard = house.buildingKind === 'workshop' || house.buildingKind === 'barn' ? 'courtyard'
        : deterministic(xx, yy) > 1 - orchardShare(house.settlementId) ? 'orchard' : 'garden';
      yard.settlementId = house.settlementId;
      // Keep the open side of a garden towards its own house, including side lots.
      yard.propAngle = Math.atan2(dx, -dy);
      yard.concealment = yard.yard === 'orchard' ? .18 : .08;
      const urbanPlot = inCore(settlementAt(x + .5, y + .5), x, y);
      if (!urbanPlot && deterministic(x + 2, y) > .45) {
        placeProp(xx + dx, yy + dy, house.buildingKind === 'barn' ? 'hay' : 'stone_wall', house.propAngle ?? 0);
      }
      break;
    }
  }

  // Keep the timber stacks on either side of the northern approach to
  // Leipalingis fixed. Rerolling these after a village edit changes the
  // turn off the bridge onto the farm lane for the entire convoy.
  if (designed) {
    placeProp(224, 124, 'logs', .84);
    placeProp(231, 130, 'logs', 2.56);
  }
  // Forest edges, field boundaries and road pull-offs supply intermediate
  // fighting positions, with gaps for flanking and machinery.
  for (let y = 3; y < MAP_ROWS - 3; y++) for (let x = 3; x < MAP_COLS - 3; x++) {
    if (!free(x, y)) continue;
    const forestEdge = grid[y - 1][x].type === 'forest' || grid[y + 1][x].type === 'forest';
    const roadEdge = grid[y][x - 2].roadName || grid[y][x + 2].roadName;
    if (designed) {
      // Designed map: a few log piles at wood edges and the odd field stone; hay stays by the barns.
      if (forestEdge && rand() < 0.025) placeProp(x, y, 'logs', rand() * Math.PI);
      else if (!roadEdge && deterministic(x + 431, y + 919) < .0025) placeProp(x, y, 'boulder', deterministic(x, y + 55) * Math.PI);
      continue;
    }
    if (forestEdge && rand() < 0.15) placeProp(x, y, 'logs', rand() * Math.PI);
    else if (roadEdge && rand() < 0.07) {
      placeProp(x, y, rand() < 0.4 ? 'wreck' : 'barricade', Math.PI / 2);
    } else if (!designed && (x % 18 === 0 || y % 16 === 0) && rand() < 0.28) {
      if (rand() < 0.5) set(grid, x, y, 'hedgerow'); else placeProp(x, y, 'hay', 0);
    } else if (deterministic(x + 431, y + 919) < .009) {
      placeProp(x, y, deterministic(x + 88, y) < .5 ? 'boulder' : 'scrub', deterministic(x, y + 55) * Math.PI);
    }
  }

  // Staging clearings belong on outskirts. Protect all settlement centres.
  for (const a of Object.values(STAGING_AREAS)) {
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const c = grid[a.y + dy]?.[a.x + dx];
      if (c && !c.roadName && c.type !== 'water' && !settlementAt(a.x + dx, a.y + dy)) set(grid, a.x + dx, a.y + dy, 'open');
    }
  }
  const L = LEIPALINGIS_ANCHORS.leipalingis;
  for (const [dx, dy] of [[-4, -18], [4, -18], [-4, 18], [4, 18], [-18, -3], [-18, 3], [18, -3], [18, 3]]) {
    const ox = Math.round(dx * GEOGRAPHIC_SCALE), oy = Math.round(dy * GEOGRAPHIC_SCALE);
    let dug = false;
    for (let r = 0; r <= 4 && !dug; r++) {
      for (let sy = -r; sy <= r && !dug; sy++) for (let sx = -r; sx <= r && !dug; sx++) {
        if (!free(L.x + ox + sx, L.y + oy + sy)) continue;
        for (let d = -1; d <= 1; d++) if (free(L.x + ox + sx + d, L.y + oy + sy)) {
          set(grid, L.x + ox + sx + d, L.y + oy + sy, 'trench');
        }
        dug = true;
      }
    }
  }

  // Scenery border: rendered like the rest of the map, but out of bounds for
  // every unit, so the board edge never sits next to the fighting.
  const [x0, y0, x1, y1] = PLAYABLE_CELLS;
  for (let y = 0; y < MAP_ROWS; y++) for (let x = 0; x < MAP_COLS; x++) {
    if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
    const c = grid[y][x];
    c.blocksMovement = true; c.vehicleImpassable = true;
    c.prop = undefined; c.yard = undefined;
  }

  if (designed) {
    // Hills: elevation from the designed height map (water stays at 0).
    for (let y = 0; y < MAP_ROWS; y++) for (let x = 0; x < MAP_COLS; x++) {
      const c = grid[y][x];
      if (c.type !== 'water') c.elevation = 1 + mapHeightAt(x + .5, y + .5);
    }
    // Water sits just below its shore, not at the bottom of a pit: one flat level
    // per lake (a little under its lower banks); the river follows its banks.
    const seen = new Uint8Array(MAP_COLS * MAP_ROWS);
    const N4: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let sy = 0; sy < MAP_ROWS; sy++) for (let sx = 0; sx < MAP_COLS; sx++) {
      if (grid[sy][sx].type !== 'water' || seen[sy * MAP_COLS + sx]) continue;
      const cells: [number, number][] = [], queue: [number, number][] = [[sx, sy]];
      seen[sy * MAP_COLS + sx] = 1;
      while (queue.length) {
        const [x, y] = queue.pop()!; cells.push([x, y]);
        for (const [dx, dy] of N4) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= MAP_COLS || ny >= MAP_ROWS || seen[ny * MAP_COLS + nx] || grid[ny][nx].type !== 'water') continue;
          seen[ny * MAP_COLS + nx] = 1; queue.push([nx, ny]);
        }
      }
      const isRiver = cells.some(([x, y]) => x <= 0 || y <= 0 || x >= MAP_COLS - 1 || y >= MAP_ROWS - 1);
      if (!isRiver) {
        const shore: number[] = [];
        for (const [x, y] of cells) for (const [dx, dy] of N4) {
          const n = grid[y + dy]?.[x + dx];
          if (n && n.type !== 'water') shore.push(n.elevation);
        }
        shore.sort((a, b) => a - b);
        const level = (shore.length ? shore[Math.floor(shore.length * .4)] : 1) - WATER_BELOW_SHORE;
        for (const [x, y] of cells) grid[y][x].elevation = level;
      } else {
        const level = new Map<number, number>();
        for (const [x, y] of cells) {
          const banks: number[] = [];
          for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
            const n = grid[y + dy]?.[x + dx];
            if (n && n.type !== 'water' && !n.blocksMovement) banks.push(n.elevation);
          }
          banks.sort((a, b) => a - b);
          if (banks.length) level.set(y * MAP_COLS + x, banks[Math.floor(banks.length * .35)] - WATER_BELOW_SHORE);
        }
        const known = [...level.values()], fallback = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
        for (const [x, y] of cells) if (!level.has(y * MAP_COLS + x)) level.set(y * MAP_COLS + x, fallback);
        for (let pass = 0; pass < 3; pass++) for (const [x, y] of cells) {
          let sum = level.get(y * MAP_COLS + x)!, n = 1;
          for (const [dx, dy] of N4) { const v = level.get((y + dy) * MAP_COLS + x + dx); if (v !== undefined) { sum += v; n++; } }
          level.set(y * MAP_COLS + x, sum / n);
        }
        for (const [x, y] of cells) grid[y][x].elevation = level.get(y * MAP_COLS + x)!;
      }
    }
    // Wood edges are the best fighting positions: trunks for cover, undergrowth
    // for concealment, open ground in front. Deep woods hide well but slow you.
    for (let y = 1; y < MAP_ROWS - 1; y++) for (let x = 1; x < MAP_COLS - 1; x++) {
      const c = grid[y][x];
      if (c.type !== 'forest') continue;
      const edge = [grid[y - 1][x], grid[y + 1][x], grid[y][x - 1], grid[y][x + 1]].some(n => n.type !== 'forest');
      if (edge) { c.coverBonus = .38; c.concealment = .52; }
      else { c.coverBonus = .25; c.concealment = .45; }
    }
  }
}
