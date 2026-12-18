import type { TerrainCell } from '../game/types';
import { SETTLEMENTS } from '../game/maps/settlements';
import { hash2 } from './terrainHeight';

type Pair = [number, number];
export interface Driveway { from: Pair; to: Pair; paved: boolean }
export interface Lot {
  x: number; z: number; angle: number; halfWidth: number; back: number; front: number; gateX: number;
}

/** Front gardens, measured along the actual house axes. Driveways and fences
 * share the same origin. The garden stops before the kerb on short plots. */
export function houseLot(cell: TerrainCell, x: number, z: number, drive?: Driveway): Lot {
  const angle = cell.propAngle ?? 0;
  const px = x + .5 + (cell.buildingOffset?.[0] ?? 0), pz = z + .5 + (cell.buildingOffset?.[1] ?? 0);
  const road = drive ? (drive.to[1] - pz) * Math.cos(angle) - (drive.to[0] - px) * Math.sin(angle) : .93;
  const detached = cell.buildingKind === 'house' || cell.buildingKind === 'brick';
  const front = Math.max(.28, Math.min(1.05, road - .26));
  // The drive can join an oblique street. Intersect it with the gate in
  // local coordinates rather than cutting a hole exactly in the centre.
  const side = drive ? (drive.to[0] - px) * Math.cos(angle) + (drive.to[1] - pz) * Math.sin(angle) : 0;
  const gateX = side * (front - .2) / Math.max(.08, road - .2);
  return { x: px, z: pz, angle, halfWidth: detached ? .40 + hash2(x + 22, z + 33) * .075 : .51,
    back: .515, front, gateX };
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const towns = new Map(SETTLEMENTS.map(t => [t.id as string, t]));

/** Extend the existing junction texture, no extra sampler or ground draw.
 * R = junction, G = built-up area, B = ambient ground light, A = hardstanding.
 * Stamp neighbouring plots across the gutter so panning never cuts off a path. */
export function parcelMask(terrain: TerrainCell[][] | undefined, drives: Driveway[], junctions: Uint8Array,
  ox: number, oz: number, w: number, h: number, res: number) {
  const pixels = new Uint8Array(w * h * 4);
  for (let i = 0; i < junctions.length; i++) {
    pixels[i * 4] = junctions[i];
    pixels[i * 4 + 2] = 255;
  }
  if (!terrain) return pixels;
  const drivesByHouse = new Map<TerrainCell, Driveway>();
  for (const drive of drives) {
    const [x, z] = drive.from, cell = terrain[Math.floor(z)]?.[Math.floor(x)];
    if (cell) drivesByHouse.set(cell, drive);
  }
  const stamp = (x: number, z: number, radius: number, fn: (i: number, dx: number, dz: number) => void) => {
    const u = (x - ox) * res - .5, v = (z - oz) * res - .5;
    const startX = Math.max(0, Math.ceil(u - radius * res)), endX = Math.min(w - 1, Math.floor(u + radius * res));
    const startZ = Math.max(0, Math.ceil(v - radius * res)), endZ = Math.min(h - 1, Math.floor(v + radius * res));
    for (let j = startZ; j <= endZ; j++) for (let k = startX; k <= endX; k++)
      fn((j * w + k) * 4, (k - u) / res, (j - v) / res);
  };
  // Larger areas have pavements and kerbs. The smaller villages keep grass verges.
  for (const t of SETTLEMENTS) {
    if (Math.abs(t.x - ox - w / res / 2) > t.rx + w / res / 2 || Math.abs(t.y - oz - h / res / 2) > t.ry + h / res / 2) continue;
    const intensity = t.size === 'centre' ? 255 : t.size === 'town' ? 185 : 99;
    stamp(t.x, t.y, Math.max(t.rx, t.ry), (i, dx, dz) => {
      const d = (dx / t.rx) ** 2 + (dz / t.ry) ** 2;
      pixels[i + 1] = Math.max(pixels[i + 1], intensity * clamp((.97 - d) * 1.86));
    });
  }
  for (let z = Math.max(0, oz - 3); z < Math.min(terrain.length, oz + h / res + 3); z++) {
    for (let x = Math.max(0, ox - 3); x < Math.min(terrain[z].length, ox + w / res + 3); x++) {
      const c = terrain[z][x];
      if (c.type === 'forest' || c.type === 'hedgerow') {
        // Ground beneath canopies goes dark even with low-cost shadows.
        const wood = c.type === 'forest';
        stamp(x + .5, z + .5, 1.16, (i, dx, dz) => {
          const dist = (dx * dx + dz * dz) * (wood ? .78 : 1.36);
          pixels[i + 2] = Math.min(pixels[i + 2], 255 - (wood ? 158 : 111) * clamp(1.23 - dist * 1.29));
        });
        continue;
      }
      if (!c.yard && c.type !== 'urban') continue;
      const lot = houseLot(c, x, z, drivesByHouse.get(c)), a = Math.cos(lot.angle), b = Math.sin(lot.angle);
      const yard = !!c.yard, hard = c.yard === 'courtyard' || ['church', 'civic', 'block', 'workshop'].includes(c.buildingKind ?? '');
      const shade = 173 + hash2(x + 37, z) * 49;
      const urban = towns.get(c.settlementId ?? '')?.size === 'centre';
      stamp(lot.x, lot.z, 1.82, (i, dx, dz) => {
        const u = Math.abs(dx * a + dz * b), v = -dx * b + dz * a;
        const edge = Math.min(lot.halfWidth - u, lot.back + v, (yard ? .47 : lot.front) - v);
        pixels[i + 1] = Math.max(pixels[i + 1], (urban ? 224 : 118) * clamp(1.22 + edge));
        if (edge < -.11) return;
        const fill = clamp(.5 + edge * 10);
        const rim = clamp(1 - Math.abs(edge) * 9.5);
        // Darken the foot of the wall and the grass under a boundary fence.
        const foundation = yard ? 0 : clamp(1.1 + Math.min(.25 - u, .34 - Math.abs(v + .13)) * 6);
        pixels[i + 2] = Math.min(pixels[i + 2], 255 - (255 - shade) * fill - 49 * rim - 76 * foundation);
        if (hard) pixels[i + 3] = Math.max(pixels[i + 3], fill * (yard ? 141 : 185));
        if (!yard && !hard && (c.buildingKind === 'house' || c.buildingKind === 'brick')) {
          // A narrow path turns from the front gate to the side porch.
          const side = dx * a + dz * b;
          const path = Math.min(Math.abs(v - .255) + Math.max(0, -side, side - .36),
            Math.abs(side - .36) + Math.max(0, -.10 - v, v - .255));
          pixels[i + 3] = Math.max(pixels[i + 3], fill * clamp(1.24 - path * 11) * 157);
        }
      });
    }
  }
  for (const d of drives) {
    const [x, z] = d.from, dx = d.to[0] - x, dz = d.to[1] - z;
    const len = Math.hypot(dx, dz);
    if (len < .001) continue;
    const ux = dx / len, uz = dz / len;
    const radius = d.paved ? .088 : .076;
    stamp(x + dx * .5, z + dz * .5, len * .5 + .21, (i, rx, rz) => {
      const side = Math.abs(rx * uz - rz * ux);
      const end = Math.max(0, Math.abs(rx * ux + rz * uz) - len * .5);
      const cover = clamp(.5 + (radius - Math.sqrt(side * side + end * end)) * res);
      pixels[i + 3] = Math.max(pixels[i + 3], cover * (d.paved ? 245 : 198));
    });
  }
  return pixels;
}
