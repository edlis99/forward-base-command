import { controllable } from '../game/selection';
import type { GameState } from '../game/types';

/** Use the same playable area for the map outline, unit badges and the HUD. */
export function forcePanelHeight(state: GameState) {
  return state.units.some(u => controllable(u) && (u.selected || state.selectionRoster.includes(u.id))) ? 182 : 48;
}
