import { describe, expect, it } from 'vitest';
import { CELL_SIZE } from '../game/constants';
import { createInputState } from '../game/engine';
import { createUnit } from '../game/units';
import { approachFormation, followBounds } from '../scene3d/selectionCamera';

function setup() {
  const input = createInputState();
  input.followSelection = true;
  const units = [createUnit('tank','player', 2 * CELL_SIZE, 6 * CELL_SIZE),
    createUnit('infantry','player', 5 * CELL_SIZE, 10 * CELL_SIZE),
    createUnit('infantry','enemy', 90 * CELL_SIZE, 90 * CELL_SIZE)];
  units.forEach(unit => { unit.selected = true; });
  return { input, units };
}

describe('selection camera', () => {
  it('frames living selected friendlies alone and releases when none remain', () => {
    const { input, units } = setup();
    expect(followBounds(input, units)).toEqual({ x: 3.5, z: 8, span: 5 });
    units[0].alive = false;
    expect(followBounds(input, units)).toEqual({ x: 5, z: 10, span: 0 });
    units[1].insideOf = 'transport';
    expect(followBounds(input, units)).toBeNull();
    expect(input.followSelection).toBe(false);
  });
  it('allows rotation but yields to explicit panning and the minimap', () => {
    const { input, units } = setup();
    input.keys.add('q');
    expect(followBounds(input, units)).not.toBeNull();
    input.keys.add('arrowup');
    expect(followBounds(input, units)).toBeNull();
    input.keys.clear();
    expect(followBounds(input, units)).toBeNull();
    input.followSelection = true;
    input.cameraFocus = { x: 0, y: 1 };
    expect(followBounds(input, units)).toBeNull();
    expect(input.followSelection).toBe(false);
  });
  it('eases consistently across frame rates and skips empty travel across the region', () => {
    for (const fps of [12, 30, 60, 144]) {
      const centre = { x: 0, z: 0 };
      for (let i = 0; i < fps / 2; i++) approachFormation(centre, { x: 4, z: 2 }, 8, 1 / fps);
      expect(centre.x).toBeCloseTo(4 * (1 - Math.exp(-5.5)), 6);
      approachFormation(centre, { x: 333, z: 10 }, 8, 1 / fps);
      expect(centre).toEqual({ x: 333, z: 10 });
    }
  });
});
