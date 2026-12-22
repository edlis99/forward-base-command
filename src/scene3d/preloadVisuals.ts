import { useSyncExternalStore } from 'react';
import { GROUND_MAP_COUNT, preloadGroundTextures } from './groundTextures';

// Critical resources are fetched and decoded while the mission remains in its
// briefing/loading screen. Browser cache is then reused by Three's loaders.
// Optional files can fail without preventing combat; local 3D trees still render.
// Each file carries its size in KB (about), so the loading bar moves with the bytes, not with the file count.
const imagePaths: ReadonlyArray<readonly [string, number]> = [
  ['assets/buildings/wood_siding.jpg', 490],
  ['assets/buildings/wood_weathered.jpg', 590],
  ['assets/buildings/brick_red.jpg', 280],
  ['assets/buildings/concrete.jpg', 910],
  ['assets/buildings/roof_clay.jpg', 860],
  ['assets/buildings/roof_slate.jpg', 640],
  ['assets/buildings/roof_corrugated.jpg', 700],
  ['assets/nature/shrub/Textures/shrub_foliage.png', 640],
  ['assets/nature/grass/Textures/grass_blades.png', 720],
  ['assets/nature/grass/Textures/grass_card.png', 151],
  // These species-specific leaf and bark maps are also consumed by useLoader
  // in VolumetricTrees. Decode them before entering combat.
  ['assets/nature/pine/Textures/pine_bark.png', 390],
  ['assets/nature/trees/spruce_bark.svg', 75],
  ['assets/nature/trees/birch_bark.svg', 90],
  ['assets/nature/trees/oak_bark.svg', 75],
  ['assets/nature/trees/alder_bark.svg', 75],
  ['assets/nature/trees/pine_leaves.png', 260],
  ['assets/nature/trees/spruce_leaves.png', 260],
  ['assets/nature/trees/birch_leaves.png', 190],
  ['assets/nature/trees/oak_leaves.png', 205],
  ['assets/nature/trees/alder_leaves.png', 170],
  // Lake normal maps are decoded before the 3D map appears.
  ['assets/water/lake_ripples_a.png', 105],
  ['assets/water/lake_ripples_b.png', 120],
];
const modelPaths: ReadonlyArray<readonly [string, number]> = [
  ['assets/nature/shrub/shrub.obj', 495],
  ['assets/nature/pine/pine.obj', 2880],
  ['assets/nature/grass/grass.obj', 165],
  ['assets/nature/fern_02/fern_02_1k.gltf', 6],
  ['assets/nature/fern_02/fern_02.bin', 175],
  ['assets/factions/aster-rifleman-detailed.glb', 780],
  ['assets/factions/union-rifleman.glb', 1525],
  ['assets/factions/field-heads.glb', 507],
  ['assets/factions/tank-hull.glb', 45],
];
/** Terrain, courtyard textures and the shared facade normal maps. */
const GROUND_KB = 9400;

// ---------- Progress ----------
let doneKb = 0, totalKb = 0;
const listeners = new Set<() => void>();
const advance = (kb: number) => { doneKb += kb; listeners.forEach(fn => fn()); };
/** How much of the first battle's files have arrived, 0 to 100 (0 until the preload starts). */
export const preloadPercent = () => totalKb ? Math.min(100, Math.floor(doneKb / totalKb * 100)) : 0;
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const usePreloadPercent = () => useSyncExternalStore(subscribe, preloadPercent, preloadPercent);

const url = (path: string) => `${import.meta.env.BASE_URL}${path}`;
function decodeImage([path, kb]: readonly [string, number]): Promise<void> {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => { advance(kb); resolve(); };
    image.onerror = () => { console.warn('Optional map texture unavailable:', path); advance(kb); resolve(); };
    image.src = url(path);
  });
}
async function cacheModel([path, kb]: readonly [string, number]): Promise<void> {
  try {
    const response = await fetch(url(path));
    if (!response.ok) console.warn('Optional game model unavailable:', path);
    // Consume the body so the browser cache has the complete resource.
    else await response.arrayBuffer();
  } catch (error) {
    console.warn('Optional game model could not be preloaded:', path, error);
  }
  advance(kb);
}
let preparation: Promise<void> | null = null;
/**
 * Fetches everything the first battle needs. Safe to call early and often: it runs once, so the menu can start it
 * while the player reads, and the deploy button then waits only for what is left.
 */
export function preloadFirstBattleVisuals(): Promise<void> {
  if (!preparation) {
    totalKb = GROUND_KB + [...imagePaths, ...modelPaths].reduce((sum, [, kb]) => sum + kb, 0);
    preparation = Promise.all([
      preloadGroundTextures(() => advance(GROUND_KB / GROUND_MAP_COUNT)),
      ...imagePaths.map(decodeImage),
      ...modelPaths.map(cacheModel),
    ]).then(() => undefined).catch(error => {
      // Avoid a permanently blocked start on a broken optional download.
      console.warn('Map preload failed; renderer will keep local fallbacks.', error);
    });
  }
  return preparation;
}
