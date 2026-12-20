import * as THREE from 'three';
import { finishes, surfaces, type Cladding } from './buildingMaterials';
import { TerrainCell } from '../game/types';

/**
 * Poly Haven ground sets in public/assets/textures/<name>/{diffuse,normal,roughness}.jpg.
 * Splat order matters: the mesh carries two vec3 weight attributes,
 * splatA = (grass, field, forest_floor), splatB = (dirt, gravel, asphalt).
 */
export const SURFACES = ['grass', 'field', 'forest_floor', 'dirt', 'gravel', 'asphalt'] as const;
export type Surface = typeof SURFACES[number];

/** World units (terrain cells) covered by one texture tile. */
export const TILE_CELLS = 3.5;

const cache = new Map<string, THREE.Texture>();
const pending = new WeakMap<THREE.Texture, Promise<void>>();
const loader = new THREE.TextureLoader();

const FALLBACK_COLORS: Record<Surface, string> = {
  grass: '#85905d', field: '#b0a376', forest_floor: '#75664f',
  dirt: '#7a6647', gravel: '#a49c90', asphalt: '#555957',
};

/** Keep the terrain visible while the JPGs load, including on a slow connection. */
function fallbackImage(surface: Surface, kind: 'diffuse' | 'normal' | 'roughness') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = kind === 'normal' ? '#8080ff' : kind === 'roughness' ? '#ffffff' : FALLBACK_COLORS[surface];
  ctx.fillRect(0, 0, 1, 1);
  return canvas;
}

export function groundTex(surface: Surface, kind: 'diffuse' | 'normal' | 'roughness'): THREE.Texture {
  return loadSurface(`textures/${surface}/${kind}`, surface, kind);
}

export function hardscapeTex(surface: 'paving' | 'verge') {
  return loadSurface(`textures/${surface}`, 'gravel', 'diffuse');
}

export function buildingNormal(finish: Cladding) {
  return loadSurface(`buildings/${surfaces[finish]}_normal`, 'gravel', 'normal');
}

function loadSurface(key: string, surface: Surface, kind: 'diffuse' | 'normal' | 'roughness') {
  let t = cache.get(key);
  if (!t) {
    let finish!: () => void;
    const ready = new Promise<void>(resolve => { finish = resolve; });
    t = loader.load(`${import.meta.env.BASE_URL}assets/${key}.jpg`, loaded => {
      // Upload the decoded full-resolution image before displaying the battlefield.
      loaded.dispose();
      loaded.needsUpdate = true;
      finish();
    }, undefined, () => {
      console.warn(`Ground texture unavailable: ${key}; using its fallback.`);
      finish(); // Failed optional textures must never trap the player on loading.
    });
    t.image = fallbackImage(surface, kind);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = kind === 'diffuse' ? 4 : 2;
    t.colorSpace = kind === 'diffuse' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    pending.set(t, ready);
    cache.set(key, t);
  }
  return t;
}

// Only preload maps actually sampled by the landscape and facade shaders.
const normalSurfaces = ['grass', 'asphalt', 'gravel'] as const;
export const GROUND_MAP_COUNT = SURFACES.length + normalSurfaces.length + 1 + 2 + finishes.length;

export async function preloadGroundTextures(onEach?: () => void): Promise<void> {
  const maps = [
    ...SURFACES.map(s => groundTex(s, 'diffuse')),
    ...normalSurfaces.map(s => groundTex(s, 'normal')),
    groundTex('dirt', 'roughness'), hardscapeTex('paving'), hardscapeTex('verge'),
    ...finishes.map(buildingNormal),
  ];
  await Promise.all(maps.map(map => pending.get(map)!.then(onEach)));
}

/** Which texture a cell's soil uses (visual only — no gameplay effect). */
export function surfaceFor(c: TerrainCell, regional: boolean): Surface {
  if (c.yard === 'courtyard') return 'gravel';
  if (c.yard === 'garden' || c.yard === 'orchard') return 'field';
  if (regional && c.roadName) return 'grass';
  switch (c.type) {
    case 'open': case 'hedgerow': return 'grass';
    case 'tall_grass': return 'field';
    case 'forest': return 'forest_floor';
    case 'road': return 'asphalt';
    case 'gravel': case 'rubble': case 'urban': return 'gravel';
    default: return 'dirt'; // mud, crater, trench, wall, sandbag, water bed
  }
}
