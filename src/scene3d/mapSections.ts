import { MAP_COLS, MAP_ROWS } from '../game/constants';

export interface MapSection { id: string; x: number; y: number; width: number; height: number; }
export const SECTION_SIZE = 32;
export function mapSections(width = MAP_COLS, height = MAP_ROWS): MapSection[] {
  const sections: MapSection[] = [];
  for (let y = 0; y < height; y += SECTION_SIZE) for (let x = 0; x < width; x += SECTION_SIZE) {
    sections.push({ id: `${x}:${y}`, x, y, width: Math.min(SECTION_SIZE, width - x), height: Math.min(SECTION_SIZE, height - y) });
  }
  return sections;
}
export const MAP_SECTIONS = mapSections();

/** Keep a small strip of recently visited sections mounted, but hidden.
 * A short camera reversal can then reuse road textures and ground buffers.
 * A teleport or a jump to the overview discards the old strip entirely. */
export function retainSections(next: MapSection[], previous: MapSection[]) {
  const active = new Set(next);
  if (!next.length || next.length > 24 || !previous.some(section => active.has(section))) return next;
  const mounted = next.slice();
  for (const section of previous) {
    if (active.has(section)) continue;
    mounted.push(section);
    if (mounted.length === next.length + 4) break;
  }
  return mounted;
}
