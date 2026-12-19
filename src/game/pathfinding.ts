import { TerrainCell, Position, UnitType } from './types';
import { CELL_SIZE, MAP_COLS, MAP_ROWS } from './constants';
import { isPassable, isWorldFootprintPassable, crossesRailing, deckGate, deckUnder, deckLane, railings, spanAxis, spanCoords, walkableAt, type BridgeSpan } from './terrain';

/** Searches run synchronously. Reuse heap entries and parent indices across
 * paths instead of allocating a linked object for every visited cell. */
class MinHeap {
  private cells: number[] = [];
  private scores: number[] = [];
  private costs: number[] = [];
  length = 0;
  poppedCost = 0;

  private copy(to: number, from: number) {
    this.cells[to] = this.cells[from];
    this.scores[to] = this.scores[from];
    this.costs[to] = this.costs[from];
  }

  push(cell: number, cost: number, score: number) {
    let i = this.length++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.scores[parent] <= score) break;
      this.copy(i, parent);
      i = parent;
    }
    this.cells[i] = cell;
    this.scores[i] = score;
    this.costs[i] = cost;
  }

  pop() {
    const root = this.cells[0], last = --this.length;
    this.poppedCost = this.costs[0];
    let i = 0;
    while (2 * i + 1 < last) {
      const left = 2 * i + 1, right = left + 1;
      const child = right < last && this.scores[right] < this.scores[left] ? right : left;
      if (this.scores[child] >= this.scores[last]) break;
      this.copy(i, child);
      i = child;
    }
    this.copy(i, last);
    return root;
  }
}

function cellPassable(terrain: TerrainCell[][], gx: number, gy: number, vehicle: boolean, heli: boolean): boolean {
  if (gx < 0 || gx >= MAP_COLS || gy < 0 || gy >= MAP_ROWS) return false;
  return isPassable(terrain[gy][gx], vehicle, heli);
}

/** A diagonal step between two cells that runs on a bridge deck (one of them a deck cell). */
function deckLink(terrain: TerrainCell[][], ax: number, ay: number, bx: number, by: number): boolean {
  if (!terrain[ay]?.[ax]?.bridge && !terrain[by]?.[bx]?.bridge) return false;
  const x = (ax + bx + 1) / 2 * CELL_SIZE, y = (ay + by + 1) / 2 * CELL_SIZE;
  return !!deckUnder(terrain, x, y, .2);
}

function moveCost(cell: TerrainCell): number {
  return Math.max(0.4, cell.movementCost / cell.traction);
}

const NEIGH = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

const sideMasks = [0, 0, 0, 0, 5, 9, 6, 10]; // East/west, south/north bits beside each diagonal.
const count = MAP_COLS * MAP_ROWS;
const heap = new MinHeap();
const parentCell = new Int32Array(count);
const estimates = new Float64Array(count);
function estimate(dx: number, dy: number) {
  const key = Math.abs(dy) * MAP_COLS + Math.abs(dx);
  return estimates[key] || (estimates[key] = Math.hypot(dx, dy) * .4);
}

/** Directions available for a particular footprint, including diagonal and bridge rules. */
function exits(terrain: TerrainCell[][], x: number, y: number, vehicle: boolean, bridgeRules: boolean) {
  let available = 0, allowed = 0;
  const here = terrain[y][x];
  for (let i = 0; i < NEIGH.length; i++) {
    const nx = x + NEIGH[i][0], ny = y + NEIGH[i][1];
    if (!cellPassable(terrain, nx, ny, vehicle, false)) continue;
    available |= 1 << i;
    const sides = sideMasks[i];
    // At a skewed crossing both side cells can be water while the deck carries the diagonal.
    if ((available & sides) !== sides && ((available & sides) !== 0 || !deckLink(terrain, x, y, nx, ny))) continue;
    if (bridgeRules) {
      const cell = terrain[ny][nx];
      if (here.bridge !== cell.bridge) {
        if ((cell.bridge && !deckGate(terrain, x, y, nx, ny)) || (here.bridge && !deckGate(terrain, nx, ny, x, y))) continue;
      } else if (!cell.bridge && crossesRailing(terrain, (x + .5) * CELL_SIZE, (y + .5) * CELL_SIZE,
          (nx + .5) * CELL_SIZE, (ny + .5) * CELL_SIZE)) continue;
    }
    allowed |= 1 << i;
  }
  return allowed;
}

/** One synchronous order can share terrain checks between many A* searches.
 * Each new order gets a fresh stamp so changes such as a dug trench take effect immediately. */
const walking = new Uint32Array(count), driving = new Uint32Array(count);
let batchId = 0;
export function beginRouteBatch(terrain: TerrainCell[][]) {
  if (++batchId > 0xffffff) { walking.fill(0); driving.fill(0); batchId = 1; }
  return { terrain, stamp: batchId << 8 };
}
export type RouteBatch = ReturnType<typeof beginRouteBatch>;

// Reuse indexed search storage across orders. A generation stamp avoids
// clearing 140,800 entries or allocating a Map for every selected unit.
const searchCost = new Float64Array(MAP_COLS * MAP_ROWS);
const searchStamp = new Uint32Array(MAP_COLS * MAP_ROWS);
let searchGeneration = 0;

/**
 * The ground nearest to `goal` that a unit of this type can actually reach
 * from `start` (a flood over its passable cells), or null. For a destination
 * it cannot get to at all, such as a tank sent into a wood or a clearing
 * ringed by trees: it drives as close as it can instead of staying behind.
 */
export function closestReachable(terrain: TerrainCell[][], start: Position, goal: Position, type: UnitType, taken?: Set<number>, maxCells = 40000): Position | null {
  if (type === 'helicopter') return { ...goal };
  const vehicle = type === 'tank' || type === 'apc';
  const sx = Math.floor(start.x / CELL_SIZE), sy = Math.floor(start.y / CELL_SIZE);
  if (sx < 0 || sy < 0 || sx >= MAP_COLS || sy >= MAP_ROWS) return null;
  const gx = goal.x / CELL_SIZE - .5, gy = goal.y / CELL_SIZE - .5;
  searchGeneration = (searchGeneration + 1) >>> 0;
  if (!searchGeneration) { searchStamp.fill(0); searchGeneration = 1; }
  const generation = searchGeneration;
  const from = sy * MAP_COLS + sx;
  const queue = new Int32Array(Math.min(count, maxCells + 8)), steps = new Int32Array(queue.length);
  // Nearest to the goal, with a little weight on the drive there: of two
  // edges about as close, the one on this side, not the far side of a wood.
  const score = (x: number, y: number, n: number) => Math.hypot(x - gx, y - gy) + n * .3;
  let head = 0, tail = 0, best = from, bestScore = score(sx, sy, 0);
  queue[tail++] = from; searchStamp[from] = generation;
  while (head < tail && tail < queue.length - 8) {
    const at = head++, cur = queue[at], x = cur % MAP_COLS, y = (cur / MAP_COLS) | 0;
    const sc = score(x, y, steps[at]);
    if (sc < bestScore && !taken?.has(cur)) { bestScore = sc; best = cur; }
    const mask = exits(terrain, x, y, vehicle, true);
    for (let i = 0; i < NEIGH.length; i++) {
      if (!(mask & (1 << i))) continue;
      const k = (y + NEIGH[i][1]) * MAP_COLS + x + NEIGH[i][0];
      if (searchStamp[k] === generation) continue;
      searchStamp[k] = generation; steps[tail] = steps[at] + 1; queue[tail++] = k;
    }
  }
  if (best === from) return null;
  taken?.add(best);
  return { x: (best % MAP_COLS + .5) * CELL_SIZE, y: (Math.floor(best / MAP_COLS) + .5) * CELL_SIZE };
}

/** A* over terrain grid. Returns smoothed list of world-space waypoints (excluding start). */
export function findPath(
  terrain: TerrainCell[][],
  start: Position,
  goal: Position,
  type: UnitType,
  /** Rule M14 for a unit setting off: onto and off bridge decks only at their ends, never through a railing. */
  bridgeRules = false,
  batch?: RouteBatch,
): Position[] {
  const heli = type === 'helicopter';
  if (heli) return [{ x: goal.x, y: goal.y }];

  const vehicle = type === 'tank' || type === 'apc';
  const sx = Math.floor(start.x / CELL_SIZE);
  const sy = Math.floor(start.y / CELL_SIZE);
  let gx = Math.floor(goal.x / CELL_SIZE);
  let gy = Math.floor(goal.y / CELL_SIZE);
  let snapped = false;

  // Snap goal to nearest passable cell if blocked
  if (!cellPassable(terrain, gx, gy, vehicle, heli)) {
    let best: { x: number; y: number; d: number } | null = null;
    for (let r = 1; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const nx = gx + dx, ny = gy + dy;
          if (cellPassable(terrain, nx, ny, vehicle, heli)) {
            const d = dx * dx + dy * dy;
            if (!best || d < best.d) best = { x: nx, y: ny, d };
          }
        }
      }
      if (best) break;
    }
    if (!best) return [];
    gx = best.x; gy = best.y;
    snapped = true;
  }

  const destination = snapped ? { x: (gx + 0.5) * CELL_SIZE, y: (gy + 0.5) * CELL_SIZE } : goal;
  if (sx === gx && sy === gy) return [{ ...destination }];

  if (sx < 0 || sy < 0 || sx >= MAP_COLS || sy >= MAP_ROWS) return [];
  heap.length = 0;
  searchGeneration = (searchGeneration + 1) >>> 0;
  if (!searchGeneration) { searchStamp.fill(0); searchGeneration = 1; }
  const generation = searchGeneration;
  const from = sy * MAP_COLS + sx, end = gy * MAP_COLS + gx;
  const cache = vehicle ? driving : walking;
  const stamp = bridgeRules && batch?.terrain === terrain ? batch.stamp : 0;
  heap.push(from, 0, estimate(gx - sx, gy - sy));
  searchStamp[from] = generation; searchCost[from] = 0;

  let reached = false, iterations = 0;
  while (heap.length && iterations < count) {
    const cur = heap.pop();
    if (searchCost[cur] < heap.poppedCost) continue;
    iterations++;
    if (cur === end) { reached = true; break; }
    const x = cur % MAP_COLS, y = (cur / MAP_COLS) | 0;
    let mask: number;
    if (stamp && (cache[cur] & ~255) === stamp) mask = cache[cur] & 255;
    else {
      mask = exits(terrain, x, y, vehicle, bridgeRules);
      if (stamp) cache[cur] = stamp | mask;
    }
    for (let i = 0; i < NEIGH.length; i++) {
      if (!(mask & (1 << i))) continue;
      const nx = x + NEIGH[i][0], ny = y + NEIGH[i][1], k = ny * MAP_COLS + nx;
      const ng = heap.poppedCost + NEIGH[i][2] * moveCost(terrain[ny][nx]);
      if (searchStamp[k] === generation && searchCost[k] <= ng) continue;
      searchStamp[k] = generation; searchCost[k] = ng;
      parentCell[k] = cur;
      heap.push(k, ng, ng + estimate(gx - nx, gy - ny));
    }
  }
  if (!reached) return [];
  const worldPath: Position[] = [];
  for (let i = end; i !== from; i = parentCell[i]) {
    worldPath.push({x: (i % MAP_COLS + .5) * CELL_SIZE, y: (Math.floor(i / MAP_COLS) + .5) * CELL_SIZE});
  }
  // Include the start cell centre in the cost and lookahead used by smoothPath.
  worldPath.push({x: (sx + .5) * CELL_SIZE, y: (sy + .5) * CELL_SIZE});
  worldPath.reverse();

  // Use exact goal at end
  if (worldPath.length > 0) worldPath[worldPath.length - 1] = { ...destination };

  // String-pull / smooth: drop intermediate points where straight LOS is clear
  return smoothPath(terrain, start, worldPath, vehicle, heli, bridgeRules);
}

/**
 * Rule M14: a route over a bridge runs straight along the deck, from a point
 * on the road just before one end to a point just past the other, instead of
 * cutting across its deck cells (the deck is narrower than its cells: the
 * rest is the river). Routes that only touch a deck cell are left alone.
 */
export function alignBridgeCrossings(terrain: TerrainCell[][], start: Position, path: Position[], vehicle: boolean): Position[] {
  if (!path.length) return path;
  const points = [start, ...path];
  // Sample the route; note each run of samples over one span's deck cells.
  const samples: { x: number; y: number; seg: number; span?: BridgeSpan }[] = [];
  for (let s = 0; s < points.length - 1; s++) {
    const p = points[s], q = points[s + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (CELL_SIZE * .25)));
    for (let k = s ? 1 : 0; k <= n; k++) {
      const x = p.x + (q.x - p.x) * k / n, y = p.y + (q.y - p.y) * k / n;
      samples.push({ x, y, seg: s, span: terrain[Math.floor(y / CELL_SIZE)]?.[Math.floor(x / CELL_SIZE)]?.bridge });
    }
  }
  const cuts: { from: number; to: number; entry: Position; exit: Position; onDeck: boolean; span: BridgeSpan; forward: boolean }[] = [];
  for (let i = 0; i < samples.length; i++) {
    const span = samples[i].span;
    if (!span) continue;
    let j = i;
    while (j + 1 < samples.length && samples[j + 1].span === span) j++;
    // A route that starts on the deck (a unit re-planning half way over) only needs its way off.
    const onDeck = i === 0, before = onDeck ? samples[0] : samples[i - 1], after = samples[j + 1];
    i = j;
    if (!after) continue;
    // A crossing comes in at one end and leaves by the other.
    const { L } = spanAxis(span);
    const b0 = spanCoords(span, before.x, before.y).along, a1 = spanCoords(span, after.x, after.y).along;
    if (onDeck ? !(a1 < 0 || a1 > L) : !((b0 < L * .5 && a1 > L * .5) || (b0 > L * .5 && a1 < L * .5))) continue;
    const { ax, ay, ux, uy } = spanAxis(span);
    const end = (t: number, out: number) => {
      // A little way out along the axis onto the road, or the end itself where that is blocked.
      for (const o of [out, out * .5, 0]) {
        const at = { x: (ax + ux * (t + Math.sign(t - L / 2) * o)) * CELL_SIZE, y: (ay + uy * (t + Math.sign(t - L / 2) * o)) * CELL_SIZE };
        if (walkableAt(terrain, at.x, at.y, vehicle)) return at;
      }
      return { x: (ax + ux * t) * CELL_SIZE, y: (ay + uy * t) * CELL_SIZE };
    };
    const forward = b0 < a1;
    cuts.push({ from: onDeck ? 0 : before.seg, to: after.seg, entry: end(forward ? 0 : L, .7), exit: end(forward ? L : 0, .7), onDeck, span, forward });
  }
  if (!cuts.length) return path.map(p => ontoDeck(terrain, p));
  // Rebuild: waypoints up to each crossing, its entry and exit, then the rest.
  const out: Position[] = [];
  let next = 1;
  for (const cut of cuts) {
    for (; next <= cut.from; next++) out.push(points[next]);
    const dirX = cut.exit.x - cut.entry.x, dirY = cut.exit.y - cut.entry.y;
    if (!cut.onDeck) {
      // Every crossing starts at the gate: on the road in line with the deck,
      // in front of its end (where a column lines up in single file). Route
      // points close before it are dropped, so the unit drives straight for the
      // gate instead of to a grid cell beside the deck end; only a unit beside
      // the railings first goes round their end.
      const rail = railings(cut.span), axis = spanAxis(cut.span), gate = cut.entry;
      const gateAt = spanCoords(cut.span, gate.x, gate.y).along;
      while (out.length && Math.hypot(out[out.length - 1].x - gate.x, out[out.length - 1].y - gate.y) < CELL_SIZE * 1.3) out.pop();
      const prev = out[out.length - 1] ?? start, at = spanCoords(cut.span, prev.x, prev.y);
      const inLine = Math.abs(at.across) <= rail.offset - .05;
      const pastGate = cut.forward ? at.along >= gateAt : at.along <= gateAt;
      if (!inLine && at.along > rail.from - .1 && at.along < rail.to + .1) {
        const along = cut.forward ? rail.from - .6 : rail.to + .6, side = Math.sign(at.across) * Math.max(Math.abs(at.across), rail.offset + .45);
        const round = { x: (axis.ax + axis.ux * along - axis.uy * side) * CELL_SIZE, y: (axis.ay + axis.uy * along + axis.ux * side) * CELL_SIZE };
        if (walkableAt(terrain, round.x, round.y, vehicle)) out.push(round);
      }
      if (!(inLine && pastGate)) out.push(gate);
    }
    out.push(cut.exit);
    next = Math.max(next, cut.to + 1);
    // Nor back to a route point the exit already lies beyond.
    while (next < points.length - 1 && (points[next].x - cut.exit.x) * dirX + (points[next].y - cut.exit.y) * dirY < 0) next++;
  }
  for (; next < points.length; next++) out.push(points[next]);
  return out.map(p => ontoDeck(terrain, p));
}
/** A route point on the river part of a deck cell, moved onto the deck's centre line. */
function ontoDeck(terrain: TerrainCell[][], p: Position): Position {
  const span = terrain[Math.floor(p.y / CELL_SIZE)]?.[Math.floor(p.x / CELL_SIZE)]?.bridge;
  if (!span || deckUnder(terrain, p.x, p.y)) return p;
  const { ax, ay, ux, uy, L } = spanAxis(span);
  const t = Math.max(0, Math.min(L, spanCoords(span, p.x, p.y).along));
  return { ...p, x: (ax + ux * t) * CELL_SIZE, y: (ay + uy * t) * CELL_SIZE };
}

function segmentCost(terrain: TerrainCell[][], a: Position, b: Position, vehicle: boolean, heli: boolean, bridgeRules = false): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(dist / (CELL_SIZE * 0.2)));
  let cost = 0;
  let px = Math.floor(a.x / CELL_SIZE), py = Math.floor(a.y / CELL_SIZE), lx = a.x, ly = a.y;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = a.x + dx * t, y = a.y + dy * t;
    const gx = Math.floor(x / CELL_SIZE), gy = Math.floor(y / CELL_SIZE);
    if (!cellPassable(terrain, gx, gy, vehicle, heli) ||
        (vehicle && !isWorldFootprintPassable(terrain, x, y, true))) return Infinity;
    // A shortcut may not pass through a bridge railing on the bank; over the
    // deck cells the crossing is laid along the deck afterwards.
    if (bridgeRules && !heli && !terrain[gy][gx].bridge && !terrain[Math.floor(ly / CELL_SIZE)]?.[Math.floor(lx / CELL_SIZE)]?.bridge &&
        crossesRailing(terrain, lx, ly, x, y)) return Infinity;
    lx = x; ly = y;
    // Sampling must not allow a diagonal to clip an impassable corner.
    if (gx !== px && gy !== py &&
        (!cellPassable(terrain, gx, py, vehicle, heli) || !cellPassable(terrain, px, gy, vehicle, heli))) return Infinity;
    cost += moveCost(terrain[gy][gx]) * dist / steps;
    px = gx; py = gy;
  }
  return cost;
}

/** May a unit take the next bend a little early? Never cut a corner through
 * blocked terrain or skip the gate or exit of a bridge. */
export function canRoundBend(terrain: TerrainCell[][], from: Position, bend: Position, to: Position, vehicle: boolean) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length > CELL_SIZE * 10) return false;
  const bridge = deckUnder(terrain, bend.x, bend.y, 1.6, 2);
  if (bridge) {
    // Points alongside the bank may lead directly to the entry gate, but never skip a gate.
    const side = spanCoords(bridge, bend.x, bend.y);
    const next = spanCoords(bridge, to.x, to.y);
    if (Math.abs(side.across) < deckLane(bridge) + .1 || (next.along > 0 && next.along < next.L)
        || length > CELL_SIZE * 2 || deckUnder(terrain, from.x, from.y)) return false;
  }
  if (crossesRailing(terrain, from.x, from.y, to.x, to.y)) return false;
  return Number.isFinite(segmentCost(terrain, from, to, vehicle, false, true));
}

function smoothPath(terrain: TerrainCell[][], start: Position, path: Position[], vehicle: boolean, heli: boolean, bridgeRules = false): Position[] {
  if (path.length <= 1) return path;
  const out: Position[] = [];
  let anchor: Position = start;
  // Compare travel time, not only obstacle clearance. Otherwise string-pulling
  // erases the road detour A* deliberately chose for its speed advantage.
  const prefix = [0];
  for (let k = 1; k < path.length; k++) {
    prefix[k] = prefix[k - 1] + segmentCost(terrain, path[k - 1], path[k], vehicle, heli, bridgeRules);
  }
  let i = 0;
  while (i < path.length) {
    // Bound shortcut work on long regional orders. Every original segment
    // still contributes to travel cost; this only limits smoothing lookahead.
    let j = Math.min(path.length - 1, i + 40);
    const entryCost = segmentCost(terrain, anchor, path[i], vehicle, heli, bridgeRules);
    while (j > i) {
      const direct = segmentCost(terrain, anchor, path[j], vehicle, heli, bridgeRules);
      const original = entryCost + prefix[j] - prefix[i];
      if (Number.isFinite(direct) && direct <= original * 1.015 + 0.01) break;
      j--;
    }
    out.push(path[j]);
    anchor = path[j];
    i = j + 1;
  }
  return out;
}
