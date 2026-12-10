import { MAP_COLS, MAP_ROWS } from '../game/constants';

/** How close (cells) to the map's edge a road's end counts as leaving the map. */
const EDGE_TOLERANCE = .05;
/**
 * The length of road (cells) its heading at an end is taken over: the last segment can be a fraction of a cell, and a longer
 * stretch would give the chord of a bend, not the way the road is running where it leaves the map.
 */
const HEADING_SPAN = 1.5;

export interface RoadExit {
  /** Whether it is the road's first point that lies on the edge (else its last). */
  atStart: boolean;
  /** Where the road meets the map's edge. */
  point: [number, number];
  /** The way the road runs on out of the map: a unit vector. */
  dir: [number, number];
  /** The edge's outward normal: a unit vector. */
  normal: [number, number];
}

/**
 * The ends of a road that lie on the edge of the map (the map's roads are clipped there, so they leave the map and
 * carry on), with the way each runs on. In a corner the edge it leaves across is the one it points at.
 */
export function roadExits(points: ReadonlyArray<ReadonlyArray<number>>, w = MAP_COLS, h = MAP_ROWS): RoadExit[] {
  const exits: RoadExit[] = [], n = points.length;
  if (n < 2) return exits;
  for (const atStart of [true, false]) {
    const p = atStart ? points[0] : points[n - 1];
    const normals: Array<[number, number]> = [];
    if (p[0] <= EDGE_TOLERANCE) normals.push([-1, 0]);
    if (p[0] >= w - EDGE_TOLERANCE) normals.push([1, 0]);
    if (p[1] <= EDGE_TOLERANCE) normals.push([0, -1]);
    if (p[1] >= h - EDGE_TOLERANCE) normals.push([0, 1]);
    if (!normals.length) continue;
    // The heading: from HEADING_SPAN cells back along the road (or its far end, on a shorter road) to the edge.
    let q: ReadonlyArray<number> = p, walked = 0;
    for (let k = 1; k < n && walked < HEADING_SPAN; k++) {
      const b = atStart ? points[k] : points[n - 1 - k];
      const seg = Math.hypot(b[0] - q[0], b[1] - q[1]);
      if (walked + seg >= HEADING_SPAN) {
        const t = (HEADING_SPAN - walked) / seg;
        q = [q[0] + (b[0] - q[0]) * t, q[1] + (b[1] - q[1]) * t];
        walked = HEADING_SPAN;
      } else { walked += seg; q = b; }
    }
    const length = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (length < 1e-6) continue;
    const dir: [number, number] = [(p[0] - q[0]) / length, (p[1] - q[1]) / length];
    const along = (c: [number, number]) => c[0] * dir[0] + c[1] * dir[1];
    exits.push({ atStart, point: [p[0], p[1]], dir, normal: normals.reduce((best, c) => along(c) > along(best) ? c : best) });
  }
  return exits;
}
