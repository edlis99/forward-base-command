import { describe, expect, it } from 'vitest';
import type { TerrainCell } from '../game/types';
import { underLeaves } from '../scene3d/canopyReveal';

// 7 x 5 of open ground, with a wood at (1,1) and a hedgerow at (5,3).
const grid = (): TerrainCell[][] => {
  const g: TerrainCell[][] = Array.from({ length: 5 }, () => Array.from({ length: 7 }, () => ({ type: 'open' }) as TerrainCell));
  g[1][1] = { type: 'forest' } as TerrainCell;
  g[3][5] = { type: 'hedgerow' } as TerrainCell;
  return g;
};

describe('which soldiers have leaves over them', () => {
  const terrain = grid();

  it('is true in a wood and in a hedgerow cell', () => {
    expect(underLeaves(terrain, 1.5, 1.5)).toBe(true);
    expect(underLeaves(terrain, 5.5, 3.5)).toBe(true);
  });

  it('is true in the cell next to either, where a hedge that leans or a wood edge still covers him', () => {
    for (const [x, z] of [[0.5, 1.5], [2.5, 1.5], [1.5, 0.5], [1.5, 2.5], [4.5, 3.5], [6.5, 3.5], [5.5, 2.5], [5.5, 4.5]]) expect(underLeaves(terrain, x, z)).toBe(true);
  });

  it('is false on open ground, and on a cell only touching a wood or a hedge by its corner', () => {
    expect(underLeaves(terrain, 3.5, 3.5)).toBe(false);
    expect(underLeaves(terrain, 2.5, 2.5)).toBe(false); // diagonal to the wood
    expect(underLeaves(terrain, 4.5, 4.5)).toBe(false); // diagonal to the hedge
  });

  it('is false off the edge of the map', () => {
    expect(underLeaves(terrain, -3.5, 2.5)).toBe(false);
    expect(underLeaves(terrain, 3.5, 9.5)).toBe(false);
    expect(underLeaves(terrain, 0.5, -0.5)).toBe(false);
  });
});
