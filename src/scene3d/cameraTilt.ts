import type { TerrainCell } from '../game/types';
import { METRE } from './worldScale';
import { STOREY } from './streetBuildings';

export const MIN_TILT = 30, DEFAULT_TILT = 35, CLASSIC_TILT = 57, MAX_TILT = 75;
const key = 'combatZone.cameraTilt';
export const clampTilt = (n: number) => Number.isFinite(n)
  ? Math.max(MIN_TILT, Math.min(MAX_TILT, Math.round(n))) : DEFAULT_TILT;

export function readTilt() {
  try {
    const value = localStorage.getItem(key);
    return value?.trim() ? clampTilt(Number(value)) : DEFAULT_TILT;
  } catch { return DEFAULT_TILT; }
}
export function saveTilt(value: number) {
  try { localStorage.setItem(key, String(clampTilt(value))); }
  catch { /* The in-memory setting still works. */ }
}

/** Degrees down from the horizon. Tighten the lens at street level so the
 * skyline stays inside the streamed map. Restore the original overview at
 * long range, without overwriting the player's preference. */
export function cameraFraming(distance: number, tilt: number) {
  const t = Math.max(0, Math.min(1, (distance - 32) / 64));
  const angle = tilt + Math.max(0, CLASSIC_TILT - tilt) * t * t * (3 - 2 * t);
  const low = Math.max(0, (CLASSIC_TILT - angle) / (CLASSIC_TILT - MIN_TILT));
  const fov = 50 - 17 * low;
  const radius = Math.hypot(.85, .55) * distance;
  const radians = angle === CLASSIC_TILT ? Math.atan2(.85, .55) : angle * Math.PI / 180;
  return { back: Math.cos(radians) * radius, height: Math.sin(radians) * radius, fov };
}

/** Lift the eye over nearby roofs at the last few zoom stops. Fade the
 * clearance across plot boundaries so rotating past a tower feels smooth. */
export function clearRoofs(board: TerrainCell[][], x: number, z: number, floor: number,
  ground: (x: number, z: number) => number) {
  let safe = floor;
  for (let j = Math.floor(z) - 1; j <= Math.floor(z) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const cell = board[j]?.[i];
      if (cell?.type !== 'urban') continue;
      const site = cell.estate;
      const dx = x - (site?.cx ?? i + .5 + (cell.buildingOffset?.[0] ?? 0));
      const dz = z - (site?.cz ?? j + .5 + (cell.buildingOffset?.[1] ?? 0));
      const a = site?.angle ?? cell.propAngle ?? 0;
      const u = Math.abs(dx * Math.cos(a) + dz * Math.sin(a)) - (site?.span ?? 1) / 2;
      const v = Math.abs(dz * Math.cos(a) - dx * Math.sin(a)) - .5;
      const fade = Math.max(0, Math.min(1, Math.max(u, v) / .7));
      const roof = site?.style === 'flats' ? site.floors * STOREY + (site.floors === 3 ? 5 : 3)
        : cell.buildingKind === 'church' ? 29 : site || cell.buildingKind === 'block' ? 19 : 14;
      const top = ground(site?.cx ?? i + .5, site?.cz ?? j + .5) + roof * METRE + .13;
      safe = Math.max(safe, floor + (top - floor) * (1 - fade * fade * (3 - 2 * fade)));
    }
  }
  return safe;
}
