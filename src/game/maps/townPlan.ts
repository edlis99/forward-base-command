import type { TerrainCell, TerrainType } from '../types';
import { SETTLEMENTS, settlementAt, type SettlementId } from './settlements';

export type StreetBuilding = 'flats' | 'shops' | 'terrace' | 'school' | 'church' | 'works';
export type PublicSpace = 'parking' | 'court' | 'walk' | 'market' | 'square' | 'green' | 'play' | 'shelter' | 'well'
  | 'pitch' | 'cemetery';
export const SCHOOL_PITCH = { x: 222, z: 42, angle: -43, length: 34, width: 17 };
// The public path follows the west bend north to the pond. Its whole
// width stays out of the house, garden and roadside prop passes.
export const POND_WALK = { x: 201, shore: 151, street: 155 };
export function onPondWalk(x: number, z: number) {
  return x === POND_WALK.x && z >= POND_WALK.shore && z <= POND_WALK.street;
}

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
  [225,160,3,-92,'flats',6], [228,159,3,0,'flats',9], [228,163,3,180,'flats',5],
  [232,162,2,90,'flats',8], [225,166,3,180,'terrace',2], [229,166,2,180,'terrace',3],
  [223,168,2,83,'shops',2], [219,167,2,90,'terrace',2],
  // The market occupies the two narrow islands, across from the church.
  [219,161,2,-9,'shops',2], [220,163,3,-6,'shops',3], [222,166,2,177,'terrace',2],
  [213,154,3,177,'school',3], [210,157,2,-93,'shops',3],
  [210,160,3,-92,'terrace',2], [208,161,2,90,'flats',5],
  [205,164,2,-8,'flats',3], [208,168,3,0,'terrace',2],
  [218,157,3,-11,'terrace',2], [224,155,3,-10,'flats',4],
  [205,152,2,1,'shops',2], [206,154,2,-89,'terrace',2],
  [212,150,2,0,'terrace',2], [216,151,2,-3,'shops',2],
  // South of the market, a green between the two stairwell blocks.
  [225,169,3,1,'flats',5], [229,169,3,0,'flats',7], [225,172,3,179,'flats',3],
  [229,172,2,177,'terrace',2], [233,170,2,84,'shops',2],
  // West quarter. Separate the two blocks along the bend with a common
  // green. Leave the opposite bank to detached homes with gardens.
  [200,159,3,90,'flats',3], [201,163,2,-99,'flats',8], [205,157,3,89,'flats',5],

  // Seirijai. The school is south of Algirdo, the church faces west
  // across Vytauto. Keep the church above the lower residential skyline.
  [236,53,2,0,'church',2], [224,45,2,160,'school',3],
  [222,46,2,160,'school',2],
  [231,51,2,-116,'shops',2], [232,46,2,84,'shops',2],
  [238,51,2,-9,'terrace',2], [235,50,2,65,'terrace',2],
  [234,46,3,169,'flats',4], [238,42,2,83,'flats',5],
  [244,50,3,90,'flats',3], [241,50,2,-90,'terrace',2],
  [242,61,3,1,'shops',2],
  [231,63,2,160,'terrace',2], [226,57,2,85,'terrace',2],
  [223,58,2,-94,'terrace',2],
  // Regional village centres. Long barns and repair bays follow farm
  // roads, while shops and schoolyards occupy the busier village streets.
  [345,55,3,-179,'works',1], [345,61,2,102,'shops',2],
  [193,89,2,23,'shops',2], [198,83,2,-158,'terrace',2],
  [133,188,3,170,'works',1], [380,232,3,-178,'works',1],
  [382,229,2,-4,'shops',2], [388,190,3,0,'school',2],
  [378,190,2,-8,'terrace',2], [72,73,2,-164,'terrace',2],
  [72,70,2,16,'works',1], [27,230,3,92,'school',2],
  [22,229,2,6,'shops',2], [95,303,3,-96,'works',1],
  [94,127,2,-71,'works',1], [352,137,2,6,'shops',2],
  [376,48,2,79,'works',1],
];
// P parking, C shared court, G trees and seating, T play area, M stalls,
// S paved square, W pedestrian link. These are passable ground, not houses.
const spaces: Record<string, PublicSpace> = {
  P: 'parking', C: 'court', G: 'green', T: 'play', B: 'shelter', F: 'well', M: 'market', S: 'square', W: 'walk',
  H: 'pitch', D: 'cemetery',
};
const strips: Strip[] = [
  [226,159,'GW'], [226,160,'CPWPGG'], [226,161,'WGCTGWP'], [226,162,'GPWPWC'],
  [226,163,'CW'], [231,163,'W'], [226,164,'GPWWPGW'], [224,167,'PGWCWGP'],
  [219,163,'M'], [218,164,'GSMW'], [221,160,'GG'], [218,166,'GP'],
  [213,155,'WPG'], [213,156,'G'], [217,158,'WPG'], [209,159,'W'], [209,160,'G'],
  [209,161,'W'], [209,162,'W'], [207,163,'GCW'], [207,164,'P'],
  [206,156,'GWGWP'], [212,157,'G'], [224,168,'GPWGWCWGP'], [225,173,'GPWPGW'],
  [204,157,'G'], [204,158,'W'], [204,159,'P'], [200,158,'PW'],
  [201,159,'C'], [201,160,'G'], [201,161,'W'], [200,162,'GC'], [202,163,'W'], [202,164,'G'],
  [204,162,'PW'], [206,158,'PGW'],
  ...Array.from({ length: POND_WALK.street - POND_WALK.shore + 1 },
    (_, i): Strip => [POND_WALK.x, POND_WALK.shore + i, 'G']),
  // Parish grounds, market and the lakeside green.
  [232,53,'WGS'], [232,54,'GMW'], [232,55,'GW'], [233,51,'P'], [234,50,'W'],
  [236,52,'GWGCW'], [238,53,'WG'], [236,51,'GW'], [230,51,'GW'],
  [230,52,'G'], [230,54,'G'], [230,55,'W'], [230,56,'G'],
  [231,53,'B',-108], [225,46,'WGP'], [224,47,'GTG'],
  // Separate the apartment entrance from the shops. The footway opens
  // into a shared play court, with trees on its far side.
  [223,45,'W'], [233,46,'W'], [233,47,'WCGG'], [234,48,'GTG'],
  [237,45,'W'], [237,46,'G'],
  [237,43,'G'], [238,44,'WP'], [245,50,'G'], [245,51,'P'],
  [245,52,'W'], [245,53,'G'], [243,60,'PG'], [240,60,'G'],
  [231,62,'GP'], [233,63,'GW'], [227,58,'G'], [227,59,'W'],
  [222,59,'G'], [222,60,'W'],
  // Sports ground opposite the school, clear of the Metelių junction.
  [221,41,'HHH',SCHOOL_PITCH.angle], [221,42,'HHH',SCHOOL_PITCH.angle], [221,43,'HHH',SCHOOL_PITCH.angle],
  // The cemetery is between Beržų and the field track south of it.
  [243,56,'DGG'], [243,57,'DDGDDG'], [243,58,'GDGDDDG'], [244,59,'G'],
  [234,55,'G'], [235,57,'G'], [234,59,'G'], [232,42,'G'], [235,43,'G'],
];

// The smaller villages keep working plots and a modest meeting place.
// The orchard fraction changes the garden mix along the same street.
export const villagePlans: Record<Exclude<SettlementId, 'leipalingis' | 'seirijai'>,
  { places: PublicSpace[]; orchard: number; stop?: [number, number] }> = {
  straciunai: { places: ['shelter','court','parking'], orchard: .19 },
  jovaisiai: { places: ['shelter','green','play'], orchard: .35 },
  varnenai: { places: ['well','green','court'], orchard: .66 },
  snaigupe: { places: ['shelter','parking','court'], orchard: .21 },
  ricieliai: { places: ['play','green','shelter'], orchard: .43 },
  smarliunai: { places: ['well','shelter','court'], orchard: .55 },
  barciai: { places: ['green','play','shelter'], orchard: .32 },
  viktarinas: { places: ['well','court'], orchard: .61 },
  sadziunai: { places: ['shelter','green'], orchard: .34 },
  guobiniai: { places: ['green','shelter'], orchard: .47 },
  gailiunai: { places: ['well','green'], orchard: .58 },
  senkonys: { places: ['well','court'], orchard: .52 },
  // Keep the pull-off on the east shoulder of 180 clear for turning vehicles.
  mazonys: { places: ['green','well'], orchard: .36, stop: [229,87] },
  barzdziunai: { places: ['shelter','court'], orchard: .25 },
  didziasalis: { places: ['well'], orchard: .5 },
  vilkanastrai: { places: ['shelter'], orchard: .59 },
  versiai: { places: ['green'], orchard: .33 },
  kaziuliai: { places: ['well'], orchard: .65 },
};
export function orchardShare(id: string) {
  return Object.prototype.hasOwnProperty.call(villagePlans, id) ? villagePlans[id as keyof typeof villagePlans].orchard : .30;
}

type Edge = (x: number, z: number) => { angle: number; verge: number; paved: boolean } | null;
type SetCell = (grid: TerrainCell[][], x: number, z: number, type: TerrainType) => void;

export function planSettlements(grid: TerrainCell[][], set: SetCell, street: Edge,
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
    if (!town) return false;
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
      c.buildingKind = style === 'flats' ? 'block' : style === 'school' ? 'civic'
        : style === 'church' ? 'church' : style === 'works' ? 'workshop' : 'brick';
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
      if (town?.size !== 'centre' || !available(x, z) || (street(x + .5, z + .5)?.verge ?? 4) < .46) continue;
      const c = grid[z][x], verge = c.roadName;
      set(grid, x, z, 'open');
      c.roadName = verge;
      c.publicSpace = spaces[row[i]];
      c.settlementId = town.id;
      c.propAngle = degrees * Math.PI / 180;
    }
  }

  // Reserve a small roadside gathering place in each village. Pick a
  // junction approach on dry land. Its open side faces the nearest road.
  for (const town of SETTLEMENTS) {
    if (town.id === 'leipalingis' || town.id === 'seirijai') continue;
    const plan = villagePlans[town.id];
    if (plan.stop) {
      const [x,z] = plan.stop, road = street(x + .5, z + .5);
      if (available(x,z) && road && road.verge > .65) {
        const c = grid[z][x];
        c.settlementId = town.id;
        c.propAngle = road.angle;
        c.publicSpace = 'shelter';
      }
    }
    const slots: {x: number; z: number; angle: number; score: number}[] = [];
    for (let z = town.y - 5; z <= town.y + 5; z++) for (let x = town.x - 5; x <= town.x + 5; x++) {
      if (!available(x, z) || square(x, z) || settlementAt(x + .5, z + .5) !== town) continue;
      const road = street(x + .5, z + .5);
      if (!road || road.verge < .68 || road.verge > 1.55) continue;
      const d = Math.hypot(x + .5 - town.x, z + .5 - town.y);
      let nearBuilding = false, bank = false;
      for (let j = z-1; j <= z+1; j++) for (let k = x-1; k <= x+1; k++) {
        const c = grid[j]?.[k];
        if (c?.estate) nearBuilding = true;
        if (c?.type === 'water' || c?.bridge) bank = true;
      }
      if (!bank) slots.push({ x, z, angle: road.angle,
        score: d + 2 * Math.abs(road.verge - .83) + (road.paved ? 0 : 1.8) - (nearBuilding ? 2 : 0) });
    }
    slots.sort((a,b) => a.score - b.score);
    for (const space of plan.places) {
      const spot = slots.shift();
      if (!spot) break;
      const {x,z,angle} = spot, c = grid[z][x], name = c.roadName;
      set(grid, x, z, 'open');
      c.roadName = name;
      c.settlementId = town.id;
      c.propAngle = angle;
      c.publicSpace = space;
      // Prefer the next plot along this frontage to an isolated feature.
      const distance = (s: typeof spot) => s.score + Math.hypot(s.x-x, s.z-z);
      slots.sort((a,b) => distance(a) - distance(b));
    }
  }
}
