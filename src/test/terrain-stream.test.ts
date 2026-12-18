import { describe, expect, it } from 'vitest';
import { Box3, Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { MAP_SECTIONS } from '../scene3d/mapSections';
import { TerrainStream } from '../scene3d/terrainStream';

const footprints = MAP_SECTIONS.map(s => new Box3(
  new Vector3(s.x, 0, s.y), new Vector3(s.x + s.width, 0, s.y + s.height)));

function rig(aspect: number, yaw: number) {
  const stream = new TerrainStream();
  const camera = new PerspectiveCamera(50, aspect, .1, 4500);
  let d = 32;
  const place = (r: number) => {
    camera.position.set(213 + Math.sin(yaw) * r * .55, r * .85, 161 + Math.cos(yaw) * r * .55);
    camera.lookAt(213, 0, 161);
    camera.updateMatrixWorld();
  };
  function move(target: number) {
    d = stream.position(camera, d, target, place);
    return d;
  }
  function commit() { stream.ready = new Set(stream.sections()); }
  function uncovered() {
    // Test the displayed camera, independently of the stream's preload matrix.
    const view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(
      camera.projectionMatrix, camera.matrixWorldInverse));
    return MAP_SECTIONS.filter((s, i) => !stream.ready.has(s) && view.intersectsBox(footprints[i]));
  }
  move(32);
  commit();
  return { stream, move, commit, uncovered };
}

describe('terrain loading during zoom', () => {
  it.each([[1.5, 0], [21 / 9, .8], [.55, 2.4]])(
    'keeps visible ground loaded even if commits take several frames (aspect %f, yaw %f)', (aspect, yaw) => {
      const { stream, move, commit, uncovered } = rig(aspect, yaw);
      let d = 32;
      for (let frame = 0; frame < 140 && d < 400; frame++) {
        const next = move(400);
        expect(next).toBeGreaterThanOrEqual(d);
        expect(uncovered()).toEqual([]);
        if (frame % 3 === 2) commit();
        d = next;
      }
      expect(d).toBe(400);
      expect(stream.ready.size).toBeGreaterThan(50);
    });

  it('prepares more ground even when zoom has reached the edge of ready sections', () => {
    const { stream, move, commit, uncovered } = rig(1.5, 0);
    const first = move(123);
    expect(first).toBeGreaterThan(32);
    expect(first).toBeLessThan(123);
    expect(stream.sections().length).toBeGreaterThan(stream.ready.size);
    for (let i = 0; i < 10; i++) move(123);
    expect(uncovered()).toEqual([]);
    commit();
    expect(move(123)).toBeGreaterThan(first);
    expect(uncovered()).toEqual([]);
  });

  it('keeps small wheel steps unchanged and cancels pending expansion on reversal', () => {
    const { stream, move, commit, uncovered } = rig(16 / 9, .4);
    expect(move(33)).toBe(33);
    move(240);
    const expanded = stream.sections().length;
    expect(move(8)).toBe(8);
    expect(stream.sections().length).toBeLessThan(expanded);
    commit();
    expect(uncovered()).toEqual([]);
  });
});
