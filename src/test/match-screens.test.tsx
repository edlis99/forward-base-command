import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DeploymentScreen from '../components/DeploymentScreen';
import MissionSummary from '../components/MissionSummary';
import { leipalingisMission } from '../game/missions';
import { makeLeipalingisRaas } from '../game/maps/raasLeipalingis';
import type { GameState } from '../game/types';

vi.mock('../game/terrain', async importOriginal => ({
  ...await importOriginal<typeof import('../game/terrain')>(), generateTerrain: () => [],
}));

describe('deployment and battle results', () => {
  it('synchronises the map with the staging list and will not send an empty force', () => {
    const onStart = vi.fn();
    const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const mission = {...leipalingisMission, defaultComposition: {infantry: 1, tank: 0, apc: 0}};
    render(<DeploymentScreen mission={mission} onStart={onStart} onBack={vi.fn()} />);
    context.mockRestore();
    fireEvent.click(screen.getByRole('button', {name: 'Veršiai'}));
    expect(screen.getByRole('combobox')).toHaveValue('versiai');
    fireEvent.change(screen.getByRole('combobox'), {target: {value: 'didziasalis'}});
    expect(screen.getByRole('button', {name: 'Didžiasalis'})).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', {name: 'Decrease Infantry'}));
    const begin = screen.getByRole('button', {name: /DEPLOY/});
    expect(begin).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name: 'Increase Tanks'}));
    fireEvent.click(begin);
    expect(onStart).toHaveBeenCalledWith({town: 'didziasalis', composition: {infantry: 0, tank: 1, apc: 0}});
  });
  it('shows RAAS tickets and a draw without campaign objectives', () => {
    const mission = makeLeipalingisRaas(11);
    const state = {...mission.init(), mission, gameResult: null, time: 1800} as GameState;
    const onRetry = vi.fn();
    render(<MissionSummary gameState={state} onRetry={onRetry} onReturn={vi.fn()}/>);
    expect(screen.getByRole('dialog', {name: 'Draw'})).toHaveTextContent('Your tickets');
    expect(screen.getByText('30:00')).toBeInTheDocument();
    expect(screen.queryByText('Enemy losses')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(onRetry).toHaveBeenCalledOnce();
  });
  it('keeps the original mission results and goals in the campaign', () => {
    const state = {...leipalingisMission.init(), mission: leipalingisMission, gameResult: 'win', time: 42} as GameState;
    render(<MissionSummary gameState={state} onRetry={vi.fn()} onReturn={vi.fn()}/>);
    expect(screen.getByRole('dialog', {name: 'Victory'})).toHaveTextContent('Capture and hold Leipalingis');
    expect(screen.getByText('Enemy losses')).toBeInTheDocument();
  });
});
