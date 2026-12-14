import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { generateTerrain } from '../game/terrain';
import { MAP_COLS as W, MAP_ROWS as H } from '../game/constants';
import { groundHeightAt } from '../scene3d/terrainHeight';
import { buildGroundGeometry } from '../scene3d/groundGeometry';
import { mapSections } from '../scene3d/mapSections';
import { landscapeMaterial } from '../scene3d/roadMaterial';
import { withFarmland } from '../scene3d/farmland';
import type { TerrainCell } from '../game/types';
import {
  EDGE_WATER_MAX, OUTER_BANDS, OUTER_FALLOFF, WOOD_REACH, buildOuterGround, edgeWaters, outerDistance, outerHeight, outerLand, outerLayout, outerWood, plainHeight,
  type EdgeWater, type OuterLand,
} from '../scene3d/outerGround';

// The ground textures paint a stand-in image on a canvas until theirs loads; jsdom has no 2D canvas.
beforeAll(() => {
  const noop: ProxyHandler<object> = { get: (_t, key) => (key === 'canvas' ? document.createElement('canvas') : () => undefined), set: () => true };
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, noop)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

const terrain = generateTerrain('leipalingis_region', 1917);
const reach = OUTER_BANDS[OUTER_BANDS.length - 1].to;

/** Layout checks that hold for any board and bands. */
function checkLayout(w: number, h: number, bands: ReadonlyArray<{ to: number; step: number }>) {
  const lay = outerLayout(w, h, bands), R = bands[bands.length - 1].to;
  let area = 0, notUp = 0, inside = 0;
  for (let i = 0; i < lay.indices.length; i += 3) {
    const [a, b, c] = [lay.indices[i], lay.indices[i + 1], lay.indices[i + 2]];
    const cross = (lay.x[b] - lay.x[a]) * (lay.z[c] - lay.z[a]) - (lay.z[b] - lay.z[a]) * (lay.x[c] - lay.x[a]);
    if (!(cross < 0)) notUp++;
    area += Math.abs(cross) / 2;
  }
  for (let i = 0; i < lay.x.length; i++) if (lay.x[i] > 0 && lay.x[i] < w && lay.z[i] > 0 && lay.z[i] < h) inside++;
  // Each edge (by its end points' positions) borders two triangles, except along the board and the outer rim.
  const key = (i: number) => `${lay.x[i]},${lay.z[i]}`;
  const edges = new Map<string, number>();
  for (let i = 0; i < lay.indices.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = key(lay.indices[i + k]), b = key(lay.indices[i + (k + 1) % 3]);
    const e = a < b ? `${a}|${b}` : `${b}|${a}`;
    edges.set(e, (edges.get(e) ?? 0) + 1);
  }
  let overshared = 0, seam = 0, rim = 0, stray = 0;
  for (const [e, n] of edges) {
    if (n > 2) overshared++;
    if (n !== 1) continue;
    const [p, q] = e.split('|').map(s => s.split(',').map(Number));
    const along = (axis: number, v: number) => p[axis] === v && q[axis] === v;
    if (along(0, 0) || along(0, w) || along(1, 0) || along(1, h)) seam++;
    else if (along(0, -R) || along(0, w + R) || along(1, -R) || along(1, h + R)) rim++;
    else stray++;
  }
  return { lay, area, expectedArea: (w + 2 * R) * (h + 2 * R) - w * h, notUp, inside, overshared, seam, rim, stray };
}

describe('the countryside beyond the board: layout', () => {
  it('covers the frame round a board exactly once, every triangle facing up, no vertex on the board', () => {
    for (const [w, h, bands] of [[16, 16, [{ to: 2, step: .5 }, { to: 4, step: 1 }, { to: 8, step: 2 }]], [W, H, OUTER_BANDS]] as const) {
      const r = checkLayout(w, h, bands);
      expect(r.area).toBeCloseTo(r.expectedArea, 6);
      expect(r.notUp).toBe(0);
      expect(r.inside).toBe(0);
    }
  });

  it('is watertight: bands share every vertex along their joins, so nothing cracks, and the only open edges are the board\'s and the outer rim', () => {
    for (const [w, h, bands] of [[16, 16, [{ to: 2, step: .5 }, { to: 4, step: 1 }, { to: 8, step: 2 }]], [W, H, OUTER_BANDS]] as const) {
      const r = checkLayout(w, h, bands), R = bands[bands.length - 1].to, last = bands[bands.length - 1].step;
      expect(r.stray).toBe(0);
      expect(r.overshared).toBe(0);
      // The board's perimeter at the board's own vertex spacing (half a cell), and the rim at the outer step.
      expect(r.seam).toBe(2 * (w + h) * 2);
      expect(r.rim).toBe(2 * (w + 2 * R + h + 2 * R) / last);
    }
  });

  it('has a vertex at every half cell along the board\'s edge, where the board\'s own vertices are', () => {
    const { lay } = checkLayout(W, H, OUTER_BANDS);
    const have = new Set(lay.x.map((x, i) => `${x},${lay.z[i]}`));
    for (let s = 0; s <= 2 * W; s++) { expect(have.has(`${s / 2},0`)).toBe(true); expect(have.has(`${s / 2},${H}`)).toBe(true); }
    for (let s = 0; s <= 2 * H; s++) { expect(have.has(`0,${s / 2}`)).toBe(true); expect(have.has(`${W},${s / 2}`)).toBe(true); }
  });

  it('goes coarser with distance, the far countryside in the fewest triangles', () => {
    const { lay } = checkLayout(W, H, OUTER_BANDS);
    expect(lay.x.length).toBeLessThan(120000);
    expect(reach).toBeGreaterThanOrEqual(600);
  });
});

describe('the countryside beyond the board: height', () => {
  it('measures its distance from the board: nothing on it, the straight way from an edge, the diagonal from a corner', () => {
    expect(outerDistance(10, 10)).toBe(0);
    expect(outerDistance(0, 5)).toBe(0);
    expect(outerDistance(-7, 100)).toBe(7);
    expect(outerDistance(W + 12, 50)).toBe(12);
    expect(outerDistance(100, H + 3)).toBe(3);
    expect(outerDistance(-3, -4)).toBe(5);
    expect(outerDistance(W + 6, H + 8)).toBe(10);
  });

  it('is exactly the board\'s own ground along the board\'s edge, so there is no step at the join', () => {
    for (let s = 0; s <= 2 * W; s++) {
      expect(outerHeight(terrain, s / 2, 0)).toBe(groundHeightAt(terrain, s / 2, 0));
      expect(outerHeight(terrain, s / 2, H)).toBe(groundHeightAt(terrain, s / 2, H));
    }
    for (let s = 0; s <= 2 * H; s++) {
      expect(outerHeight(terrain, 0, s / 2)).toBe(groundHeightAt(terrain, 0, s / 2));
      expect(outerHeight(terrain, W, s / 2)).toBe(groundHeightAt(terrain, W, s / 2));
    }
  });

  it('settles into the plain beyond the fall-off, and carries on smoothly out to it (no cliff or crack to see)', () => {
    expect(outerHeight(terrain, -OUTER_FALLOFF, 100)).toBe(plainHeight(-OUTER_FALLOFF, 100));
    expect(outerHeight(terrain, W + 300, H + 40)).toBe(plainHeight(W + 300, H + 40));
    let worst = 0;
    for (const z of [8, 60, 130, 200, 260, 310]) {
      let last = outerHeight(terrain, 0, z);
      for (let x = -.5; x >= -OUTER_FALLOFF - 20; x -= .5) { const h = outerHeight(terrain, x, z); worst = Math.max(worst, Math.abs(h - last)); last = h; }
    }
    // Half a cell: the board's own steepest slopes (banks) stay under this, and the fall-off only softens them.
    expect(worst).toBeLessThan(.3);
  });

  it('rolls gently: the plain stays within a few cells of the board\'s own mean height', () => {
    let lo = Infinity, hi = -Infinity;
    for (let x = -700; x <= 1100; x += 25) for (let z = -700; z <= 1000; z += 25) { const h = plainHeight(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    expect(lo).toBeGreaterThan(-1.5);
    expect(hi).toBeLessThan(3.5);
  });

  describe('where the board\'s waters leave it', () => {
    const waters = edgeWaters(terrain);
    /** Height at `along` cells out from the edge, `s` cells to the side of the water's axis. */
    const at = (w: EdgeWater, along: number, s: number, filled = true) =>
      outerHeight(terrain, w.x + w.dx * along - w.dz * s, w.z + w.dz * along + w.dx * s, filled ? waters : []);

    it('is the board\'s own ground at the edge, water or not, and with no waters it is what it always was', () => {
      expect(waters.length).toBeGreaterThanOrEqual(2);
      for (const w of waters) for (const s of [-w.half - 1, -w.half, 0, w.half, w.half + 1]) expect(at(w, 0, s), `${w.x},${w.z} ${s}`).toBe(at(w, 0, s, false));
      expect(outerHeight(terrain, -20, 100, [])).toBe(outerHeight(terrain, -20, 100));
    });

    it('fills in the trench the extruded bed would make beyond the edge: a lake\'s within its rounded end, a stream\'s over some cells', () => {
      for (const w of waters) {
        // Well out, on the water's axis: higher than the bed the board's height function carries on (it is a hole there), though not by a cliff.
        const rise = at(w, 20, 0) - at(w, 20, 0, false);
        expect(rise, `${w.x},${w.z}`).toBeGreaterThan(.2);
        expect(rise, `${w.x},${w.z}`).toBeLessThan(1);
        // A stream keeps its first three cells as they are (it is the board's bed carried on, with the painted water over it); a lake's rises from the edge.
        if (!w.lake) for (const along of [1, 2, 3]) expect(at(w, along, 0)).toBe(at(w, along, 0, false));
        else expect(at(w, w.length, 0) - at(w, w.length, 0, false)).toBeGreaterThan(.2);
      }
    });

    it('touches nothing beside the water: past its width and a margin the ground is as it was, at any distance', () => {
      for (const w of waters) for (const along of [1, 5, 14, 30, 90]) for (const s of [-w.half - 3, w.half + 3, w.half + 12, -w.half - 40]) {
        expect(at(w, along, s), `${w.x},${w.z} ${along},${s}`).toBe(at(w, along, s, false));
      }
    });

    it('is smooth: it rises gently along the water, and is never steeper across it than the board\'s own banks are', () => {
      /** The steepest half-cell step along the axis and beside it, and across the water at some distances from the edge. */
      const steps = (w: EdgeWater, filled: boolean) => {
        let along = 0, across = 0;
        for (const s of [-w.half, -w.half / 2, 0, w.half / 2, w.half]) {
          let last = at(w, 0, s, filled);
          for (let a = .5; a <= 130; a += .5) { const h = at(w, a, s, filled); along = Math.max(along, Math.abs(h - last)); last = h; }
        }
        for (const a of [1, 4, 10, 25, 60]) {
          let last = at(w, a, -w.half - 5, filled);
          for (let s = -w.half - 4.5; s <= w.half + 5; s += .5) { const h = at(w, a, s, filled); across = Math.max(across, Math.abs(h - last)); last = h; }
        }
        return { along, across };
      };
      for (const w of waters) {
        const was = steps(w, false), now = steps(w, true);
        // Along the water the bed rises over several cells: no step of a tenth of a cell in half a cell anywhere.
        expect(now.along, `${w.x},${w.z} along`).toBeLessThan(.1);
        // Across it the steepest step is the board's own bank carried out from the edge (the fill leaves banks alone and only lifts the bed).
        expect(now.across, `${w.x},${w.z} across`).toBeLessThanOrEqual(was.across + .01);
      }
    });
  });
});

describe('the countryside beyond the board: soil', () => {
  const land = (): OuterLand => ({ rgb: [0, 0, 0], a: [0, 0, 0] });

  it('is pasture past the first few cells, in every direction', () => {
    const o = land();
    for (const [x, z] of [[-30, 100], [W + 25, 200], [150, -40], [300, H + 60], [-200, -200], [W + 100, H + 100]]) {
      outerLand(terrain, x, z, o);
      expect(o.a).toEqual([1, 0, 0]);
    }
  });

  it('keeps the colour and the surface weights in range everywhere', () => {
    const o = land();
    for (let x = -60; x <= W + 60; x += 7) for (let z = -60; z <= H + 60; z += 7) {
      outerLand(terrain, x, z, o);
      expect(o.a[0] + o.a[1] + o.a[2]).toBeCloseTo(1, 6);
      for (const c of [...o.rgb, ...o.a]) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); }
    }
  });

  it('takes the board\'s edge soil outwards, so woods and meadows at the edge go on a little way (but only a little)', () => {
    const o = land();
    // Find a stretch of the north edge that is forest, and one that is open.
    const forestX = terrain[0].findIndex((c, x) => x > 5 && c.type === 'forest' && terrain[0][x + 1]?.type === 'forest' && terrain[0][x - 1]?.type === 'forest');
    expect(forestX).toBeGreaterThan(0);
    outerLand(terrain, forestX + .5, 0, o);
    expect(o.a[2]).toBeGreaterThan(.9);
    outerLand(terrain, forestX + .5, -2, o);
    expect(o.a[2]).toBeGreaterThan(0);
    outerLand(terrain, forestX + .5, -8, o);
    expect(o.a).toEqual([1, 0, 0]);
  });
});

describe('the countryside beyond the board: the board\'s woods carrying on', () => {
  /** The longest run of cells of one kind along an edge (`along` is its cells in order): where it starts and how long it is. */
  const longestRun = (along: string[], kind: (t: string) => boolean) => {
    let best = { at: -1, length: 0 }, start = 0;
    along.forEach((t, i) => {
      if (!kind(t)) { start = i + 1; return; }
      if (i + 1 - start > best.length) best = { at: start, length: i + 1 - start };
    });
    return best;
  };
  const north = terrain[0].map(c => c.type), west = terrain.map(r => r[0].type);
  const wood = longestRun(north, t => t === 'forest'), open = longestRun(north, t => t !== 'forest');
  const westWood = longestRun(west, t => t === 'forest');
  const middle = (run: { at: number; length: number }) => run.at + Math.floor(run.length / 2) + .5;

  it('is full beside a wood at the board\'s edge and thins out with distance, to nothing at WOOD_REACH', () => {
    expect(wood.length).toBeGreaterThanOrEqual(20);
    const at = (d: number) => outerWood(terrain, middle(wood), -d);
    expect(at(.5)).toBeGreaterThan(.99);
    const ds = [.5, 4, 10, 20, 30, 40, WOOD_REACH - 1];
    for (let i = 1; i < ds.length; i++) expect(at(ds[i]), `at ${ds[i]}`).toBeLessThanOrEqual(at(ds[i - 1]));
    expect(at(20)).toBeGreaterThan(0);
    expect(at(WOOD_REACH)).toBe(0);
    expect(at(WOOD_REACH + 30)).toBe(0);
  });

  it('looks along the edge, not at one cell: a wood\'s ends fade out over a few cells instead of ending in a ruled line', () => {
    const end = wood.at + wood.length, at = (x: number) => outerWood(terrain, x, -3);
    // Along the edge, two cells at a time, the share moves by a fraction (a ruled line would take it from full to nothing in one step).
    const along = Array.from({ length: 13 }, (_, i) => at(end - 6 + i * 2 + .5));
    for (let i = 1; i < along.length; i++) expect(Math.abs(along[i] - along[i - 1])).toBeLessThan(.5);
    expect(along[0]).toBeGreaterThan(.5);
    // ... and over the whole edge no single step of two cells is a jump from woods to none.
    let widest = 0;
    for (let x = 4; x < W - 4; x += 2) widest = Math.max(widest, Math.abs(at(x + 2.5) - at(x + .5)));
    expect(widest).toBeLessThan(.5);
  });

  it('is nothing beside open ground, and always between 0 and 1', () => {
    expect(open.length).toBeGreaterThanOrEqual(30);
    const x = middle(open);
    for (const d of [.5, 3, 12]) expect(outerWood(terrain, x, -d)).toBe(0);
    for (let gx = -60; gx <= W + 60; gx += 9) for (let gz = -60; gz <= H + 60; gz += 9) {
      const w = outerWood(terrain, gx, gz);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
    }
  });

  it('works the same way on the west edge, and at a corner it is the corner cell alone', () => {
    expect(westWood.length).toBeGreaterThanOrEqual(20);
    expect(outerWood(terrain, -1, middle(westWood))).toBeGreaterThan(.99);
    // Within four cells of the board nothing has faded yet, so a point out at the corner reads the corner cell as it is.
    expect(outerWood(terrain, -2, -2)).toBe(terrain[0][0].type === 'forest' ? 1 : 0);
  });
});

describe('the countryside beyond the board: the waters the board\'s edge cuts', () => {
  const blank = () => Array.from({ length: H }, () => Array.from({ length: W }, () => ({ type: 'open' }) as TerrainCell));

  it('carries a stream that crosses an edge straight on, from the middle of its run of water cells', () => {
    const t = blank();
    for (let z = 50; z < 53; z++) t[z][0].type = 'water';
    for (let z = 90; z < 94; z++) t[z][W - 1].type = 'water';
    for (let x = 10; x < 13; x++) t[0][x].type = 'water';
    for (let x = 200; x < 203; x++) t[H - 1][x].type = 'water';
    const found = edgeWaters(t);
    expect(found).toHaveLength(4);
    expect(found.find(w => w.dx === -1)).toMatchObject({ x: 0, z: 51.5, dz: 0, half: 1.5, lake: false });
    expect(found.find(w => w.dx === 1)).toMatchObject({ x: W, z: 92, dz: 0, half: 2, lake: false });
    expect(found.find(w => w.dz === -1)).toMatchObject({ x: 11.5, z: 0, dx: 0, half: 1.5, lake: false });
    expect(found.find(w => w.dz === 1)).toMatchObject({ x: 201.5, z: H, dx: 0, half: 1.5, lake: false });
    // The widest first, and a stream runs on to the end of the countryside.
    expect(found.map(w => w.half)).toEqual([2, 1.5, 1.5, 1.5]);
    for (const w of found) expect(w.length).toBe(reach);
  });

  it('ends a lake the edge cuts in a rounded end just beyond it: water that wide is a lake, not a stream', () => {
    const t = blank();
    for (let x = 100; x < 109; x++) t[0][x].type = 'water';
    const found = edgeWaters(t);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ lake: true, half: 4.5, dx: 0, dz: -1 });
    expect(found[0].length).toBeGreaterThan(found[0].half);
    expect(found[0].length).toBeLessThan(found[0].half * 2);
  });

  it('counts a bridge as water (the river runs on under it) and leaves water at a corner alone', () => {
    const t = blank();
    t[60][0].type = 'water';
    t[61][0].bridge = {} as unknown as TerrainCell['bridge'];
    expect(edgeWaters(t)).toMatchObject([{ x: 0, z: 61, half: 1 }]);
    const corners = blank();
    for (let x = 0; x < 5; x++) corners[0][x].type = 'water';
    for (let z = H - 4; z < H; z++) corners[z][W - 1].type = 'water';
    expect(edgeWaters(corners)).toEqual([]);
    expect(edgeWaters(blank())).toEqual([]);
  });

  it('carries on no more than EDGE_WATER_MAX of them, the widest first', () => {
    const t = blank();
    for (let k = 0; k < 12; k++) for (let x = 10 + k * 20; x < 10 + k * 20 + 1 + (k % 3); x++) t[0][x].type = 'water';
    const found = edgeWaters(t);
    expect(found).toHaveLength(EDGE_WATER_MAX);
    for (let i = 1; i < found.length; i++) expect(found[i].half).toBeLessThanOrEqual(found[i - 1].half);
    expect(found[0].half).toBe(1.5);
  });

  it('finds, on the Leipalingis map, the rivers that leave it and the lake its edge cuts, each on a run of water at its edge', () => {
    const found = edgeWaters(terrain);
    expect(found.length).toBeGreaterThanOrEqual(2);
    expect(found.some(w => !w.lake)).toBe(true);
    const wet = (c: TerrainCell | undefined) => !!c && (c.type === 'water' || !!c.bridge);
    for (const w of found) {
      // The cell on the edge at distance `along` (cells) from the run's middle, along the edge.
      const edgeCell = (along: number) => w.dx !== 0
        ? terrain[Math.floor(w.z + along)]?.[w.dx < 0 ? 0 : W - 1]
        : terrain[w.dz < 0 ? 0 : H - 1]?.[Math.floor(w.x + along)];
      expect(wet(edgeCell(0)), 'the middle').toBe(true);
      expect(wet(edgeCell(w.half - .5)), 'its far side').toBe(true);
      expect(wet(edgeCell(-w.half + .5)), 'its near side').toBe(true);
      expect(wet(edgeCell(w.half + .5)), 'past one end').toBe(false);
      expect(wet(edgeCell(-w.half - .5)), 'past the other').toBe(false);
    }
  });
});

describe('the countryside beyond the board: the mesh', () => {
  const geo = buildOuterGround(terrain);

  it('hands the board\'s woods on to the shader per vertex (edgeWood), within 0 to 1 and nothing past WOOD_REACH', () => {
    const wood = geo.getAttribute('edgeWood'), pos = geo.getAttribute('position');
    expect(wood.itemSize).toBe(1);
    expect(wood.count).toBe(pos.count);
    let most = 0, beyond = 0;
    for (let i = 0; i < wood.count; i++) {
      const v = wood.getX(i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      most = Math.max(most, v);
      if (outerDistance(pos.getX(i), pos.getZ(i)) >= WOOD_REACH) beyond = Math.max(beyond, v);
    }
    expect(most).toBeGreaterThan(.9);
    expect(beyond).toBe(0);
  });

  it('has the filled-in bed of the waters the edge cuts in its heights, so no trench runs on beyond them', () => {
    const waters = edgeWaters(terrain), pos = geo.getAttribute('position');
    expect(waters.length).toBeGreaterThanOrEqual(2);
    let checked = 0, raised = 0;
    for (let i = 0; i < pos.count; i += 7) {
      const x = pos.getX(i), z = pos.getZ(i);
      expect(pos.getY(i)).toBeCloseTo(outerHeight(terrain, x, z, waters), 5);
      checked++;
    }
    // Some of the vertices lie in the filled beds: they are higher than the board's function alone would make them.
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) - outerHeight(terrain, pos.getX(i), pos.getZ(i)) > .1) raised++;
    expect(checked).toBeGreaterThan(1000);
    expect(raised).toBeGreaterThan(20);
  });

  it('carries what the landscape material reads, all finite, and normals that face up', () => {
    const lay = outerLayout();
    expect(geo.getAttribute('position').count).toBe(lay.x.length);
    expect(geo.getIndex()!.count).toBe(lay.indices.length);
    for (const [name, size] of [['position', 3], ['color', 3], ['uv', 2], ['splatA', 3], ['splatB', 3], ['normal', 3]] as const) {
      const a = geo.getAttribute(name);
      expect(a.itemSize, name).toBe(size);
      expect(a.count, name).toBe(lay.x.length);
      expect(a.array.every(v => Number.isFinite(v)), name).toBe(true);
    }
    const normals = geo.getAttribute('normal');
    let flattest = 1;
    for (let i = 0; i < normals.count; i++) flattest = Math.min(flattest, normals.getY(i));
    expect(flattest).toBeGreaterThan(.5);
  });

  it('reaches as far out as the layout says, and no further', () => {
    geo.computeBoundingBox();
    expect(geo.boundingBox!.min.x).toBe(-reach);
    expect(geo.boundingBox!.max.x).toBe(W + reach);
    expect(geo.boundingBox!.min.z).toBe(-reach);
    expect(geo.boundingBox!.max.z).toBe(H + reach);
  });

  it('meets the board\'s own ground mesh vertex for vertex along its north and west edges', () => {
    const section = mapSections()[0];
    const board = buildGroundGeometry(terrain, section, true), bp = board.getAttribute('position');
    const outer = geo.getAttribute('position'), at = new Map<string, number>();
    for (let i = 0; i < outer.count; i++) at.set(`${outer.getX(i)},${outer.getZ(i)}`, outer.getY(i));
    let met = 0;
    for (let i = 0; i < bp.count; i++) {
      if (bp.getX(i) !== 0 && bp.getZ(i) !== 0) continue;
      const y = at.get(`${bp.getX(i)},${bp.getZ(i)}`);
      expect(y, `${bp.getX(i)},${bp.getZ(i)}`).toBeDefined();
      expect(y).toBe(bp.getY(i));
      met++;
    }
    // A section is 32 cells, so 65 vertices along each edge, the corner's counted once.
    expect(met).toBe(2 * 65 - 1);
  });
});

describe('the farmland', () => {
  /** The ground's fragment shader as three.js compiles it, with the farmland over it (and the waters the edge cuts, carried on). */
  function shader(waters: EdgeWater[] = []) {
    const section = mapSections()[0];
    const material = withFarmland(landscapeMaterial(new THREE.Texture(), undefined, section, { flat: 1 }), { w: W, h: H }, waters);
    const compiled = { uniforms: {} as Record<string, { value: unknown }>, defines: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(compiled as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    return { material, compiled };
  }

  it('is drawn in the ground\'s own shader, over its colour and before the cloud shadows fall on it', () => {
    const { compiled } = shader(), f = compiled.fragmentShader;
    expect(f.startsWith('uniform vec2 uBoard;')).toBe(true);
    const ground = f.indexOf('diffuseColor.rgb = tex * tint'), farmland = f.indexOf('// Farmland beyond the board.'), clouds = f.indexOf('// Drifting cloud shadows');
    expect(ground).toBeGreaterThan(-1);
    expect(farmland).toBeGreaterThan(ground);
    expect(clouds).toBeGreaterThan(farmland);
    expect(compiled.uniforms.uBoard.value).toEqual(new THREE.Vector2(W, H));
  });

  it('uses only what the ground shader defines (its noise and hash, the world position, the derivative of it)', () => {
    const f = shader().compiled.fragmentShader, at = f.indexOf('// Farmland beyond the board.'), snippet = f.slice(at, f.indexOf('// Drifting cloud shadows'));
    for (const name of ['cNoise', 'cHash', 'gUv', 'gTile', 'uBoard', 'diffuseColor', 'fwidth']) expect(snippet).toContain(name);
    expect(f.indexOf('float cNoise(')).toBeGreaterThan(-1);
    expect(f.indexOf('float cNoise(')).toBeLessThan(at);
    expect(f.indexOf('float cHash(')).toBeLessThan(at);
    // Derivatives are taken before any branch.
    expect(snippet.indexOf('fwidth')).toBeLessThan(snippet.indexOf('if ('));
  });

  it('is darkened as the board\'s grass is, by the same amount everywhere, and has a program of its own', () => {
    const { material, compiled } = shader();
    expect(compiled.fragmentShader).toContain('diffuseColor.rgb *= 0.880;');
    expect(compiled.fragmentShader).not.toContain('gCover');
    const key = material.customProgramCacheKey();
    expect(key).toContain('farmland');
    expect(key).toContain('f1');
    const plain = landscapeMaterial(new THREE.Texture(), undefined, mapSections()[0]);
    expect(plain.customProgramCacheKey()).not.toBe(key);
  });

  it('lets the board\'s woods carry on past its edge: edgeWood reaches the fragment shader as a varying', () => {
    const { compiled } = shader(), f = compiled.fragmentShader, at = f.indexOf('// Farmland beyond the board.');
    expect(compiled.vertexShader).toContain('attribute float edgeWood;');
    expect(compiled.vertexShader).toContain('vEdgeWood = edgeWood;');
    expect(f).toContain('varying float vEdgeWood;');
    expect(f.slice(at, f.indexOf('// Drifting cloud shadows'))).toContain('vEdgeWood');
  });

  it('draws its woods from the board\'s edge on (not only past the farmland\'s first five cells), with the crowns faded by the pixel footprint', () => {
    const f = shader().compiled.fragmentShader, at = f.indexOf('// Farmland beyond the board.'), snippet = f.slice(at, f.indexOf('// Drifting cloud shadows'));
    // The woods have a branch of their own, which begins well inside the farmland's.
    expect(snippet).toContain('if (oD > 5.0) {');
    expect(snippet).toContain('if (oD > 0.5) {');
    // Every smooth octave of the canopy drops out as a pixel grows wider than a crown; a speckle a pixel or two wide, on
    // lattices of power-of-two cells (so it stands still as the view moves), stands in for them.
    const from = snippet.indexOf('float crown ='), crown = snippet.slice(from, snippet.indexOf(';', from));
    expect((crown.match(/cNoise/g) ?? []).length).toBe(3);
    expect((crown.match(/fPx/g) ?? []).length).toBe(3);
    expect(crown).toContain('speck');
    expect(snippet).toContain('exp2(sz0)');
    expect(snippet).toContain('log2(max(fp');
    // Derivatives are still taken before any branch.
    expect(snippet.indexOf('fwidth')).toBeLessThan(snippet.indexOf('if ('));
  });

  it('keeps the speckle from re-rolling as the view zooms: each lattice size has a seed of its own, whether it fades in or out', () => {
    const f = shader().compiled.fragmentShader, at = f.indexOf('// Farmland beyond the board.'), snippet = f.slice(at, f.indexOf('// Drifting cloud shadows'));
    const hashes = [...snippet.matchAll(/float (h\d\d) = cHash\(([^;]*)\);/g)];
    // Four lattices (each way a size finer or coarser), each hashed with a seed that depends on its own size.
    expect(hashes.map(m => m[1])).toEqual(['h00', 'h10', 'h01', 'h11']);
    for (const [, name, args] of hashes) expect(args, name).toContain('sz0');
    // The finer size's seed is the coarser size's own when it is the coarser one a step later: the seeds are all of the form
    // 3.7 + 7.3 x + 11.1 y, in the lattice's own steps.
    expect(hashes[0][2]).toContain('3.7 + sz0.x * 7.3 + sz0.y * 11.1');
    expect(hashes[1][2]).toContain('3.7 + (sz0.x + 1.0) * 7.3 + sz0.y * 11.1');
    expect(hashes[2][2]).toContain('3.7 + sz0.x * 7.3 + (sz0.y + 1.0) * 11.1');
    expect(hashes[3][2]).toContain('3.7 + (sz0.x + 1.0) * 7.3 + (sz0.y + 1.0) * 11.1');
  });

  it('paints the waters the edge cuts over everything else, from uniforms: where each leaves, which way, how wide, how far', () => {
    const waters: EdgeWater[] = [
      { x: 17.5, z: H, dx: 0, dz: 1, half: 3.5, lake: true, length: 4.55 },
      { x: 0, z: 120.5, dx: -1, dz: 0, half: 1.5, lake: false, length: 640 },
    ];
    const { compiled, material } = shader(waters), f = compiled.fragmentShader;
    expect(f).toContain('#define STREAMS 2');
    expect(f).toContain('uniform vec4 uStreamA[2];');
    expect(f).toContain('uniform vec4 uStreamB[2];');
    const a = compiled.uniforms.uStreamA.value as THREE.Vector4[], b = compiled.uniforms.uStreamB.value as THREE.Vector4[];
    expect(a.map(v => v.toArray())).toEqual([[17.5, H, 0, 1], [0, 120.5, -1, 0]]);
    expect(b.map(v => v.toArray().slice(0, 3))).toEqual([[3.5, 4.55, 1], [1.5, 640, 0]]);
    // Each has a seed of its own (the course wanders by it).
    expect(b[0].w).not.toBe(b[1].w);
    for (const v of b) expect(Number.isFinite(v.w)).toBe(true);
    // Painted last of all, so the woods and the fields lie under the water, and after the cloud shadows (the board's own water has none).
    const at = f.indexOf('// Farmland beyond the board.'), snippet = f.slice(at, f.indexOf('// Drifting cloud shadows'));
    expect(f.indexOf('uStreamA[si]')).toBeGreaterThan(f.indexOf('diffuseColor.rgb = mix(diffuseColor.rgb, canopy, wood);'));
    expect(snippet).not.toContain('uStreamA[si]');
    expect(material.customProgramCacheKey()).toContain('w2');
    // Derivatives are still taken before any branch (the loop and what is in it use none).
    expect(snippet.indexOf('fwidth')).toBeLessThan(snippet.indexOf('if ('));
    const loop = f.slice(f.indexOf('for (int si'), f.indexOf('wcol, wat);'));
    expect(loop).toContain('uStreamB[si]');
    expect(loop).not.toContain('fwidth');
  });

  it('leaves the ground away from a water at once, and the reach it keeps across covers all the water can be and touch', () => {
    const f = shader([{ x: 0, z: 120.5, dx: -1, dz: 0, half: 1.5, lake: false, length: 640 }]).compiled.fragmentShader;
    const loop = f.slice(f.indexOf('for (int si'), f.indexOf('wcol, wat);')), gate = loop.indexOf('abs(lat) < sb.x * 1.31 + 6.6 + fPx');
    expect(gate).toBeGreaterThan(-1);
    // In the same test as the distance along the water, before any of the work (the wander, the width, the noise).
    expect(loop.slice(0, gate)).toContain('al > 0.0 && al < sb.y');
    for (const work of ['sin(', 'cNoise(', 'smoothstep(']) expect(loop.indexOf(work)).toBeGreaterThan(gate);
    // The shader's own wander and width, as the loop has them: nothing a water paints (its width, the wander of its course, its bank
    // and its soft edge) reaches past the gate, for any water, any distance along it, any seed and any pixel width.
    const smooth = (a: number, b: number, x: number) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
    for (const half of [0.5, 1.5, 3.5, 6]) for (let al = 0.1; al < 640; al += 1.7) for (let seed = 0; seed < 6.3; seed += 0.3) for (const noise of [0, 1]) for (const fPx of [0.05, 0.3, 0.6, 1, 3]) {
      const wob = smooth(8, 80, al) * (Math.sin(al * 0.043 + seed) * 4 + Math.sin(al * 0.117 + seed * 2.3) * 1.6);
      const jag = (noise - 0.5) * 0.25 * smooth(0, 6, al) * (1 - smooth(0.2, 0.6, fPx));
      const hw = half * (1 + 0.18 * smooth(8, 40, al) * Math.sin(al * 0.071 + seed * 3.1) + jag);
      const reach = Math.abs(wob) + hw + 0.6 + Math.max(0.2, fPx * 0.7), gateAt = half * 1.31 + 6.6 + fPx;
      expect(reach).toBeLessThan(gateAt);
    }
  });

  it('paints the waters straight after the cloud shadows, once, so the cloud shadows do not darken them', () => {
    const cloudLine = 'diffuseColor.rgb *= 1.0 - smoothstep(0.52, 0.74, cloud) * 0.26;';
    // The landscape material puts that line at the end of its cloud shadows, once...
    const plain = THREE.ShaderLib.standard.fragmentShader;
    const base = landscapeMaterial(new THREE.Texture(), undefined, mapSections()[0], { flat: 1 });
    const probe = { uniforms: {}, defines: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: plain };
    base.onBeforeCompile(probe as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect(probe.fragmentShader.split(cloudLine)).toHaveLength(2);
    // ...and the loop follows it directly (nothing of the cloud shadows after it, nor anything else of the ground's colour).
    const waters: EdgeWater[] = [{ x: 0, z: 120.5, dx: -1, dz: 0, half: 1.5, lake: false, length: 640 }];
    const f = shader(waters).compiled.fragmentShader, after = f.slice(f.indexOf(cloudLine) + cloudLine.length);
    expect(f.split('for (int si')).toHaveLength(2);
    expect(after.trimStart().startsWith('for (int si')).toBe(true);
    // The water is not in the farmland's own part, which the cloud shadows fall on.
    expect(f.slice(f.indexOf('// Farmland beyond the board.'), f.indexOf('// Drifting cloud shadows'))).not.toContain('wcol');
  });

  it('falls back to painting the waters with the farmland when the cloud shadows are not where it looks for them', () => {
    const base = new THREE.MeshStandardMaterial();
    base.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n// Drifting cloud shadows\n'); };
    const material = withFarmland(base, { w: W, h: H }, [{ x: 0, z: 120.5, dx: -1, dz: 0, half: 1.5, lake: false, length: 640 }]);
    const compiled = { uniforms: {} as Record<string, { value: unknown }>, defines: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(compiled as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    const f = compiled.fragmentShader;
    expect(f.split('for (int si')).toHaveLength(2);
    expect(f.indexOf('for (int si')).toBeGreaterThan(f.indexOf('// Farmland beyond the board.'));
    expect(f.indexOf('for (int si')).toBeLessThan(f.indexOf('// Drifting cloud shadows'));
  });

  it('has a program of its own for each count of waters, and with none the loop is empty but the uniforms are still declared', () => {
    const none = shader(), one = shader([{ x: 0, z: 120.5, dx: -1, dz: 0, half: 1.5, lake: false, length: 640 }]);
    expect(none.compiled.fragmentShader).toContain('#define STREAMS 0');
    expect(none.compiled.fragmentShader).toContain('uniform vec4 uStreamA[1];');
    expect(none.compiled.uniforms.uStreamA.value).toHaveLength(1);
    expect(none.material.customProgramCacheKey()).toContain('w0');
    expect(one.material.customProgramCacheKey()).toContain('w1');
    expect(one.material.customProgramCacheKey()).not.toBe(none.material.customProgramCacheKey());
    // More than the most are not passed on (the arrays are only so long).
    const many = shader(Array.from({ length: EDGE_WATER_MAX + 3 }, (_, i) => ({ x: i, z: 0, dx: 0, dz: -1, half: 1, lake: false, length: 640 })));
    expect(many.compiled.fragmentShader).toContain(`#define STREAMS ${EDGE_WATER_MAX}`);
    expect(many.compiled.uniforms.uStreamB.value).toHaveLength(EDGE_WATER_MAX);
  });
});
