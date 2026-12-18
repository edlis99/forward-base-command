import type { PublicSpace } from '../game/maps/townPlan';
import type { Put } from './streetBuildings';
import { hash2 } from './terrainHeight';
import type { patioPlan } from './villagePlans';

const paints = ['#b2b1ab', '#66453e', '#495969', '#8e8f80', '#454849', '#c4c6bf'];

/** Low hedges break at the gate. The table and seats share a level pad. */
export function gardenSeating(patio: NonNullable<ReturnType<typeof patioPlan>>, put: Put, ground: (x: number, z: number) => number) {
  const { x, z, pergola } = patio, y = ground(x, z);
  const timber = '#926e4e';
  for (const sign of [-1, 1]) {
    for (const offset of [-4.62, 0, 4.62]) {
      const side = sign * 6.99;
      put('box', [side, ground(side, offset) + .58, offset], [.74, 1.48, 4.65], sign < 0 ? '#53683a' : '#475d36');
    }
    put('box', [sign * 3.42, ground(sign * 3.42, -7) + .5, -7], [6.88, 1.38, .77], '#53663a');
    put('box', [x, y + .33, z + sign * .98], [2.28, .58, .48], timber, 'timber');
    put('box', [x + sign * .83, y + .4, z], [.13, .8, .83], '#5b503f');
  }
  put('box', [x, y + .85, z], [2.6, .13, 1.11], '#ba9266', 'timber');
  if (pergola) {
    for (const u of [-2, 2]) for (const v of [-1.76, 1.76])
      put('box', [x + u, y + 1.28, z + v], [.16, 2.83, .16], timber);
    for (const v of [-1.76, 1.76]) put('box', [x, y + 2.62, z + v], [4.67, .22, .18], timber);
    for (let k = -3; k <= 3; k++) put('box', [x + k * .69, y + 2.83, z], [.19, .23, 4.24], '#ad845e');
  } else {
    put('box', [x, y + 1.21, z], [.09, 2.56, .09], '#6c695d');
    put('cone', [x, y + 2.51, z], [3.64, .68, 3.64], '#c6a567');
  }
  const side = -Math.sign(x) * 4.5;
  for (const v of [-2, 0, 2]) {
    put('box', [side, ground(side, v) + .16, v], [3.04, .47, 1.33], '#7a6143');
    put('box', [side, ground(side, v) + .47, v], [2.74, .22, .97], v ? '#7a8a45' : '#93524d');
  }
}

/** Pieces share the existing building batches. Seats and planters follow the grade. */
export function courtyard(space: PublicSpace, x: number, z: number, put: Put, ground: (x: number, z: number) => number) {
  const box = (u: number, y: number, v: number, w: number, h: number, d: number, tint: string) =>
    put('box', [u, ground(u, v) + y, v], [w, h, d], tint);
  function seat(u: number, v: number) {
    box(u, .52, v, 2.45, .16, .64, '#986d49');
    box(u, .87, v - .32, 2.46, .52, .11, '#906442');
    for (const sign of [-1, 1]) box(u + sign * .85, .26, v, .19, .56, .48, '#495452');
  }
  function bed(u: number, v: number, w: number, d: number) {
    box(u, .11, v, w + .36, .44, d + .36, '#b0aa97');
    box(u, .45, v, w, .46, d, '#52673d');
    for (const s of [-1, 1]) box(u + s * w * .23, .72, v, w * .32, .19, d * .48, s === 1 ? '#b2934e' : '#914642');
  }
  if (space === 'parking') {
    // Marked bays occupy one edge. The through lane remains clear.
    for (let k = 0; k < 6; k++) box((k - 2.5) * 2.8, .065, -4.1, .105, .055, 4.9, '#e1dcca');
    for (let k = 0; k < 5; k++) {
      const r = hash2(x + k * 11, z + 73);
      if (r > .47) continue;
      const u = (k - 2) * 2.8, v = -4.1 + (r - .25) * 1.65;
      const y = ground(u, v), tint = paints[Math.floor(hash2(x * 7 + k, z) * paints.length)];
      const station = r < .22;
      put('box', [u, y + .62, v], [1.84, .72, 4.42], tint);
      put('box', [u, y + 1.09, v - .28], [1.68, .58, station ? 3.2 : 2.67], '#304046');
      put('box', [u, y + 1.41, v - .31], [1.59, .13, station ? 2.94 : 2.15], tint);
      for (const side of [-1, 1]) for (const end of [-1, 1]) {
        put('box', [u + side * .84, y + .3, v + end * 1.36], [.28, .58, .62], '#252728');
        put('box', [u + side * .62, y + .72, v + end * 2.23], [.42, .2, .07], end > 0 ? '#ddd4b5' : '#a53929');
      }
    }
  } else if (space === 'market') {
    for (const s of [-1, 1]) {
      const u = s * 3.85, v = -1.9, y = ground(u, v);
      const canvas = s > 0 ? '#8f4c38' : '#3c7168';
      for (const a of [-1, 1]) for (const b of [-1, 1])
        put('box', [u + a * 2, y + 1.3, v + b * 1.54], [.13, 2.9, .13], '#635343');
      put('hip', [u, y + 2.48, v], [4.1, 1.37, 5.2], canvas, 'plain', [0, Math.PI / 2, 0]);
      put('box', [u, y + 2.37, v], [5.18, .24, 4.1], '#ece2c5');
      put('box', [u, y + .53, v + 1.35], [4.1, 1.03, .86], '#87623e','timber');
      for (const k of [-1, 0, 1]) put('box', [u + k * 1.27, y + 1.21, v + 1.35], [1.08, .39, .87], ['#964f37','#ccb071','#768759'][k+1]);
    }
    bed(-4.2, 5.8, 4.8, 1.2);
  } else if (space === 'square') {
    put('cylinder', [0, .23, 0], [5.3, .64, 5.3], '#aeab9e','plaster');
    put('cylinder', [0, .57, 0], [4.66, .05, 4.66], '#637f80');
    put('cylinder', [0, 1.07, 0], [.76, 1.1, .76], '#cfc8ad');
    put('cylinder', [0, 1.67, 0], [2.4, .21, 2.4], '#bab8a3');
    for (const s of [-1, 1]) { bed(s * 5.4, 4.57, 3.6, 1.36); seat(s * 5.3, -4.94); }
  } else if (space === 'play') {
    // Sandpit with wooden edging, slide and a pair of swing frames.
    box(2.4, .09, 2.5, 6.6, .29, 5.7, '#835d3c');
    box(2.4, .24, 2.5, 6.1, .12, 5.2, '#cdb57e');
    for (const s of [-1, 1]) for (const side of [-1, 1])
      put('box', [s * 2.5, 1.4, -3.4 + side * .8], [.16, 3.4, .16], '#7a4432','plain',[-side * .46,0,0]);
    box(0, 2.88, -3.4, 5.46, .22, .21, '#cd9d44');
    for (const s of [-1, 1]) {
      box(s * 1.2, .74, -3.4, .88, .14, .44, '#485b63');
      for (const side of [-1, 1]) box(s * 1.2 + side * .38, 1.78, -3.4, .05, 2.08, .05, '#474a47');
    }
    box(2.64, 1.05, .45, 1.36, 1.9, 1.52, '#946341');
    put('box', [2.64, 1.22, 2.36], [1.04,.18,3.54], '#497d89','plain',[.5,0,0]);
    seat(-4.6, 4.87);
  } else if (space === 'green' || space === 'court') {
    const sign = hash2(x, z) < .5 ? 1 : -1;
    seat(4.5 * sign, -2.35);
    if (space === 'green') bed(-4 * sign, 2.82, 4.2, 1.56);
    else {
      box(-5.4 * sign, .45, -3.56, 1.57, 1.1, 6.5, '#495b37');
      box(-5.4 * sign, .84, -3.78, 1.39, .76, 5.71, '#5d7141');
    }
  }
}
