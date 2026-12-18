import type { UnitType } from '../game/types';

/** Shared space for vehicles, people, doors and all building profiles. */
export const METRE = 1 / 16;
export const MODEL_SIZE = { infantry: .27, tank: .83 };
export const UNIT_SCALE: Record<UnitType, number> = {
  infantry: 1.84 * METRE / MODEL_SIZE.infantry,
  tank: .60, apc: .60, helicopter: .70,
};
