import { describe, expect, it } from 'vitest';
import { grassLimit, grassPatch } from '../scene3d/grassPatch';

describe('local meadow detail', () => {
  it('uses the ground texture alone in the wide view and fades in near ground level', () => {
    for (const high of [false, true]) {
      expect(grassPatch(high, 28).fade).toBe(0);
      expect(grassPatch(high, high ? 11.5 : 9).fade).toBeCloseTo(.5);
      expect(grassPatch(high, 2).fade).toBe(1);
    }
  });
  it('bounds Standard grass work even above a continuous stand of tall grass', () => {
    expect(grassLimit(false)).toBeLessThan(grassLimit(true) / 10);
    for (let height = 1; height <= 11; height += .25) {
      const {r, density} = grassPatch(false, height);
      expect(90 * Math.PI * r * r * density).toBeLessThan(grassLimit(false));
      expect(density).toBeLessThan(grassPatch(true, height).density);
    }
  });
});
