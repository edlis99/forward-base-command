import type { TerrainCell } from '../game/types';
import type { TreePlacement } from './VolumetricTrees';
import { groundHeightAt, hash2 } from './terrainHeight';
import { drivewayFor, roadEdgeAt } from './roadMaterial';
import { settlementAt } from '../game/maps/settlements';
import { onPondWalk, POND_WALK } from '../game/maps/townPlan';
import { METRE, crossHouse } from './villagePlans';

const TAU = Math.PI * 2;

/**
 * Village trees, at real size: fruit trees in orchards and gardens (4-6 m),
 * and old birches, limes and maples beside farmhouses and work yards
 * (11-17 m). Positions use each cell's local frame as the buildings do
 * (Environment.tsx): x along the frontage, +z towards the street, metres.
 */
export function villageTrees(terrain: TerrainCell[][], x: number, z: number, out: TreePlacement[]) {
  const cell = terrain[z][x];
  if (cell.estate) return;
  const verge = cell.type === 'open' && !cell.prop && !cell.yard &&
    hash2(x + 910, z + 490) < .57 && (cell.roadName || settlementAt(x + .5, z + .5));
  if (!verge && !cell.publicSpace && !cell.yard && cell.type !== 'urban') return;
  const angle = cell.propAngle ?? 0, cos = Math.cos(angle), sin = Math.sin(angle);
  const off = cell.type === 'urban' ? cell.buildingOffset : undefined;
  const cx = x + .5 + (off?.[0] ?? 0), cz = z + .5 + (off?.[1] ?? 0);
  const r = (salt: number) => hash2(x + salt * 13, z + salt * 7);
  const plant = (lx: number, lz: number, species: TreePlacement['species'], heightM: number, widthRatio: number, salt: number) => {
    const wx = cx + (cos * lx - sin * lz) * METRE, wz = cz + (sin * lx + cos * lz) * METRE;
    const at = terrain[Math.floor(wz)]?.[Math.floor(wx)];
    // Only on this cell or open ground beside it: never on a street, in water or in another yard.
    if (!at || (at !== cell && (!(at.type === 'open' || at.type === 'tall_grass') || at.yard || at.prop || at.roadName || at.publicSpace))) return;
    if (roadEdgeAt(wx, wz, 1) > -.22) return;
    const size = heightM * METRE;
    out.push({ x: wx, z: wz, y: groundHeightAt(terrain, wx, wz) + .004, size, width: size * widthRatio,
      yaw: r(salt) * TAU, rank: r(salt + 1), species });
  };
  const shade = (lx: number, lz: number, salt: number) => {
    const k = r(salt + 2);
    if (k < .4) plant(lx, lz, 'birch', 13 + r(salt + 3) * 4, .62, salt);
    else if (k < .75) plant(lx, lz, 'oak', 12 + r(salt + 3) * 4, .9, salt);
    else plant(lx, lz, 'alder', 11 + r(salt + 3) * 3, .82, salt);
  };
  const fruit = (lx: number, lz: number, salt: number) =>
    plant(lx + (r(salt + 4) - .5) * .9, lz + (r(salt + 5) - .5) * .9, 'apple', 4.2 + r(salt + 6) * 1.6, .9 + r(salt + 7) * .2, salt);
  if (cell.publicSpace) {
    if (cell.publicSpace === 'green' && onPondWalk(x, z)) {
      // The trees frame the water from the road. Keep the centre clear.
      if (z === POND_WALK.street) shade(-5.65, 1.7, 81);
      if (z === POND_WALK.street - 1) shade(5.43, -1.6, 79);
      if (z === POND_WALK.shore + 1) shade(-5.6, -2.3, 83);
      return;
    }
    if (cell.publicSpace === 'green' || cell.publicSpace === 'court') {
      const sign = hash2(x, z) < .5 ? 1 : -1;
      shade(4.5 * sign, 4.12, 72);
      if (cell.publicSpace === 'green') shade(-4.42 * sign, -4.15, 87);
    }
    return;
  }
  if (verge) {
    // Street trees belong to the inhabited stretch, with breaks for
    // crossings, driveways, junctions and the rural portions of a route.
    const edge = roadEdgeAt(cx, cz);
    if (edge > -.32 || edge < -1.02) return;
    let homes = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const n = terrain[z + j]?.[x + i];
      if (n?.type !== 'urban') continue;
      const drive = drivewayFor(terrain, n);
      if (drive) {
        const [ax, az] = drive.from, dx = drive.to[0] - ax, dz = drive.to[1] - az;
        const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz)));
        if (Math.hypot(ax + t * dx - cx, az + t * dz - cz) < .31) return;
      }
      homes++;
    }
    if (homes >= 2) shade((r(71) - .5) * 2, (r(72) - .5) * 2, 73);
  } else if (cell.yard === 'orchard') {
    // Two loose rows of fruit trees; the beehives stand in front of them.
    [[-4.8, -5.2], [0, -5.4], [4.8, -5.0], [-2.4, -.3], [2.5, -.1]].forEach(([lx, lz], i) => {
      if (i < 4 || r(20) > .3) fruit(lx, lz, 30 + i * 9);
    });
  } else if (cell.yard === 'garden') {
    // A fruit tree or a birch in the back corner away from the granary.
    if (r(40) < .72) {
      if (r(41) < .6) fruit(-5.6, -6.4, 42);
      else shade(-5.8, -6.6, 42);
    }
  } else if (cell.yard === 'courtyard') {
    if (r(50) < .68) shade(5.4, -5.2, 51);
  } else if (cell.buildingKind === 'house' || cell.buildingKind === 'brick') {
    // An old tree beside the farmhouse, in the front garden or behind it.
    if (r(60) < (cell.buildingKind === 'house' ? .81 : .62)) {
      const wing = crossHouse(cell, x, z)?.wing;
      if (wing) shade(-Math.sign(wing) * 6.17, 5.88, 62);
      else if (r(63) < .72) shade(-6.94, r(61) < .71 ? 5.82 : -6.8, 62);
      else fruit(-6.3, 6.03, 80);
    }
  } else if (cell.buildingKind === 'church' || cell.buildingKind === 'civic') {
    shade(-6.6, 6.4, 85);
    shade(6.6, 6.4, 90);
  }
}
