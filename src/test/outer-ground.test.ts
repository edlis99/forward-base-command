import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { generateTerrain } from '../game/terrain';
import { MAP_COLS as W, MAP_ROWS as H } from '../game/constants';
import { groundHeightAt } from '../scene3d/terrainHeight';
import { buildGroundGeometry } from '../scene3d/groundGeometry';
import { mapSections } from '../scene3d/mapSections';
import { landscapeMaterial } from '../scene3d/roadMaterial';
import { withFarmland } from '../scene3d/farmland';
import {
  OUTER_BANDS, OUTER_FALLOFF, WOOD_REACH, buildOuterGround, outerDistance, outerHeight, outerLand, outerLayout, outerWood, plainHeight, type OuterLand,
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
  /** The ground's fragment shader as three.js compiles it, with the farmland over it. */
  function shader() {
    const section = mapSections()[0];
    const material = withFarmland(landscapeMaterial(new THREE.Texture(), undefined, section, { flat: 1 }), { w: W, h: H });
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
});
