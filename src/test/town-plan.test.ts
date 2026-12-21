import { describe, expect, it } from 'vitest';
import { CELL_SIZE } from '../game/constants';
import { isVisibleTo, SCREENED_VEHICLE_RANGE, updateAwareness } from '../game/awareness';
import { createInitialState } from '../game/engine';
import { SETTLEMENTS } from '../game/maps/settlements';
import { villagePlans } from '../game/maps/townPlan';
import { leipalingisMission } from '../game/missions';
import { generateTerrain, hasLineOfSight, isWorldFootprintPassable, losInfo, setTerrain } from '../game/terrain';
import { createUnit, updateCombat } from '../game/units';
import { METRE, UNIT_SCALE, MODEL_SIZE } from '../scene3d/worldScale';
import { dimensions, DOOR_HEIGHT, STOREY, streetBuilding, townSilhouette } from '../scene3d/streetBuildings';
import { roadEdgeAt } from '../scene3d/roadMaterial';
import { chimneyOf, patioPlan } from '../scene3d/villagePlans';
import { gardenSeating } from '../scene3d/courtyards';
import { grassOf } from '../scene3d/groundCover';

const board = generateTerrain('leipalingis_region', 1917);
const cells = board.flat();
const sites = [...new Set(cells.flatMap(c => c.estate ? [c.estate] : []))];
const centre = (n: number) => (n + .5) * CELL_SIZE;
function expectVehicleAccess(...points: [number, number][]) {
  for (let i = 1; i < points.length; i++) {
    const [x, z] = points[i - 1], [endX, endZ] = points[i];
    const steps = Math.ceil(4 * Math.hypot(endX - x, endZ - z));
    for (let k = 0; k <= steps; k++) {
      const px = x + (endX - x) * k / steps, pz = z + (endZ - z) * k / steps;
      expect(isWorldFootprintPassable(board, centre(px), centre(pz), true), [px, pz].join(',')).toBe(true);
    }
  }
}

describe('Regional street plans', () => {
  it('reserves one contiguous footprint per facade in a single settlement', () => {
    const flats = (id: string) => sites.filter(s => s.style === 'flats' && board[s.z][s.x].settlementId === id);
    expect(flats('leipalingis')).toHaveLength(13);
    expect(flats('seirijai')).toHaveLength(3);
    expect(flats('seirijai').map(s => s.floors).sort()).toEqual([3, 4, 5]);
    expect(flats('leipalingis').filter(s => s.floors >= 8)).toHaveLength(3);
    expect(Math.max(...flats('leipalingis').map(s => s.floors))).toBe(9);
    const reserved = cells.filter(c => c.estate);
    expect(reserved.every(c => c.settlementId && c.settlementId === board[c.estate!.z][c.estate!.x].settlementId && c.type === 'urban' &&
      c.blocksLOS && c.vehicleImpassable && !c.roadName && !c.yard && !c.publicSpace)).toBe(true);
    for (const site of sites) {
      expect(reserved.filter(c => c.estate === site)).toHaveLength(site.span);
      expect(board[site.z][site.x].estate).toBe(site);
      expect(chimneyOf(board[site.z][site.x], site.x, site.z)).toBeNull();
      const { width, depth } = dimensions(site);
      const a = Math.cos(site.angle), b = Math.sin(site.angle);
      for (let k = -10; k <= 10; k++) for (const sign of [-1, 1]) {
        const u = k * width * METRE / 20, v = sign * depth * METRE / 2;
        expect(roadEdgeAt(site.cx + a * u - b * v, site.cz + b * u + a * v), JSON.stringify(site)).toBeLessThan(0);
      }
    }
    const publicLand = cells.filter(c => c.publicSpace);
    expect(publicLand.every(c => !c.blocksMovement && !c.vehicleImpassable && !c.estate &&
      c.settlementId && grassOf(c).cover === 0)).toBe(true);
    expect(new Set(publicLand.filter(c => c.settlementId === 'leipalingis').map(c => c.publicSpace)).size).toBe(7);
    expect(new Set(publicLand.map(c => c.publicSpace)).size).toBe(11);
  });

  it('leaves room beside detached buildings throughout the region', () => {
    const crowded = cells.filter(c => {
      if (c.type !== 'urban' || !c.settlementId || c.estate) return false;
      const x = c.x / CELL_SIZE, z = c.y / CELL_SIZE;
      return [[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dz]) => board[z + dz]?.[x + dx]?.type === 'urban');
    });
    expect(crowded.map(c => [c.settlementId, c.x / CELL_SIZE, c.y / CELL_SIZE])).toEqual([]);
  });

  it('keeps the woodland approaches clear and preserves the southern trench', () => {
    for (const [x, z] of [[195,170], [198,173], [199,173], [244,68], [248,65]]) {
      expect(board[z + 1][x].type).toBe('forest');
      expect(board[z][x].type).not.toBe('urban');
      expect(board[z][x].yard).toBeUndefined();
    }
    expect(board[196].slice(219,222).every(c => c.type === 'trench')).toBe(true);
  });

  it('keeps rear gardens, pond access and a gap between the flats on the west bend', () => {
    const houses = board[155].slice(198,204).filter(c => c.type === 'urban');
    expect(houses).toHaveLength(3);
    for (const c of houses) {
      expect(c.estate).toBeUndefined();
      expect(board[154][c.x / CELL_SIZE].yard).toBeDefined();
    }
    expect(board[156][201].type).toBe('road');
    for (let z = 151; z <= 155; z++) expect(board[z][201].publicSpace).toBe('green');
    expectVehicleAccess([201,156], [201,151]);
    expect(board[161][200].estate?.floors).toBe(3);
    expect(board[163][201].estate?.floors).toBe(8);
    expect(board[162][201].publicSpace).toBe('court');
    expectVehicleAccess([199,162], [203,162]);
  });

  it('keeps the Seirijai play court open from both sides and leaves space around the church', () => {
    expect(board[46][232].estate?.style).toBe('shops');
    expect(board[46][234].estate?.style).toBe('flats');
    expect(board[47][234].publicSpace).toBe('court');
    expect(board[48][235].publicSpace).toBe('play');
    expectVehicleAccess([233,45], [233,47], [237,47], [237,44]);
    expect(board[51][238].estate?.style).toBe('terrace');
    expect(board[52][238].publicSpace).toBe('green');
    expectVehicleAccess([240,53], [240,52], [237,52], [237,51]);
  });

  it('keeps the church east of Vytauto, the school to the northwest and all three Seirijai lakes', () => {
    expect(board[53][235].roadName).toBe('Vytauto g.');
    expect(board[53][236].estate?.style).toBe('church');
    expect(board[54][233].publicSpace).toBe('market');
    expect(board[45][224].estate?.style).toBe('school');
    expect(board[47][225].publicSpace).toBe('play');
    expect(board[42][222].publicSpace).toBe('pitch');
    expect(board[58][246].publicSpace).toBe('cemetery');
    for (const z of [53,58,68]) expect(board[z][229].type).toBe('water');
    for (const z of [55,62]) expect(board[z][229].type).not.toBe('water');
    for (const [x,z] of [[225,47],[233,54]]) {
      expect(isWorldFootprintPassable(board, centre(x), centre(z), true)).toBe(true);
    }
  });

  it('gives each of the 18 villages roadside amenities and private plots', () => {
    const villages = SETTLEMENTS.filter(s => s.size !== 'centre');
    expect(villages).toHaveLength(18);
    for (const { id } of villages) {
      if (id === 'leipalingis' || id === 'seirijai') throw new Error('Unexpected village');
      const plots = cells.filter(c => c.settlementId === id);
      expect(plots.some(c => c.yard), id).toBe(true);
      const plan = villagePlans[id];
      expect(plots.flatMap(c => c.publicSpace ? [c.publicSpace] : []).sort(), id)
        .toEqual([...plan.places, ...(plan.stop ? ['shelter'] : [])].sort());
    }
  });

  it('links each private yard to a distinct nearby home and retains a mix of gardens', () => {
    const homes = new Set(), gardens = new Set();
    for (const c of cells) {
      if (!c.yard || !c.settlementId) continue;
      const x = c.x / CELL_SIZE, z = c.y / CELL_SIZE;
      const a = c.propAngle ?? 0;
      const home = board[z + Math.round(Math.cos(a))][x - Math.round(Math.sin(a))];
      expect(home.type).toBe('urban');
      expect(home.estate).toBeUndefined();
      expect(homes.has(home)).toBe(false);
      expect(c.concealment).toBeGreaterThan(0);
      homes.add(home);
      const patio = patioPlan(c, x, z);
      if (!patio) gardens.add(c.yard);
      else {
        gardens.add(patio.pergola ? 'pergola' : 'parasol');
        gardenSeating(patio, (_shape, pos, size) => {
          expect(pos.every(Number.isFinite) && size.every(v => Number.isFinite(v) && v > 0)).toBe(true);
        }, () => 0);
      }
    }
    expect(gardens).toEqual(new Set(['pergola', 'parasol', 'garden', 'orchard', 'courtyard']));
  });

  it('sets the scale by a standing figure, an entrance and a tank, without repeating a small house', () => {
    const person = MODEL_SIZE.infantry * UNIT_SCALE.infantry / METRE;
    const tank = MODEL_SIZE.tank * UNIT_SCALE.tank / METRE;
    expect(person).toBeCloseTo(1.84);
    expect(tank).toBeCloseTo(7.968);
    expect(DOOR_HEIGHT).toBeGreaterThan(person);
    expect(DOOR_HEIGHT).toBeLessThan(person * 1.24);
    expect(STOREY).toBeGreaterThan(person * 1.5);
    for (const site of sites) {
      const { width, depth } = dimensions(site);
      expect(width).toBeGreaterThan(3 * tank);
      expect(depth).toBeGreaterThan(1.2 * tank);
      let top = 0;
      streetBuilding(site, (_shape, pos, size) => {
        if (!pos.every(Number.isFinite) || !size.every(v => Number.isFinite(v) && v > 0)) throw new Error('Invalid mesh');
        top = Math.max(top, pos[1] + size[1] / 2);
      });
      expect(top).toBeGreaterThanOrEqual(site.floors * STOREY);
    }
  });

  it('keeps rooflines and walls visible in overview while omitting fittings', () => {
    expect(townSilhouette('box', [7.6, 3.04, 10.1])).toBe(true);
    expect(townSilhouette('slope', [8.6, 3.45, 11.1])).toBe(true);
    expect(townSilhouette('box', [1.32, 1.4, .14])).toBe(false);
    for (const site of sites) {
      let walls = 0, roof = 0, detail = 0;
      streetBuilding(site, (shape, pos, size) => {
        if (!townSilhouette(shape, size)) { detail++; return; }
        if (shape === 'box' && size[1] > STOREY) walls++;
        if (pos[1] >= site.floors * STOREY && (shape !== 'box' || size[2] > 8)) roof++;
      });
      expect(walls).toBeGreaterThan(0);
      expect(roof).toBeGreaterThan(0);
      expect(detail).toBeGreaterThan(walls + roof);
    }
  });

  it('provides a usable tank screen beside the actual southern street', () => {
    for (let x = 225; x <= 227; x++) {
      expect(isWorldFootprintPassable(board, centre(x), centre(169), true)).toBe(false);
      expect(isWorldFootprintPassable(board, centre(x), centre(168), true)).toBe(true);
      expect(isWorldFootprintPassable(board, centre(x), centre(170), true)).toBe(true);
      expect(hasLineOfSight(board, centre(x), centre(168), centre(x), centre(170))).toBe(false);
    }
  });
});

describe('close vehicle contact is separate from fire', () => {
  function pair(distance: number, kind: 'tank' | 'apc' | 'infantry' = 'tank') {
    const state = createInitialState({ ...leipalingisMission, mapLayout: 'farmhouse_complex', init: () => ({}) });
    const sp = createUnit('tank', 'player', centre(20), centre(20));
    const target = createUnit(kind, 'enemy', centre(20) + sp.sightRange * distance, centre(20));
    for (let x = 19; x < 30; x++) {
      setTerrain(state.terrain, x, 20, 'open');
      state.terrain[20][x].elevation = 1;
    }
    state.units = [sp, target];
    const detect = () => { for (let n = 0; n < 80; n++) updateAwareness(state, .05); };
    return { state, sp, target, detect };
  }

  it.each(['tank', 'apc'] as const)('can notice a nearby %s but never fires through the intervening wall', kind => {
    const { state, sp, target, detect } = pair(SCREENED_VEHICLE_RANGE - .01, kind);
    setTerrain(state.terrain, 21, 20, 'urban');
    detect();
    expect(isVisibleTo(target, 'player')).toBe(true);
    expect(hasLineOfSight(state.terrain, sp.pos.x, sp.pos.y, target.pos.x, target.pos.y)).toBe(false);
    Object.assign(sp, { attackTarget: target.id, order: 'attack', facing: 0, stance: 'aggressive', attackTimer: 0 });
    const ammo = sp.ammo;
    updateCombat(sp, .1, state);
    expect(sp.ammo).toBe(ammo);
    expect(state.projectiles).toHaveLength(0);
    setTerrain(state.terrain, 21, 20, 'open');
    updateCombat(sp, .1, state);
    expect(sp.ammo).toBeLessThan(ammo);
  });
  it('keeps a distant vehicle hidden until it clears the building', () => {
    const { state, target, detect } = pair(SCREENED_VEHICLE_RANGE + .01);
    setTerrain(state.terrain, 21, 20, 'urban');
    detect();
    expect(target.detectionLevel).toBe(0);
    setTerrain(state.terrain, 21, 20, 'open');
    detect();
    expect(isVisibleTo(target, 'player')).toBe(true);
  });
  it('does not expose infantry or see through a second building, a wall or a ridge', () => {
    const { state, sp, target, detect } = pair(.44, 'infantry');
    setTerrain(state.terrain, 21, 20, 'urban');
    detect();
    expect(target.detectionLevel).toBe(0);
    target.type = 'tank';
    setTerrain(state.terrain, 22, 20, 'urban');
    detect();
    expect(target.detectionLevel).toBe(0);
    const trace = () => losInfo(state.terrain, sp.pos.x, sp.pos.y, target.pos.x, target.pos.y, false, true);
    for (const x of [21, 22]) state.terrain[20][x].estate = { ...sites[0] };
    expect(trace()).toMatchObject({ clear: false, singleBuilding: true });
    setTerrain(state.terrain, 22, 20, 'wall');
    expect(trace().singleBuilding).toBeFalsy();
    setTerrain(state.terrain, 22, 20, 'open');
    state.terrain[20][22].elevation = 3;
    expect(trace().singleBuilding).toBeFalsy();
  });
});
