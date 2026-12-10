import * as THREE from 'three';
import type { TerrainCell } from '../game/types';
import { LEIPALINGIS_ROADS, type MapRoad } from '../game/maps/leipalingis';
import { roadExits } from './roadExits';
import { ROAD_E_MAX, roadDashEnd, roadHalfWidth, roadKind } from './roadMaterial';
import { roadRank } from './roadRules';
import { outerHeight, outerLand, surfaceSampler, type OuterLand } from './outerGround';

/**
 * The roads that leave the map carry on across the countryside beyond it. Each road the map clips at its edge runs
 * on straight, the way it was heading, as a strip laid over the outer ground (drawn by the ground's own road
 * surface: the same asphalt, lines, gravel and ruts as on the board, with the centre line's dashes in step), main
 * roads far out into the haze, village streets and farm tracks a short way before they fade out into the fields.
 */

/**
 * How each kind of road carries on beyond the edge: how far (cells), how much of its far end fades out, and what it
 * turns into on the way (a village street becomes a country lane and then a farm track, `kind` and `hw` as its
 * road data has them, between `from` and `to` cells out).
 */
function runOf(road: MapRoad) {
  const c = road.class;
  if (c.startsWith('primary')) return { length: 400, fade: 60 };
  if (c.startsWith('secondary')) return { length: 300, fade: 60 };
  if (c.startsWith('tertiary')) return { length: 200, fade: 50 };
  if (c === 'unclassified') return { length: 150, fade: 40 };
  if (c === 'residential') return { length: 30, fade: 5, becomes: { kind: 1, hw: .19, from: 4, to: 22 } };
  return { length: 10, fade: 4 }; // farm and forest tracks
}

/** A road must head this far out across the edge to carry on (the cosine of its angle to the edge's normal). */
const MIN_OUTWARD = .25;
/** Two roads' centre lines keep this far apart (cells), beyond their own half widths, or the lesser one stops short. */
const CLEARANCE = .3;
/** Nearer than this (cells) to the edge, roads leaving side by side are left to lie as the map has them. */
const GRACE = 2;
/** A road shorter than this (cells) once stopped short is dropped. */
const MIN_RUN = 3;

export interface RoadExtension {
  /** The road (its index among the map's roads) and which end of it leaves the map. */
  road: number;
  atStart: boolean;
  /** Where it meets the edge, the way it runs on (unit vector) and the edge's outward normal. */
  from: [number, number];
  dir: [number, number];
  normal: [number, number];
  /** How far it runs on (cells), and over how much of that, at its far end, it fades out. */
  length: number;
  fade: number;
  /** Its half width (cells) and kind, as the road data has them, and what they turn into out along it (the same, mostly). */
  hw: number;
  kind: number;
  turn: { kind: number; hw: number; from: number; to: number };
  /** The centre line's dash rhythm where it leaves the map (the distance along the road) and how it grows going out. */
  s: number;
  sStep: number;
}

/** The first distance (cells) along `e`, from GRACE on, at which it comes within `reach` of `f`'s centre line. */
function firstWithin(e: RoadExtension, f: RoadExtension, reach: number): number | null {
  // (Most pairs lie far apart: their bounding boxes say so at once.)
  for (const axis of [0, 1]) {
    const e0 = e.from[axis], e1 = e.from[axis] + e.dir[axis] * e.length, f0 = f.from[axis], f1 = f.from[axis] + f.dir[axis] * f.length;
    if (Math.min(e0, e1) > Math.max(f0, f1) + reach || Math.max(e0, e1) < Math.min(f0, f1) - reach) return null;
  }
  for (let t = GRACE; t <= e.length; t += .5) {
    const px = e.from[0] + e.dir[0] * t - f.from[0], pz = e.from[1] + e.dir[1] * t - f.from[1];
    const along = Math.max(0, Math.min(f.length, px * f.dir[0] + pz * f.dir[1]));
    if (Math.hypot(px - f.dir[0] * along, pz - f.dir[1] * along) < reach) return t;
  }
  return null;
}

/** Every road that leaves the map and carries on, in the order they rank: where two meet, the lesser stops short. */
export function planOuterRoads(): RoadExtension[] {
  const all: RoadExtension[] = [];
  LEIPALINGIS_ROADS.forEach((road, index) => {
    for (const exit of roadExits(road.points)) {
      if (exit.dir[0] * exit.normal[0] + exit.dir[1] * exit.normal[1] < MIN_OUTWARD) continue;
      const dash = roadDashEnd(index, exit.atStart) ?? { s: 0, step: 1 };
      const { length, fade, becomes } = runOf(road) as { length: number; fade: number; becomes?: RoadExtension['turn'] };
      const hw = roadHalfWidth(road), kind = roadKind(road);
      all.push({
        road: index, atStart: exit.atStart, from: exit.point, dir: exit.dir, normal: exit.normal,
        length, fade, hw, kind, turn: becomes ?? { kind, hw, from: 0, to: 1 }, s: dash.s, sStep: dash.step,
      });
    }
  });
  all.sort((a, b) => roadRank(LEIPALINGIS_ROADS[b.road]) - roadRank(LEIPALINGIS_ROADS[a.road]) || a.road - b.road);
  const kept: RoadExtension[] = [];
  for (const e of all) {
    for (const f of kept) {
      const t = firstWithin(e, f, e.hw + f.hw + CLEARANCE);
      if (t !== null) e.length = Math.min(e.length, t - .5);
    }
    e.fade = Math.min(e.fade, e.length * .5);
    if (e.length >= MIN_RUN) kept.push(e);
  }
  return kept;
}

/** How high (scene units) a road lies over the ground's own surface: a few centimetres, and drawn nearer besides. */
const LIFT = .015;
/** The spacing (cells) of the strip's rows at a distance (cells) from the edge: finer near, as the ground's own mesh is. */
const spacing = (t: number) => t < 24 ? 1 : t < 64 ? 2 : 4;

/**
 * The extensions as one strip mesh laid on the ground beyond the board, for the landscape material's road
 * mode (`roads: 'ribbon'`). Each strip starts on the map's edge, cut by it, and lies on the ground mesh's own
 * triangles; it carries what the road surface needs per vertex: `roadA` (distance across the road, its half
 * width, its kind, distance along it), `roadF` (how much of it shows: it fades out at its far end), and the
 * ground's soil and tint beneath it, for its verges and the grass between the ruts of a track.
 */
export function buildOuterRoads(terrain: TerrainCell[][], ground: THREE.BufferGeometry, plan: RoadExtension[] = planOuterRoads()): THREE.BufferGeometry | null {
  if (!plan.length) return null;
  const surface = surfaceSampler(ground);
  const position: number[] = [], uv: number[] = [], color: number[] = [], splat: number[] = [], roadA: number[] = [], roadF: number[] = [], index: number[] = [];
  const land: OuterLand = { rgb: [0, 0, 0], a: [0, 0, 0] };
  for (const e of plan) {
    const left: [number, number] = [-e.dir[1], e.dir[0]], half = Math.max(e.hw, e.turn.hw) + ROAD_E_MAX;
    const alongNormal = e.dir[0] * e.normal[0] + e.dir[1] * e.normal[1], leftNormal = left[0] * e.normal[0] + left[1] * e.normal[1];
    // Where each side of the strip meets the edge (a distance along the road: negative behind the point where the centre line does).
    const start = (side: number) => -side * half * leftNormal / alongNormal;
    const rows: Array<[number, number]> = [[start(1), start(-1)]];
    const first = Math.max(start(1), start(-1)) + .3;
    for (let t = 0; t < e.length;) {
      t += spacing(t);
      if (t > first && t < e.length - .01) rows.push([t, t]);
    }
    rows.push([e.length, e.length]);
    const base = position.length / 3;
    for (const [tl, tr] of rows) for (const [t, side] of [[tl, 1], [tr, -1]] as const) {
      const x = e.from[0] + e.dir[0] * t + left[0] * side * half, z = e.from[1] + e.dir[1] * t + left[1] * side * half;
      const h = surface(x, z);
      position.push(x, (Number.isNaN(h) ? outerHeight(terrain, x, z) : h) + LIFT, z);
      uv.push(x, z);
      outerLand(terrain, x, z, land);
      color.push(...land.rgb); splat.push(...land.a);
      // What the road has turned into by here (a street into a farm track).
      const turned = Math.max(0, Math.min(1, (t - e.turn.from) / Math.max(e.turn.to - e.turn.from, 1e-6))), k = turned * turned * (3 - 2 * turned);
      roadA.push(side * half, e.hw + (e.turn.hw - e.hw) * k, e.kind + (e.turn.kind - e.kind) * k, e.s + e.sStep * t);
      const f = Math.max(0, Math.min(1, (t - (e.length - e.fade)) / Math.max(e.fade, 1e-6)));
      roadF.push(1 - f * f * (3 - 2 * f));
    }
    for (let r = 0; r + 1 < rows.length; r++) {
      const a = base + r * 2, b = a + 1, c = a + 2, d = a + 3;
      // Two triangles a-c-b and b-c-d, wound to face up whichever way the strip runs.
      for (const [i, j, k] of [[a, c, b], [b, c, d]]) {
        const cross = (position[j * 3] - position[i * 3]) * (position[k * 3 + 2] - position[i * 3 + 2]) - (position[j * 3 + 2] - position[i * 3 + 2]) * (position[k * 3] - position[i * 3]);
        if (cross < 0) index.push(i, j, k); else if (cross > 0) index.push(i, k, j);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setAttribute('splatA', new THREE.Float32BufferAttribute(splat, 3));
  geo.setAttribute('splatB', new THREE.Float32BufferAttribute(new Array(splat.length).fill(0), 3));
  geo.setAttribute('roadA', new THREE.Float32BufferAttribute(roadA, 4));
  geo.setAttribute('roadF', new THREE.Float32BufferAttribute(roadF, 1));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
