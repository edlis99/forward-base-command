import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PerspectiveCamera, Frustum, Matrix4, Box3, Vector3 } from 'three';
import { CameraSettings } from '../components/CameraSettings';
import { cameraFraming, CLASSIC_TILT, clearRoofs, DEFAULT_TILT, readTilt } from '../scene3d/cameraTilt';
import { TerrainStream } from '../scene3d/terrainStream';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import type { TerrainCell } from '../game/types';

afterEach(() => {
  cleanup();
  localStorage.removeItem('combatZone.cameraTilt');
});

describe('adjustable tactical camera', () => {
  it('persists presets, slider and shortcut changes and ignores malformed settings', () => {
    localStorage.setItem('combatZone.cameraTilt', 'bad');
    const tilt = { current: readTilt() };
    expect(tilt.current).toBe(DEFAULT_TILT);
    render(<CameraSettings tilt={tilt} />);
    fireEvent.click(screen.getByRole('button', { name: 'Camera settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Classic' }));
    expect(readTilt()).toBe(CLASSIC_TILT);
    fireEvent.change(screen.getByRole('slider'), { target: { value: '38' } });
    expect(readTilt()).toBe(38);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('slider')).toBeNull();
    fireEvent.keyDown(window, { key: '[' });
    expect(tilt.current).toBe(33);
    fireEvent.keyDown(window, { key: '[' });
    expect(readTilt()).toBe(30);
  });

  it('preserves the original overview and never aims above the horizon', () => {
    for (const distance of [1.6, 12, 32, 54, 80, 120, 400]) {
      const classic = cameraFraming(distance, CLASSIC_TILT);
      expect(classic.back).toBeCloseTo(.55 * distance);
      expect(classic.height).toBeCloseTo(.85 * distance);
      expect(classic.fov).toBe(50);
      for (const angle of [30, 35, 44, 57, 75]) {
        const pose = cameraFraming(distance, angle);
        expect(Math.atan2(pose.height, pose.back) * 180 / Math.PI).toBeGreaterThan(pose.fov / 2 + 10);
        if (distance > 96 && angle < 57) expect(pose).toEqual(classic);
      }
    }
  });

  it('keeps a low camera out of the upper floors, then releases it beyond the plot', () => {
    const tower = { type: 'urban', estate: { style: 'flats', floors: 9, angle: 0, cx: 1.5, cz: .5, span: 3 } } as TerrainCell;
    const board = [[tower, tower, tower]];
    const eye = (z: number) => clearRoofs(board, 1.5, z, .8, () => .1);
    expect(eye(.5)).toBeGreaterThan(2);
    expect(eye(1.3)).toBeLessThan(eye(.5));
    expect(eye(1.3)).toBeGreaterThan(.8);
    expect(eye(2.5)).toBe(.8);
  });

  it('waits for terrain when opening the lens without changing zoom', () => {
    const stream = new TerrainStream();
    const camera = new PerspectiveCamera(50, 2, .1, 4500);
    const view = new Frustum(), matrix = new Matrix4();
    const boxes = MAP_SECTIONS.map(s => new Box3(new Vector3(s.x, 0, s.y), new Vector3(s.x + s.width, 0, s.y + s.height)));
    let angle = 30;
    function frame(target: number) {
      const start = angle;
      stream.position(camera, 32, 32, (d, t) => {
        angle = start + (target - start) * t;
        const { back, height, fov } = cameraFraming(d, angle);
        camera.fov = fov;
        camera.updateProjectionMatrix();
        camera.position.set(213, height, 161 + back);
        camera.lookAt(213, 0, 161);
        camera.updateMatrixWorld();
      }, target !== start);
    }
    frame(angle);
    stream.ready = new Set(stream.sections());
    for (const target of [75, 30, 57]) {
      for (let f = 0; f < 15; f++) {
        frame(target);
        view.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        expect(MAP_SECTIONS.filter((s, i) => !stream.ready.has(s) && view.intersectsBox(boxes[i]))).toEqual([]);
        if (f % 3 === 2) stream.ready = new Set(stream.sections());
      }
      expect(angle).toBe(target);
    }
  });
});
