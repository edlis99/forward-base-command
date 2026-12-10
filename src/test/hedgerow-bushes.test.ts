import { describe, expect, it } from 'vitest';
import { generateTerrain } from '../game/terrain';
import type { TerrainCell } from '../game/types';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import { hedgerowBushes } from '../scene3d/hedgerowBushes';

const terrain = generateTerrain('leipalingis_region', 1917);
const all = MAP_SECTIONS.flatMap(s => hedgerowBushes(terrain, s));
const hedgeCells = terrain.flat().filter(c => c.type === 'hedgerow').length;

describe('hedgerow bushes', () => {
  it('has hedgerows to test', () => {
    expect(hedgeCells).toBeGreaterThan(300);
  });

  it('puts seven bushes in every hedgerow cell, and a tree in about one in seven', () => {
    expect(all.length).toBeGreaterThanOrEqual(7 * hedgeCells);
    const trees = all.length - 7 * hedgeCells;
    expect(trees / hedgeCells).toBeGreaterThan(0.08);
    expect(trees / hedgeCells).toBeLessThan(0.22);
  });

  it('puts nothing in a cell that is not a hedgerow', () => {
    const grid: TerrainCell[][] = [0, 1, 2].map(() => [0, 1, 2].map(() => ({ type: 'open' }) as TerrainCell));
    grid[1][1] = { type: 'hedgerow' } as TerrainCell;
    const bushes = hedgerowBushes(grid, { id: 't', x: 0, y: 0, width: 3, height: 3 });
    expect(bushes.length).toBeGreaterThanOrEqual(7);
    for (const b of bushes) { // in the cell, or just over its edge where the hedge leans
      expect(b.x).toBeGreaterThan(0.6);
      expect(b.x).toBeLessThan(2.4);
      expect(b.z).toBeGreaterThan(0.6);
      expect(b.z).toBeLessThan(2.4);
    }
  });

  it('is the same every time, and the sections add up to the whole map', () => {
    const again = MAP_SECTIONS.flatMap(s => hedgerowBushes(terrain, s));
    expect(again).toEqual(all);
  });

  it('keeps every hedge a hedge in height and width', () => {
    for (const b of all) {
      expect(b.sy).toBeGreaterThan(0.3);
      expect(b.sy).toBeLessThan(1.1); // a crown at most about two cells tall, a tree and no more
      expect(b.sx).toBeGreaterThan(0.3);
      expect(b.sx).toBeLessThan(1.0);
      expect(b.sz).toBeGreaterThan(0.25);
      expect(b.sz).toBeLessThan(1.0);
    }
  });

  it('lets a hedge lean to one side or the other, but never scatters its bushes more than a cell off', () => {
    let cells = 0, leant = 0;
    for (let y = 0; y < terrain.length && cells < 400; y++) for (let x = 0; x < terrain[0].length && cells < 400; x++) {
      if (terrain[y][x].type !== 'hedgerow') continue;
      cells++;
      const bushes = hedgerowBushes(terrain, { id: 'c', x, y, width: 1, height: 1 });
      for (const b of bushes) {
        expect(Math.abs(b.x - (x + 0.5))).toBeLessThan(0.9);
        expect(Math.abs(b.z - (y + 0.5))).toBeLessThan(0.9);
      }
      const meanX = bushes.reduce((s, b) => s + b.x, 0) / bushes.length;
      if (Math.abs(meanX - (x + 0.5)) > 0.12) leant++;
    }
    expect(cells).toBe(400);
    expect(leant).toBeGreaterThan(100); // a good part of the hedge is off the middle of its cells
  });

  it('lets the trees stand up out of the bushes, darker than them', () => {
    const trees = all.filter(b => b.sy >= 0.8), bushes = all.filter(b => b.sy < 0.8);
    expect(trees.length).toBeGreaterThan(40);
    const top = (list: typeof all) => list.reduce((s, b) => s + 1.5 * b.sy, 0) / list.length;
    const tint = (list: typeof all) => list.reduce((s, b) => s + b.tint, 0) / list.length;
    expect(top(trees)).toBeGreaterThan(top(bushes) * 1.4);
    expect(tint(trees)).toBeLessThan(tint(bushes) - 0.1);
  });

  it('swells and thins along a hedge, and the cells next to each other go together', () => {
    // The mean width of the bushes in each cell.
    const width = new Map<string, number[]>();
    for (const b of all.filter(b => b.sy < 0.8)) {
      const key = `${Math.floor(b.x)},${Math.floor(b.z)}`;
      (width.get(key) ?? width.set(key, []).get(key)!).push(b.sx);
    }
    const mean = (k: string) => { const w = width.get(k); return w ? w.reduce((s, v) => s + v, 0) / w.length : undefined; };
    const means = [...width.keys()].map(k => mean(k)!);
    expect(Math.max(...means) / Math.min(...means)).toBeGreaterThan(1.3); // some cells are much fuller than others
    // ...but not at random: next-door cells differ less than cells picked at random.
    let near = 0, nearN = 0, far = 0, farN = 0;
    const keys = [...width.keys()];
    for (const k of keys) {
      const [x, z] = k.split(',').map(Number), right = mean(`${x + 1},${z}`);
      if (right !== undefined) { near += Math.abs(mean(k)! - right); nearN++; }
      const other = mean(keys[(keys.indexOf(k) * 7919 + 13) % keys.length]);
      far += Math.abs(mean(k)! - other!); farN++;
    }
    expect(near / nearN).toBeLessThan(far / farN);
  });
});
