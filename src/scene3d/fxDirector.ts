import { FxDirector } from './combatFx';
import { surfaceY } from './terrainHeight';

/**
 * The combat effects of the one battle on screen: the scene draws this director's particles (CombatFx), and a test
 * page can reach the same pool by importing it.
 */
export const fxDirector = new FxDirector(surfaceY);
