import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { EDGE_SPILL, WATER_DEPTH, spillPast } from '../scene3d/terrainHeight';

const root = process.cwd();
const readSource = (path: string) => readFileSync(join(root, path), 'utf8');

describe('calm freshwater lake rendering', () => {
  it('bundles two genuinely local 256px RGB normal-map PNG textures', () => {
    for (const name of ['lake_ripples_a.png', 'lake_ripples_b.png']) {
      const png = readFileSync(join(root, 'public/assets/water', name));
      expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(png.toString('ascii', 12, 16)).toBe('IHDR');
      expect(png.readUInt32BE(16)).toBe(256);
      expect(png.readUInt32BE(20)).toBe(256);
      expect(png[25]).toBe(2); // RGB, not a decorative blue base-colour image
      expect(png.length).toBeGreaterThan(60000);
    }
  });

  it('loads and blends both normal maps in a lake-specific PBR shader', () => {
    const shader = readSource('src/scene3d/LakeWaterMaterial.ts');
    expect(shader).toContain('lake_ripples_a.png');
    expect(shader).toContain('lake_ripples_b.png');
    expect(shader).toContain('THREE.NoColorSpace');
    expect(shader).toContain('THREE.RepeatWrapping');
    expect(shader).toContain("clearcoat: 0.92");
    expect(shader).toContain('lakeTime');
    expect(shader).toContain('vLakeWorld');
    expect(shader).toContain('mat3(viewMatrix)');
  });

  it('has consistent shared lake corners, shoreline shading and no old flat water material', () => {
    const surface = readSource('src/scene3d/GroundSurface.tsx');
    const preloader = readSource('src/scene3d/preloadVisuals.ts');
    expect(surface).toContain('lakeShore');
    expect(surface).toContain('cornerWetness');
    expect(surface).toContain('groundHeightAt(terrain, px, pz)');
    expect(surface).toContain('<LakeSurface geometry={geometry} />');
    expect(surface).not.toContain('color="#2c5a74"');
    expect(preloader).toContain('assets/water/lake_ripples_a.png');
    expect(preloader).toContain('assets/water/lake_ripples_b.png');
  });
});

describe('water at the board\'s edge', () => {
  it('runs a water sheet on past the board\'s edge, and only there', () => {
    expect(spillPast(0, MAP_COLS)).toBe(-EDGE_SPILL);
    expect(spillPast(MAP_COLS, MAP_COLS)).toBe(MAP_COLS + EDGE_SPILL);
    expect(spillPast(MAP_ROWS, MAP_ROWS)).toBe(MAP_ROWS + EDGE_SPILL);
    for (const v of [.5, 1, 17, MAP_COLS - .5]) expect(spillPast(v, MAP_COLS)).toBe(v);
  });

  it('runs on far enough to hide the strip of bed that shows at the fixed camera angle', () => {
    // The camera is 0.85 up for every 0.55 back (about 57° down): a line of sight just past the sheet's end meets the bed
    // WATER_DEPTH below the surface, that much further on.
    expect(EDGE_SPILL).toBeGreaterThan(WATER_DEPTH * 0.55 / 0.85);
    // ...and not so far that it is more than a sliver over the ground beyond.
    expect(EDGE_SPILL).toBeLessThanOrEqual(1);
  });

  it('puts every vertex of the sheet through it, on both axes', () => {
    const surface = readSource('src/scene3d/GroundSurface.tsx');
    expect(surface).toContain('spillPast(ci / 2, W), quad[k]![0], spillPast(cj / 2, H)');
  });
});
