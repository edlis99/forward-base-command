import { describe, expect, it } from 'vitest';
import { CELL_SIZE } from '../game/constants';
import { createInputState } from '../game/engine';
import { createUnit } from '../game/units';
import { approachFormation, followBounds, inspectedUnit, inspectionFrame, toggleInspection } from '../scene3d/selectionCamera';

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

describe('inspection camera', () => {
  it('prefers the open ramp without altering the squad or orders', () => {
    const {input, units} = setup();
    const carrier = createUnit('apc','player', 4*CELL_SIZE, 8*CELL_SIZE);
    carrier.selected = true;
    carrier.facing = Math.PI/2;
    carrier.ramp = {direction:'out', angle:1, opened:0, last:1, close:2};
    units.push(carrier);
    const before = JSON.stringify(units);
    toggleInspection(input,units);
    expect(input.followSelection).toBe(false);
    expect(inspectedUnit(input,units)).toBe(carrier);
    const frame = inspectionFrame(carrier,-.85);
    expect(frame.x).toBeCloseTo(4);
    expect(frame.z).toBeLessThan(8);
    expect(Math.cos(frame.yaw)).toBeLessThan(0);
    input.keys.add('e');
    expect(inspectedUnit(input,units)).toBe(carrier);
    expect(inspectionFrame(carrier,-.65).yaw - frame.yaw).toBeCloseTo(.2);
    toggleInspection(input,units);
    expect(inspectedUnit(input,units)).toBeNull();
    expect(JSON.stringify(units)).toBe(before);
  });

  it('never locks onto a hidden passenger, an enemy, or a casualty', () => {
    const {input, units} = setup();
    units[0].alive = false;
    units[1].insideOf = 'hidden';
    toggleInspection(input, units);
    expect(input.inspectionId).toBeUndefined();
    units[1].insideOf = null;
    toggleInspection(input, units);
    expect(inspectedUnit(input,units)).toBe(units[1]);
    units[1].alive = false;
    expect(inspectedUnit(input,units)).toBeNull();
    expect(input.inspectionId).toBeUndefined();
  });

  it('lets manual pan, the minimap and a selection change take over', () => {
    const {input, units} = setup();
    toggleInspection(input, units);
    input.keys.add('w');
    expect(inspectedUnit(input,units)).toBeNull();
    input.keys.clear();
    toggleInspection(input,units);
    input.cameraFocus = { x: 80, y: 120 };
    expect(inspectedUnit(input,units)).toBeNull();
    toggleInspection(input,units);
    expect(input.cameraFocus).toBeUndefined();
    units[0].selected = false;
    expect(inspectedUnit(input,units)).toBeNull();
  });
});
