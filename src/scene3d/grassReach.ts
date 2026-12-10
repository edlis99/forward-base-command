import type { MapSection } from './mapSections';

/** Camera height (cells) above which the grass layers are gone, and below which they have their full height. */
export const SHOW_BELOW = 36, FULL_BELOW = 26;

const smooth = (x: number, from: number, to: number) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How much of the grass's height shows with the camera `h` cells up: all of it below 26, none above 36. */
export const shellFade = (h: number) => 1 - smooth(h, FULL_BELOW, SHOW_BELOW);

/**
 * How far (cells) from the point the camera looks at the grass layers reach: 16 close in, 48 further out, eased
 * between 12 and 16 cells up (it used to jump at 14, the whole sward appearing at once). The grass tapers off
 * over the outer 40 % of it.
 */
export const shellRadius = (h: number) => 16 + 32 * smooth(h, 12, 16);

/** The distance (cells) from a point to a map section's rectangle: 0 anywhere inside it. */
export function distanceToSection(section: MapSection, x: number, z: number) {
  const dx = Math.max(section.x - x, 0, x - (section.x + section.width));
  const dz = Math.max(section.y - z, 0, z - (section.y + section.height));
  return Math.hypot(dx, dz);
}
