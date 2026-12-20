import type { StreetSite } from '../game/maps/townPlan';
import { hash2 } from './terrainHeight';

export type V3 = [number, number, number];
export type Finish = 'plain' | 'glass' | 'timber' | 'weathered' | 'brick' | 'plaster' | 'clay' | 'slate' | 'metal';
export type Shape = 'box' | 'crown' | 'cone' | 'cylinder' | 'gable' | 'slope' | 'hip' | 'spire';
export type Put = (shape: Shape, position: V3, size: V3, color: string, finish?: Finish, rotation?: V3) => void;

const walls = ['#d7cdb5', '#d2c19e', '#e3dcca', '#c3c6b7', '#d9c2a8'];
const accents = ['#956344', '#727e76', '#844c3f', '#758697', '#be9b63'];
const roofs = ['#7a4840', '#575c5a', '#7b5444', '#484f55'];
const frame = '#ede7d7', plinth = '#797972', sill = '#b6b5aa';
export const DOOR_HEIGHT = 2.15;
export const STOREY = 3.08;

/** Use dimensions in metres before conversion to map cells. At distance
 * keep the full roof, walls, towers and projecting wings, with no fittings. */
export function townSilhouette(shape: Shape, [w, h, d]: V3) {
  if (shape === 'cone' || shape === 'cylinder') return w > 3;
  if (shape === 'gable' || shape === 'hip' || shape === 'slope' || shape === 'spire') return true;
  return shape === 'box' && ((Math.min(w, d) > 2 && (h > 1 || Math.max(w, d) > 7)) ||
    (h > 8 && Math.max(w, d) >= 1.5));
}

export function dimensions(site: StreetSite) {
  const width = site.span * 16 - (site.style === 'terrace' ? 2.6 : 3.8);
  const depth = site.style === 'flats' ? 13.48 : site.style === 'school' ? 13 : site.style === 'works' ? 12.95 : 11.94;
  return { width, depth };
}

/** A row is a single mesh assembly across all its simulation cells.
 * Local x follows the street, +z looks towards the entrances. */
export function streetBuilding(site: StreetSite, put: Put, plantingHeight?: (u: number, v: number) => number | undefined) {
  const { width: w, depth: d } = dimensions(site);
  const { style, floors, span, x, z } = site;
  const seed = (x * 73 + z * 31) % 97;
  const tint = walls[seed % walls.length], accent = accents[seed % accents.length];
  const front = d / 2, base = style === 'flats' ? .74 : .46;
  const box = (px: number, y: number, pz: number, sx: number, sy: number, sz: number,
    color: string, finish: Finish = 'plain') => put('box', [px, y, pz], [sx, sy, sz], color, finish);
  const glass = (col: number, f: number) => {
    const n = hash2(x + col * 17, z + f * 13);
    return n > .84 ? '#8a8e87' : n < .24 ? '#29343a' : '#4b5b60';
  };
  const window = (px: number, y: number, side: number, width: number, height: number, color: string) => {
    box(px, y, side * (front + .045), width + .24, height + .22, .13, frame);
    box(px, y, side * (front + .122), width, height, .045, color, 'glass');
    if (width > 1.65) box(px, y, side * (front + .158), .09, height, .04, frame);
  };
  const entrance = (px: number, color: string, offset = 0) => {
    const face = front + offset;
    box(px, base + 1.1, face + .12, 1.94, DOOR_HEIGHT + .18, .24, frame);
    box(px, base + DOOR_HEIGHT / 2, face + .26, 1.62, DOOR_HEIGHT, .16, color);
    box(px, base + 1.46, face + .35, 1.32, .92, .05, '#263a42');
    for (let i = 0; i < 3; i++)
      box(px, base * (3 - i) / 6, face + .52 + .42 * i, 2.65, (3 - i) * base / 3, .48, plinth);
    box(px, base + 2.52, face + .95, 3.1, .2, 1.98, '#535e5e');
  };
  // Deep foundations meet the terrain at both ends of a sloping street.
  box(0, (base - 1.6) / 2, 0, w + .22, base + 1.6, d + .22, plinth, 'plaster');
  if (style === 'church') {
    // Seirijai. The tower faces west (-x) across Vytauto, the rounded
    // sanctuary closes the eastern end of the nave.
    const cream = '#e6deca', trim = '#faf4de', roof = '#5c6466';
    const west = -w / 2, tower = west + 3.12;
    box(-1.6, 4.65, 0, w - 5.2, 8.7, d, cream, 'plaster');
    box(-1.6, 8.93, 0, w - 4.78, .45, d + .58, trim);
    put('hip', [-1.6, 9.1, 0], [d + 1.16, 5.32, w - 4.38], roof, 'metal', [0, Math.PI / 2, 0]);
    put('cylinder', [w / 2 - 4.65, 3.67, 0], [9.18, 7.38, 9.18], cream, 'plaster');
    put('cone', [w / 2 - 4.65, 9.04, 0], [10, 3.45, 10], roof, 'metal');
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const a = -7.58 + 3.95 * i;
        box(a, 4.86, sign * (front + .1), 1.9, 4.92, .22, trim);
        box(a, 4.86, sign * (front + .22), 1.42, 4.34, .08, '#44565c');
        box(a, 4.86, sign * (front + .28), .10, 4.38, .08, trim);
        box(a, 5.93, sign * (front + .28), 1.46, .10, .08, trim);
        box(a - 1.81, 4.6, sign * front, .52, 8.26, .8, trim);
      }
    }
    box(tower, 9, 0, 6.24, 18, 6.4, cream, 'plaster');
    for (const y of [8.44, 13.42, 17.7]) box(tower, y, 0, 6.93, .41, 7.08, trim);
    for (const sign of [-1, 1]) {
      box(tower, 15.58, sign * 3.24, 1.76, 2.45, .15, '#494443');
      box(tower + sign * 3.16, 15.58, 0, .15, 2.45, 1.76, '#494443');
      box(west - .11, 6.64, sign * 2.49, .42, 13.48, .54, trim);
    }
    box(west - .06, 2.42, 0, .29, 4.11, 2.42, '#5d4237', 'timber');
    box(west - .23, 4.68, 0, .74, .44, 3.56, trim);
    put('cylinder', [west - .18, 10.96, 0], [2.4, .18, 2.4], '#52616a', 'plain', [0, 0, Math.PI / 2]);
    for (let i = 0; i < 3; i++) box(west - .18 - i * .38, .2 - i * .08, 0, .5, .64 - i * .16, 3.26 + .29 * i, plinth);
    put('spire', [tower, 18, 0], [7.28, 8.7, 7.41], roof, 'metal');
    box(tower, 27.1, 0, .19, 2.3, .19, '#403b38');
    box(tower, 27.59, 0, .19, .18, 1.35, '#403b38');
    return;
  }
  if (style === 'works') {
    // Render a farm store or a repair workshop, with a lower office on
    // the end and wide folding doors opening onto the apron.
    const end = w / 2, shed = w - 8, dark = seed % 2 ? '#50574d' : '#73564c';
    box(-4, 2.92, 0, shed, 5.56, d, '#b4a58c', 'brick');
    put('gable', [-4, 5.7, 0], [d, 2.42, shed], '#a19987', 'timber', [0, Math.PI / 2, 0]);
    put('slope', [-4, 5.63, 0], [d + 1.15, 2.78, shed + .8], dark, 'metal', [0, Math.PI / 2, 0]);
    const bays = span + 1;
    for (let i = 0; i < bays; i++) {
      const px = -end + (i + .5) * shed / bays;
      box(px, 2.43, front + .09, 4.74, 4.77, .24, '#554c43');
      box(px, 2.37, front + .24, 4.28, 4.5, .14, dark, 'metal');
      box(px, 2.4, front + .35, .1, 4.5, .12, '#a6997f');
      for (const sign of [-1, 1]) box(px + sign * 1.06, 3.58, front + .34, 1.54, .69, .08, '#263c42');
      box(px, 3.78, -front - .08, 4.6, 1.47, .24, '#596768');
    }
    box(end - 4, 1.95, .6, 8, 3.9, d - 1.2, tint, 'plaster');
    box(end - 4, 4, .6, 8.6, .35, d - .54, '#67635f', 'metal');
    box(end - 6, 1.36, front + .09, 1.39, 2.48, .24, '#453f39');
    window(end - 2.42, 2.09, 1, 2.48, 1.47, glass(1, 1));
    return;
  }
  if (style === 'flats') {
    const height = floors * STOREY, top = base + height;
    const sections = span, bay = w / sections;
    box(0, base + height / 2, 0, w, height, d, tint, 'plaster');
    // The lower brick walk-ups have a hipped metal roof. Taller blocks
    // keep their parapets and individual stairwell roof huts.
    const pitched = floors === 3, tall = floors >= 6;
    if (!pitched) {
      // Raised membrane seams follow the long axis. Keep the two outer
      // parapets bright so a roof is readable against the street below.
      for (let k = -2; k <= 2; k++) box(0, top + .276, k * 2.4, w - .36, .038, .074, '#797c76');
    }
    for (let f = 1; f < floors; f++) box(0, base + f * STOREY, 0, w + .14, .12, d + .12, '#a7a497');
    box(0, top + .1, 0, w + .38, .32, d + .38, '#5d6464', 'plaster');
    if (pitched) {
      put('hip', [0, top + .32, 0], [d + 1.1, 3.04, w + .96], roofs[seed % roofs.length], 'metal', [0, Math.PI / 2, 0]);
    }
    for (const s of [-1, 1]) {
      box(0, top + .39, s * front, w + .34, .41, .32, '#c8c6ba');
      box(s * w / 2, top + .39, 0, .32, .41, d, '#c8c6ba');
      box(s * (w / 2 + .08), top / 2, 0, .25, top, 4.8, accent, 'plaster');
      for (let f = 0; f < floors; f++) for (const end of [-1, 1]) {
        const y = base + f * STOREY + 1.58;
        box(s * (w / 2 + .05), y, end * 3.94, .16, 1.61, 1.36, frame);
        box(s * (w / 2 + .15), y, end * 3.94, .06, 1.39, 1.15, glass(end, f), 'glass');
      }
    }
    for (let j = 0; j < sections; j++) {
      const px = (j - (sections - 1) / 2) * bay, tone = accents[(seed + j) % accents.length];
      // Deep stair towers and continuous window reveals break up blank end walls.
      const recess = tall ? .82 : .37;
      box(px, base + height / 2, front + recess / 2, 3.35, height, recess, accent, 'plaster');
      if (tall) {
        box(px, top + .2, front + .17, 3.68, .47, 1.72, frame);
        box(px, base + height / 2 + 1.32, front + recess, 2.12, height - 2.64, .11, '#3f4b51');
        for (const sign of [-1, 1]) {
          box(px + sign * 1.25, base + height / 2, front + recess, .27, height, .28, frame);
          box(px + sign * 1.88, base + height / 2, -front, 2.63, height, .075, '#817e74');
        }
      }
      if (pitched) {
        box(px, top + 2.62, -.85, 1.44, 2.76, .93, '#9c836d','brick');
        box(px, top + 4.1, -.85, 1.68, .21, 1.15, '#605d58');
      } else {
        const penthouse = tall ? 2.16 : 1.5;
        box(px, top + .2 + penthouse / 2, 2.7, 3.9, penthouse, 3.4, tint, 'plaster');
        box(px, top + .3 + penthouse / 2, .95, 1.08, penthouse - .19, .14, '#4d5352', 'metal');
        if (tall) {
          box(px + 1.28, top + 3.63, 2.9, .084, 2.92, .084, '#55564d');
          for (const sign of [-1, 1]) box(px + 1.28, top + 4.42 + sign * .32, 2.9, 1.42, .08, .08, '#797c76');
        }
        box(px, top + .27 + penthouse, 2.7, 4.25, .21, 3.8, '#454b4d');
        box(px, top + .30, -.15, 1.64, .1, 3.05, '#74766d');
      }
      if (!pitched) for (const s of [-1, 1]) {
        box(px + s * 4.3, top + .69, -2.55, .81, .93, 1.56, '#99938a');
        box(px + s * 4.3, top + 1.19, -2.55, 1.04, .16, 1.72, '#444b47');
      }
      entrance(px, '#495b55', recess);
      // Plant short runs of shrubs below the windows. Leave the stair
      // approach, driveways and adjacent parking spaces clear.
      if (plantingHeight) for (const sign of [-1, 1]) {
        if (hash2(x + j * 7, z + sign * 11) < .24) continue;
        for (let k = 0; k < 3; k++) {
          const h = hash2(z + k * 31, x + sign * 17 + j);
          const u = px + sign * (3 + k * 1.53), v = front + 1.68 + h * .63;
          const y = plantingHeight(u, v);
          if (y === undefined) continue;
          put('crown', [u, y + .34 + h * .19, v], [1.73 + h * .65, .96 + h * .59, 1.56 + h * .48],
            h < .34 ? '#505d32' : h < .73 ? '#63783e' : '#40562e');
        }
      }
      for (let f = 0; f < floors; f++) {
        const floor = base + f * STOREY, cy = floor + 1.62;
        if (f) {
          box(px, floor + .34, front + recess + .07, 1.76, 1.75, .12, glass(j, f), 'glass');
          if (tall) box(px, floor + 1.34, front + recess + .08, 2.25, .26, .21, sill);
        }
        for (const s of [-1, 1]) {
          window(px + s * 2.96, cy, 1, 1.67, 1.48, glass(j + s, f));
          window(px + s * 5.34, cy, 1, 1.88, 1.54, glass(4 * j + s, f));
          window(px + s * 1.88, cy, -1, 2.14, 1.48, glass(7 * j + s, f));
          window(px + s * 5.01, cy, -1, 2.14, 1.48, glass(j + 4 * s, f));
        }
        // Alternating projecting loggias on the street and garden facades.
        for (const side of [-1, 1]) {
          if (!f && side === 1) continue;
          const bx = px + (j % 2 ? -1 : 1) * side * 4.81;
          box(bx, floor + .05, side * (front + .8), 3.69, .2, 1.7, sill);
          box(bx, floor + .62, side * (front + 1.54), 3.55, 1.03, .17, f % 3 === 0 ? tint : tone);
          box(bx, floor + 1.18, side * (front + 1.54), 3.68, .10, .22, frame);
          for (const s of [-1, 1]) box(bx + s * 1.72, floor + .63, side * (front + .78), .14, 1.08, 1.48, sill);
          // Some residents have enclosed their balconies with sliding glass.
          if (f && hash2(x + f * 7, z + side * 13 + j) > .52) {
            box(bx, floor + 2.08, side * (front + 1.47), 3.48, 1.76, .12, glass(j + side, f), 'glass');
            for (const k of [-.59, .59]) box(bx + k, floor + 2.08, side * (front + 1.56), .084, 1.76, .1, frame);
          } else if (hash2(x + side * 11 + f, z + 19 * j) > .61) {
            const u = bx + side * .47, v = side * (front + 1.74);
            box(u, floor + 1.03, v, 1.86, .32, .35, '#81533e');
            box(u, floor + 1.29, v, 1.94, .29, .41, '#4d663a');
            for (const s of [-1, 1]) box(u + s * .49, floor + 1.44, v, .54, .12, .32, f % 2 ? '#a85648' : '#d3ac74');
          }
          if (f === floors - 1) box(bx, top, side * (front + .8), 3.7, .19, 1.78, '#999c97');
        }
      }
    }
    return;
  }
  // A run of adjoining houses or small shopfronts. Each property has its
  // own ridge, chimney and entrance, while the school has one continuous roof.
  const school = style === 'school', shop = style === 'shops';
  const units = school ? 1 : span + (style === 'terrace' ? 1 : 0), width = w / units;
  for (let j = 0; j < units; j++) {
    const px = (j - (units - 1) / 2) * width, n = seed + j;
    const wall = walls[n % walls.length], paint = accents[n % accents.length];
    const h = (school ? 3.72 : shop ? 3.43 : 3.08) * floors + (n % 3) * .27, top = base + h;
    box(px, base + h / 2, 0, width - .03, h, d, wall, 'plaster');
    box(px, top - .16, 0, width, .32, d + .31, frame);
    const levels = Array.from({ length: floors }, (_, i) => base + h * (i + .5) / floors);
    for (let f = 1; f < floors; f++) box(px, base + h * f / floors, 0, width, .18, d + .24, '#eee5d3');
    const rise = school ? 3.5 : 2.75 + .38 * (n % 3);
    const roof = roofs[n % roofs.length];
    // Downpipes at the party wall, with a matching gutter at each eave.
    for (const side of [-1, 1]) {
      box(px, top - .24, side * (front + .44), width, .21, .22, '#646962');
      box(px - width / 2 + .29, top / 2, side * (front + .17), .15, top, .19, '#70746f');
    }
    if (school) put('hip', [px, top, 0], [d + 1, rise, width + .92], roof, 'slate', [0, Math.PI / 2, 0]);
    else {
      put('gable', [px, top, 0], [d, rise, width], wall, 'plaster', [0, Math.PI / 2, 0]);
      put('slope', [px, top - .09, 0], [d + .9, rise + .32, width + .07], roof, n % 2 ? 'metal' : 'clay', [0, Math.PI / 2, 0]);
      box(px, top + rise + .25, 0, width + .09, .14, .27, '#514f48');
      box(px - width * .31, top + rise, -.6, .75, 2.3, .76, '#a27c65', 'brick');
      box(px - width * .31, top + rise + 1.19, -.6, .92, .15, .95, '#444847');
    }
    if (j === 0 || j === units - 1) {
      for (const sign of [-1, 1]) {
        if ((sign === -1 && j !== 0) || (sign === 1 && j !== units - 1)) continue;
        for (const yy of levels) for (const side of [-1, 1]) {
          box(sign * (w * .5 + .04), yy, side * 2.3, .15, 1.72, 1.62, frame);
          box(sign * (w * .5 + .14), yy, side * 2.3, .09, 1.51, 1.39, glass(j + sign, side), 'glass');
        }
      }
    }
    const bays = school ? 13 : 3;
    for (let i = 0; i < bays; i++) {
      const along = px + (i - (bays - 1) / 2) * width / bays;
      for (let f = 1; f < floors; f++) window(along, levels[f], 1, school ? 2 : 1.46, 1.66, glass(i, n + f));
      if (i !== Math.floor(bays / 2)) {
        window(along, levels[0], 1, shop ? width / bays - .5 : 1.66, shop ? 2.38 : 1.66, glass(n, i));
        if (shop) {
          const size = width / bays;
          put('box', [along, base + 2.86, front + .91], [size, .14, 1.97], paint, 'plain', [.3, 0, 0]);
          box(along, base + 2.45, front + 1.83, size, .38, .12, paint);
          for (let k = -1; k <= 1; k++) put('box', [along + k * size / 3, base + 2.94, front + .91],
            [size * .105, .055, 1.98], frame, 'plain', [.3, 0, 0]);
        }
      }
      for (let f = 0; f < floors; f++) window(along, levels[f], -1, 1.68, 1.6, glass(i, n + 4 + f));
    }
    entrance(px, paint);
    if (school) {
      box(0, top / 2, front + .35, 6.7, top, .65, '#d6c9ac', 'plaster');
      for (const k of [-3, -1.65, 1.65, 3]) box(k, top / 2, front + 1.88, .41, top, .46, frame);
      box(0, top, front + .92, 7.7, .54, 2.65, frame);
      put('gable', [0, top + .26, front + .25], [7.4, 2.55, 3.85], wall, 'plaster');
      put('slope', [0, top + .18, front + .25], [8.14, 2.94, 4.15], roof, 'slate');
      box(0, base + DOOR_HEIGHT / 2, front + .71, 2.23, DOOR_HEIGHT, .21, '#54413b');
    }
  }
}
