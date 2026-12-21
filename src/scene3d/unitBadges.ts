import { getTerrainAt } from '../game/terrain';
import { controllable } from '../game/selection';
import { isGarrisoned } from '../game/units';
import type { GameState, Unit } from '../game/types';

/** One marker for a garrison. Keep partial selections distinct so the player
 * can still identify and move a subset selected from the roster. */
export function unitBadgesFor(state: GameState) {
  const badges: { unit: Unit; ids: string[] }[] = [];
  const buildings = new Map<string, string[]>();
  for (const unit of state.units) {
    if (!controllable(unit)) continue;
    if (state.defence && unit.type === 'infantry') {
      const cell = getTerrainAt(state.terrain, unit.pos.x, unit.pos.y);
      if (isGarrisoned(state, unit, cell)) {
        const x = cell.estate?.x ?? Math.floor(unit.pos.x / state.cellSize);
        const z = cell.estate?.z ?? Math.floor(unit.pos.y / state.cellSize);
        const key = `${x},${z},${unit.selected}`;
        const group = buildings.get(key);
        if (group) { group.push(unit.id); continue; }
        const ids = [unit.id];
        buildings.set(key, ids);
        badges.push({ unit, ids });
        continue;
      }
    }
    badges.push({ unit, ids: [unit.id] });
  }
  return badges;
}
