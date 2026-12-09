import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { generateTerrain } from '../game/terrain';
import { MAP_COLS as W, MAP_ROWS as H } from '../game/constants';
import { LEIPALINGIS_ROADS } from '../game/maps/leipalingis';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import { roadExits } from '../scene3d/roadExits';
import { ROAD_E_MAX, ROAD_GUTTER, createRoadData, landscapeMaterial, roadDashEnd, roadHalfWidth, roadKind } from '../scene3d/roadMaterial';
import { buildOuterGround, surfaceSampler } from '../scene3d/outerGround';
import { buildOuterRoads, planOuterRoads } from '../scene3d/outerRoads';

// The ground textures paint a stand-in image on a canvas until theirs loads; jsdom has no 2D canvas.
beforeAll(() => {
  const noop: ProxyHandler<object> = { get: (_t, key) => (key === 'canvas' ? document.createElement('canvas') : () => undefined), set: () => true };
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, noop)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

const terrain = generateTerrain('leipalingis_region', 1917);
const plan = planOuterRoads();
const roadOf = (e: (typeof plan)[number]) => LEIPALINGIS_ROADS[e.road];

describe('where roads leave the map', () => {
  it('finds the ends of a road that lie on the map\'s edge, with the way each runs on and the edge it crosses', () => {
    const road = [[0, 10], [3, 10], [6, 12], [9, 14]];
    const west = roadExits(road);
    expect(west).toHaveLength(1);
    expect(west[0].atStart).toBe(true);
    expect(west[0].point).toEqual([0, 10]);
    expect(west[0].normal).toEqual([-1, 0]);
    // Its heading is that of the stretch nearest the edge, running out of the map.
    expect(west[0].dir[0]).toBeCloseTo(-1, 5);
    expect(west[0].dir[1]).toBeCloseTo(0, 5);
    // Both ends on edges: two exits; none for a road wholly inside.
    expect(roadExits([[0, 5], [10, 5], [W, 8]]).map(e => e.atStart)).toEqual([true, false]);
    expect(roadExits([[5, 5], [10, 5]])).toEqual([]);
  });

  it('takes the heading from the last stretch of road, not a chord over a bend, and copes with a last segment of nothing', () => {
    // North then east along the last cells: it leaves heading east.
    const bend = roadExits([[W - 6, 100], [W - 6, 90], [W - 2, 90], [W - .02, 90], [W, 90]]);
    expect(bend[0].dir[0]).toBeGreaterThan(.99);
    const stub = roadExits([[100, 40], [100.4, 20.05], [100.4, .04], [100.4, 0]]);
    expect(stub[0].normal).toEqual([0, -1]);
    expect(stub[0].dir[1]).toBeLessThan(-.99);
  });

  it('chooses the edge a road at a corner points at', () => {
    const corner = roadExits([[5, 5], [.02, 2], [0, 0]]);
    expect(corner).toHaveLength(1);
    expect(corner[0].normal[0] * corner[0].dir[0] + corner[0].normal[1] * corner[0].dir[1]).toBeGreaterThan(.5);
  });
});

describe('the roads carried on beyond the map', () => {
  it('carries on roads of every kind: main roads, country roads, village streets and farm tracks', () => {
    expect(plan.length).toBeGreaterThan(40);
    const classes = new Set(plan.map(e => roadOf(e).class));
    for (const c of ['primary', 'secondary', 'unclassified', 'residential', 'track']) expect(classes.has(c), c).toBe(true);
  });

  it('starts each at the very point its road leaves the map, heading out across the edge', () => {
    for (const e of plan) {
      const road = roadOf(e), end = e.atStart ? road.points[0] : road.points[road.points.length - 1];
      expect(e.from, `road ${e.road}`).toEqual(end);
      expect(e.dir[0] * e.normal[0] + e.dir[1] * e.normal[1], `road ${e.road}`).toBeGreaterThanOrEqual(.25);
      expect(Math.hypot(e.dir[0], e.dir[1])).toBeCloseTo(1, 6);
    }
  });

  it('keeps each road\'s width and kind as the board draws it, and its centre line\'s dashes in step', () => {
    for (const e of plan) {
      const road = roadOf(e), dash = roadDashEnd(e.road, e.atStart)!;
      expect(e.hw).toBe(roadHalfWidth(road));
      expect(e.kind).toBe(roadKind(road));
      expect(e.s).toBeCloseTo(dash.s, 9);
      expect(e.sStep).toBe(dash.step);
      expect(Math.abs(e.sStep)).toBe(1);
    }
  });

  it('runs main roads far out and farm tracks only a little way, and fades the far end of each', () => {
    const run = (cls: string) => Math.max(...plan.filter(e => roadOf(e).class.startsWith(cls)).map(e => e.length));
    expect(run('primary')).toBeGreaterThanOrEqual(300);
    expect(run('secondary')).toBeGreaterThan(run('residential'));
    expect(run('track')).toBeLessThanOrEqual(12);
    for (const e of plan) { expect(e.fade).toBeGreaterThan(0); expect(e.fade).toBeLessThanOrEqual(e.length * .5 + 1e-9); }
  });

  it('turns a village street into a lane and then a farm track going out', () => {
    const street = plan.filter(e => roadOf(e).class === 'residential');
    expect(street.length).toBeGreaterThan(5);
    for (const e of street) { expect(e.turn.kind).toBe(1); expect(e.turn.hw).toBeLessThan(e.hw); expect(e.turn.from).toBeLessThan(e.turn.to); }
    expect(Math.max(...street.map(e => e.length))).toBeGreaterThan(Math.max(...street.map(e => e.turn.to)));
    // Other roads keep what they are.
    for (const e of plan.filter(e => roadOf(e).class !== 'residential')) { expect(e.turn.kind).toBe(e.kind); expect(e.turn.hw).toBe(e.hw); }
  });

  it('never lays two roads over each other: where they would meet, the lesser stops short', () => {
    // The plan lists roads in rank order; a road is kept clear of those before it (past the first cells at the edge).
    const bad: string[] = [];
    for (let i = 0; i < plan.length; i++) for (let j = i + 1; j < plan.length; j++) {
      const a = plan[i], b = plan[j], reach = a.hw + b.hw + .3 - 1e-6;
      for (let t = 2; t <= b.length; t += .5) {
        const px = b.from[0] + b.dir[0] * t - a.from[0], pz = b.from[1] + b.dir[1] * t - a.from[1];
        const along = Math.max(0, Math.min(a.length, px * a.dir[0] + pz * a.dir[1]));
        if (Math.hypot(px - a.dir[0] * along, pz - a.dir[1] * along) < reach) { bad.push(`${a.road}/${b.road}`); break; }
      }
    }
    expect(bad).toEqual([]);
  });

  it('is cut off by the edge: nothing lies on the board', () => {
    const ground = buildOuterGround(terrain), geo = buildOuterRoads(terrain, ground, plan)!;
    const pos = geo.getAttribute('position').array;
    let inside = 0;
    for (let i = 0; i < pos.length; i += 3) if (pos[i] > 1e-4 && pos[i] < W - 1e-4 && pos[i + 2] > 1e-4 && pos[i + 2] < H - 1e-4) inside++;
    expect(inside).toBe(0);
  });
});

describe('the roads\' strip mesh', () => {
  const ground = buildOuterGround(terrain), geo = buildOuterRoads(terrain, ground, plan)!;
  const pos = geo.getAttribute('position').array as Float32Array, roadA = geo.getAttribute('roadA').array as Float32Array, roadF = geo.getAttribute('roadF').array as Float32Array;
  const surface = surfaceSampler(ground);

  it('has everything the landscape material reads, finite, and faces up', () => {
    for (const name of ['position', 'normal', 'uv', 'color', 'splatA', 'splatB', 'roadA', 'roadF']) {
      const a = geo.getAttribute(name);
      expect(a, name).toBeDefined();
      expect(a.count, name).toBe(geo.getAttribute('position').count);
      for (const v of a.array) if (!Number.isFinite(v)) throw new Error(`${name} not finite`);
    }
    const index = geo.getIndex()!.array;
    let down = 0;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
      const cross = (pos[b] - pos[a]) * (pos[c + 2] - pos[a + 2]) - (pos[b + 2] - pos[a + 2]) * (pos[c] - pos[a]);
      if (!(cross < 0)) down++;
    }
    expect(down).toBe(0);
  });

  it('lies on the ground mesh\'s own triangles, a few centimetres above', () => {
    let worst = 0, checked = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const h = surface(pos[i], pos[i + 2]);
      if (Number.isNaN(h)) continue;
      worst = Math.max(worst, Math.abs(pos[i + 1] - h - .015));
      checked++;
    }
    expect(checked).toBeGreaterThan(pos.length / 3 * .98);
    expect(worst).toBeLessThan(1e-4);
  });

  it('carries each vertex\'s place across its road, the road\'s half width and kind, and a distance along it that keeps the dashes\' rhythm', () => {
    for (let i = 0; i < roadA.length; i += 4) {
      const lateral = roadA[i], hw = roadA[i + 1], kind = roadA[i + 2];
      expect(Math.abs(lateral)).toBeGreaterThan(hw - 1e-6);       // the strip reaches past the carriageway's edge...
      expect(Math.abs(lateral)).toBeLessThanOrEqual(hw + ROAD_E_MAX + .2 + 1e-6); // ...and no further than the road data does, give or take a turning road
      expect(kind).toBeGreaterThanOrEqual(1 - 1e-6);
      expect(kind).toBeLessThanOrEqual(4 + 1e-6);
    }
    // The rows nearest the edge show the whole road; the fade only comes at the far end, down to nothing.
    for (let i = 0; i < roadF.length; i++) { expect(roadF[i]).toBeGreaterThanOrEqual(0); expect(roadF[i]).toBeLessThanOrEqual(1); }
    expect(Math.min(...roadF)).toBeCloseTo(0, 5);
    expect(roadF.filter(f => f === 1).length).toBeGreaterThan(roadF.length * .4);
  });

  it('starts on the map\'s edge: each road has two vertices on it, where the edge cuts the strip, and the rest lie beyond', () => {
    let on = 0, beyond = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const d = Math.min(pos[i], W - pos[i], pos[i + 2], H - pos[i + 2]);
      if (Math.abs(d) < 1e-4) on++; else if (d < 0) beyond++;
    }
    expect(on).toBe(plan.length * 2);
    expect(on + beyond).toBe(pos.length / 3);
  });
});

describe('the sampled surface', () => {
  it('interpolates a mesh\'s triangles exactly and has none outside them', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 10, 4, 0, 0, 2, 10], 3));
    g.setIndex([0, 2, 1]);
    const surface = surfaceSampler(g);
    expect(surface(0, 0)).toBeCloseTo(0, 6);
    expect(surface(10, 0)).toBeCloseTo(4, 6);
    expect(surface(0, 10)).toBeCloseTo(2, 6);
    // Height here is .4 x + .2 z.
    expect(surface(2.5, 2.5)).toBeCloseTo(1.5, 6);
    expect(surface(5, 1)).toBeCloseTo(2.2, 6);
    expect(Number.isNaN(surface(9, 9))).toBe(true);
    expect(Number.isNaN(surface(-1, 0))).toBe(true);
  });

  it('gives the outer ground\'s own height at each of its vertices', () => {
    const ground = buildOuterGround(terrain), surface = surfaceSampler(ground), pos = ground.getAttribute('position').array;
    let worst = 0;
    for (let i = 0; i < pos.length; i += 3 * 997) worst = Math.max(worst, Math.abs(surface(pos[i], pos[i + 2]) - pos[i + 1]));
    expect(worst).toBeLessThan(1e-4);
  });
});

describe('the road data at the board\'s edge', () => {
  /** The road data of the section holding a point, decoded at it: how far inside a road's carriageway it lies (cells). */
  function edgeAt(x: number, z: number) {
    const section = MAP_SECTIONS.find(s => x >= s.x && x < s.x + s.width && z >= s.y && z < s.y + s.height)!;
    const { data, width } = createRoadData(section).image as { data: Uint8Array; width: number };
    const res = width / (section.width + ROAD_GUTTER * 2);
    const i = (Math.floor((z - section.y + ROAD_GUTTER) * res) * width + Math.floor((x - section.x + ROAD_GUTTER) * res)) * 4;
    return (data[i] / 255 - .5) * 2 * ROAD_E_MAX;
  }

  it('shows a road that leaves the map across its whole width at the edge, however slanted: no round end, no notch', () => {
    // Roads that meet the edge at a slant, with a long last segment (so the road there is straight and its heading true).
    const lastSegment = (e: (typeof plan)[number]) => {
      const p = roadOf(e).points, n = p.length, [a, b] = e.atStart ? [p[0], p[1]] : [p[n - 1], p[n - 2]];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const slanted = plan.filter(e => e.hw > .25 && Math.abs(e.dir[0] * e.normal[0] + e.dir[1] * e.normal[1]) < .9 && lastSegment(e) >= 4);
    expect(slanted.length).toBeGreaterThan(0);
    for (const e of slanted.slice(0, 6)) {
      // The edge's tangent; the carriageway meets the edge from -reach to +reach along it.
      const tangent: [number, number] = [-e.normal[1], e.normal[0]];
      const reach = e.hw / Math.abs(e.dir[0] * e.normal[0] + e.dir[1] * e.normal[1]);
      for (const side of [-.8, .8]) {
        const x = e.from[0] + tangent[0] * reach * side - e.normal[0] * .05, z = e.from[1] + tangent[1] * reach * side - e.normal[1] * .05;
        if (x < 0 || z < 0 || x >= W || z >= H) continue;
        expect(edgeAt(x, z), `road ${e.road} at ${side}`).toBeGreaterThan(0);
      }
    }
  });
});

describe('the road surface for a strip laid over the ground', () => {
  function shader(roads: THREE.Texture | 'ribbon') {
    const material = landscapeMaterial(new THREE.Texture(), roads, MAP_SECTIONS[0], { flat: 1 });
    const s = { uniforms: {}, defines: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(s as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    return { material, vertex: s.vertexShader, fragment: s.fragmentShader, key: material.customProgramCacheKey() };
  }

  it('reads the road\'s fields from the strip\'s attributes, not from a road texture, and shows as much of the ground as there is road', () => {
    const { vertex, fragment } = shader('ribbon');
    expect(vertex).toContain('attribute vec4 roadA;');
    expect(vertex).toContain('vRoadA = roadA;');
    expect(fragment).toContain('varying vec4 vRoadA;');
    expect(fragment).not.toContain('roadData');
    expect(fragment).not.toContain('campaignUv');
    expect(fragment).toContain('diffuseColor.a *= roadCover * vRoadF;');
    expect(fragment).toContain('if (diffuseColor.a < 0.004) discard;');
    // The same road surface as the board's: asphalt, gravel and track, lines and all.
    expect(fragment).toContain('float edgeLine');
    expect(fragment).toContain('mix(max(roughnessFactor, 0.88), roadRough, roadW)');
  });

  it('is drawn over the ground: blended, writing no depth, and nearer than the ground it lies on', () => {
    const { material, key } = shader('ribbon');
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.polygonOffset).toBe(true);
    expect(material.polygonOffsetFactor).toBeLessThan(0);
    expect(key).toContain('-b');
  });

  it('leaves the board\'s road shading as it was: the road texture, no alpha', () => {
    const { material, fragment, key } = shader(createRoadData(MAP_SECTIONS[0]));
    expect(fragment).toContain('texture2D(roadData, campaignUv)');
    expect(fragment).not.toContain('vRoadA');
    expect(fragment).not.toContain('discard');
    expect(material.transparent).toBe(false);
    expect(key).toContain('-r');
  });
});
