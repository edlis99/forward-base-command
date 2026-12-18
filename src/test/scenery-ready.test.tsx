import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import StartupGate, { PendingScenery } from '../scene3d/StartupGate';

const canvas = vi.hoisted(() => {
  const state = { gl: { domElement: { dataset: {} as DOMStringMap } } };
  return { state, frame: (_state: typeof state) => {}, store: { getState: () => state } };
});
vi.mock('@react-three/fiber', () => ({
  useFrame: (frame: typeof canvas.frame) => { canvas.frame = frame; },
  useStore: () => canvas.store,
}));

it('waits for all suspended map layers and three complete frames, then releases the battle once', () => {
  const ready = vi.fn();
  const data = canvas.state.gl.domElement.dataset;
  const draw = (count: number) => { for (let i = 0; i < count; i++) canvas.frame(canvas.state); };
  const scene = (waiting: number) => <>
    <StartupGate onLinked={() => {}} onReady={ready} />
    {waiting > 0 && <PendingScenery />}
    {waiting > 1 && <PendingScenery />}
  </>;
  const { rerender, unmount } = render(scene(0));
  draw(5);
  expect(ready).not.toHaveBeenCalled();
  data.terrainSections = '12';
  draw(2);
  rerender(scene(2));
  draw(4);
  expect(data.pendingScenery).toBe('2');
  rerender(scene(1));
  draw(4);
  expect(data.pendingScenery).toBe('1');
  expect(ready).not.toHaveBeenCalled();
  rerender(scene(0));
  draw(2);
  expect(ready).not.toHaveBeenCalled();
  draw(1);
  expect(ready).toHaveBeenCalledOnce();
  rerender(scene(1));
  draw(4);
  rerender(scene(0));
  draw(4);
  expect(ready).toHaveBeenCalledOnce();
  unmount();
  expect(data.pendingScenery).toBeUndefined();
});
