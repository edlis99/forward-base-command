import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import GameUI from '../components/GameUI';
import type { GameState, InputState } from '../game/types';

type BattleRefs = { gameStateRef: { current: GameState }; inputRef: { current: InputState } };
const capture = vi.hoisted(() => ({ scene: null as BattleRefs | null }));
vi.mock('../scene3d/Scene3D', () => ({ default: (props: BattleRefs) => { capture.scene = props; return null; } }));
vi.mock('../components/MissionSelect', () => ({ default: ({ onStart }: { onStart: (mission: { id: string }, side: string) => void }) =>
  <button onClick={() => onStart({ id: 'raas' }, 'aster')}>Play</button> }));
vi.mock('../components/GameHUD', () => ({ default: ({ onExit }: { onExit: () => void }) =>
  <button onClick={onExit}>Abort</button> }));
vi.mock('../components/LoadingOverlay', () => ({ default: () => null }));
vi.mock('../components/DeploymentScreen', () => ({ default: () => null }));
vi.mock('../components/MissionSummary', () => ({ default: () => null }));
vi.mock('../scene3d/preloadVisuals', () => ({ preloadFirstBattleVisuals: async () => {} }));
vi.mock('../game/engine', () => ({
  createInitialState: () => ({ units: [], time: 1 }),
  createInputState: () => ({ keys: new Set<string>() }),
}));

it('lets the outgoing canvas finish its frame without handing it the next battle', async () => {
  render(<GameUI />);
  const deploy = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await screen.findByRole('button', { name: 'Abort' });
    return capture.scene!;
  };
  const old = await deploy();
  const first = old.gameStateRef.current;
  fireEvent.keyDown(window, { key: 'w' });
  fireEvent.click(screen.getByRole('button', { name: 'Abort' }));
  expect(old.gameStateRef.current).toBe(first);
  expect(first.time).toBe(1);
  const next = await deploy();
  expect(next.gameStateRef.current).not.toBe(first);
  expect(old.gameStateRef.current).toBe(first);
  expect(old.inputRef.current.keys.has('w')).toBe(true);
  expect(next.inputRef.current.keys.size).toBe(0);
});
