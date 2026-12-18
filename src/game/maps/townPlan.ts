import type { TerrainCell, TerrainType } from '../types';
import { settlementAt } from './settlements';

export type StreetBuilding = 'flats' | 'shops' | 'terrace' | 'school';
export type PublicSpace = 'parking' | 'court' | 'walk' | 'market' | 'square' | 'green' | 'play';
export interface StreetSite {
  /** First cell (west or north end), shared centre and number of occupied cells. */
  x: number; z: number; cx: number; cz: number; span: number;
  style: StreetBuilding; floors: number; angle: number;
}
type Front = [x: number, z: number, span: number, degrees: number, style: StreetBuilding, floors: number];
type Strip = [x: number, z: number, spaces: string, degrees?: number];

// Authored frontages for the designed 440 x 320 board. Each row follows a
// particular street. The space inside a block stays open to moving units.
const frontages: Front[] = [
  // Leipalingis. The east courtyard has two long facades and a shorter return.
  [225,160,3,-92,'flats',4], [228,159,3,0,'flats',5], [228,163,3,180,'flats',4],
  [232,162,2,90,'flats',3], [225,166,3,180,'terrace',2], [229,166,2,180,'terrace',2],
  [223,168,2,83,'shops',2], [219,167,2,90,'terrace',2],
  // The market occupies the two narrow islands, across from the church.
  [219,161,2,-9,'shops',2], [220,163,3,-6,'shops',2], [222,166,2,177,'terrace',2],
  [213,154,3,177,'school',2], [210,157,2,-93,'shops',2],
  [210,160,3,-92,'terrace',2], [208,161,2,90,'flats',4],
  [205,164,2,-8,'flats',3], [208,168,3,0,'terrace',2],
  [218,157,3,-11,'terrace',2], [224,155,3,-10,'flats',3],
  [205,152,2,1,'shops',2], [206,154,2,-89,'terrace',2],
  [212,150,2,0,'terrace',2], [216,151,2,-3,'shops',2],
  // South of the market, a green between the two stairwell blocks.
  [225,169,3,1,'flats',4], [229,169,3,0,'flats',5], [225,172,3,179,'flats',3],
  [229,172,2,177,'terrace',2], [233,170,2,84,'shops',2],
  // West quarter, across the lane from the school.
  [200,159,3,90,'flats',3], [201,161,2,-96,'flats',4], [205,157,3,89,'flats',5],
  [202,154,2,2,'terrace',2], [200,154,2,0,'shops',2],
];
// P parking, C shared court, G trees and seating, T play area, M stalls,
// S paved square, W pedestrian link. These are passable ground, not houses.
const spaces: Record<string, PublicSpace> = {
  P: 'parking', C: 'court', G: 'green', T: 'play', M: 'market', S: 'square', W: 'walk',
};
const strips: Strip[] = [
  [226,159,'GW'], [226,160,'CPWPGG'], [226,161,'WGCTGWP'], [226,162,'GPWPWC'],
  [226,163,'CW'], [231,163,'W'], [226,164,'GPWWPGW'], [224,167,'PGWCWGP'],
  [219,163,'M'], [218,164,'GSMW'], [221,160,'GG'], [218,166,'GP'],
  [213,155,'WPG'], [213,156,'G'], [217,158,'WPG'], [209,159,'W'], [209,160,'G'],
  [209,161,'W'], [209,162,'W'], [207,163,'GCW'], [207,164,'P'],
  [206,156,'GWGWP'], [212,157,'G'], [224,168,'GPWGWCWGP'], [225,173,'GPWPGW'],
  [204,157,'G'], [204,158,'W'], [204,159,'P'], [200,158,'PW'],
  [201,160,'G'], [204,162,'PW'], [206,158,'PGW'],
];

type Edge = (x: number, z: number) => { angle: number; verge: number } | null;
type SetCell = (grid: TerrainCell[][], x: number, z: number, type: TerrainType) => void;

export function planLeipalingisCentre(grid: TerrainCell[][], set: SetCell, street: Edge,
  counts: Record<string, number>, square: (x: number, z: number) => boolean) {
  const available = (x: number, z: number) => {
    const c = grid[z]?.[x];
    return c && !c.publicSpace && !c.bridge && (c.type === 'open' || c.type === 'tall_grass');
  };
  const place = ([x, z, span, degrees, style, floors]: Front) => {
    const angle = degrees * Math.PI / 180;
    const dx = Math.abs(Math.cos(angle)) > .7 ? 1 : 0, dz = 1 - dx;
    const cx = x + .5 + dx * (span - 1) / 2, cz = z + .5 + dz * (span - 1) / 2;
    const town = settlementAt(cx, cz);
    if (town?.id !== 'leipalingis') return false;
    const site: StreetSite = { x, z, cx, cz, style, span, floors, angle };
    // Never truncate a long building, occupy a street or consume a capture point.
    for (let i = 0; i < span; i++) {
      const col = x + dx * i, row = z + dz * i;
      if (!available(col, row) || square(col, row) || settlementAt(col + .5, row + .5) !== town ||
          (street(col + .5, row + .5)?.verge ?? 4) < .57) return false;
      let road = false;
      for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
        const type = grid[row + j]?.[col + k]?.type;
        if (type === 'water' && Math.abs(j) <= 1 && Math.abs(k) <= 1) return false;
        if (type === 'road' || type === 'gravel') road = true;
      }
      if (!road) return false;
    }
    for (let i = 0; i < span; i++) {
      const col = x + dx * i, row = z + dz * i;
      set(grid, col, row, 'urban');
      const c = grid[row][col];
      c.estate = site;
      c.buildingKind = style === 'flats' ? 'block' : style === 'school' ? 'civic' : 'brick';
      c.propAngle = angle;
      c.settlementId = town.id;
    }
    counts[town.id] = (counts[town.id] ?? 0) + span;
    return true;
  };
  frontages.forEach(place);
  for (const [col, z, row, degrees = 0] of strips) {
    for (let i = 0; i < row.length; i++) {
      const x = col + i, town = settlementAt(x + .5, z + .5);
      if (town?.id !== 'leipalingis' || !available(x, z) || (street(x + .5, z + .5)?.verge ?? 4) < .46) continue;
      const c = grid[z][x], verge = c.roadName;
      set(grid, x, z, 'open');
      c.roadName = verge;
      c.publicSpace = spaces[row[i]];
      c.settlementId = town.id;
      c.propAngle = degrees * Math.PI / 180;
    }
  }
}
