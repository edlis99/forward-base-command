/** Paths and forecourts between buildings. Coordinates and half widths are
 * in map cells. Each capsule blends across terrain-section gutters. */
type Strip = [x: number, z: number, x2: number, z2: number, halfWidth: number];
const leipalingis: Strip[] = [
  // Market wedge, church and the shopping street.
  [217.31,164.44,222.92,163.67,.51], [218.02,163.91,222.82,163.53,.61],
  [219.1,164.29,222.81,164.21,.49], [222.6,163.9,224.17,163.41,.2],
  [217.73,164.23,216.84,163.44,.15], [219.52,163.68,219.45,162.37,.15],
  [218.25,161.38,222.51,160.41,.53], [218.41,161.47,217.15,161.68,.24],
  [213.43,158.38,212.63,159.82,.38], [213.34,158.15,211.76,158.45,.17],
  [213.32,158.13,213.72,156.24,.15], [209.54,159.34,211.42,159.32,.2],
  // Courtyard access and footways on each side of the main road.
  [224.09,163.85,227.22,163.83,.21], [226.48,158.05,226.69,164.74,.22],
  [227.08,160.61,231.87,160.61,.37], [226.44,162.65,231.71,162.64,.36],
  [229.43,163.04,229.43,165.34,.19], [231.22,161.54,233.35,161.34,.19],
  [222.65,167.48,225.4,167.49,.16], [224.27,167.63,231.72,167.64,.21],
  [228.34,165.54,228.34,171.14,.18], [225.34,170.12,231.76,170.15,.29],
  [225.45,171.9,230.54,171.87,.26], [224.18,169.91,224.19,171.6,.18],
  [225.46,173.62,231.97,173.64,.2], [228.55,171.06,228.55,175.79,.16],
  [222.12,170.28,225.58,170.22,.14], [231.63,170.26,231.75,171.32,.18],
  // The school gate and west residential quarter.
  [211.32,155.61,215.16,155.65,.18], [214.62,152.91,214.62,155.5,.15],
  [203.29,158.36,205.56,158.31,.21], [204.48,156.61,204.48,162.65,.2],
  [208.62,163.55,209.59,162.33,.16], [207.55,163.45,207.52,166.98,.12],
  [199.31,158.58,199.31,161.66,.19], [201.88,158.57,201.91,161.16,.19],
];

const seirijai: Strip[] = [
  // The school fronts Algirdo. The smaller shopping street faces the church.
  [222.93,46.94,226.98,45.55,.29], [225.3,46.28,224.14,43.45,.12],
  [224.14,43.45,222.94,43.07,.08],
  [227.66,47.46,228.42,46.22,.15], [232.34,46.84,231.13,47.32,.22],
  [233.35,47.66,236.71,47.61,.21], [233.66,47.49,232.7,44.24,.15],
  [231.27,52.92,234.49,52.33,.24], [231.79,54.44,234.7,53.79,.44],
  [234,52.86,235.62,54.05,.42], [233.26,53.4,234.07,55.25,.25],
  [236.37,53.71,235.06,53.62,.29], [236.06,53.85,236.82,54.63,.19],
  [237.1,54.13,239.87,53.66,.25], [237.2,52.39,235.45,51.58,.18],
  // Pedestrian link to the shore and smaller courts on Kęstučio.
  [230.48,52.36,230.45,55.95,.11], [230.52,53.49,232.6,53.49,.14],
  [244.37,49.19,245.5,50.43,.2], [245.5,50.38,245.43,53.48,.16],
  [243.63,52.46,242.6,52.56,.19], [244.15,61.78,242.04,62.97,.24],
  [243.5,60.43,245.12,60.44,.2], [231.08,62.84,233.45,61.5,.18],
  [223.16,60.57,224.9,60.31,.1], [225.1,58.4,227.62,58.53,.1],
  // Tree-lined cemetery path from Beržų to the south gate.
  [245.5,55.91,245.5,58.53,.12], [245.5,58.53,244.43,59.52,.12],
  [244.43,59.52,244.43,60.56,.12],
];

/** Use the parcel texture's existing channels so paths have no z-fighting,
 * no extra mesh and no extra draw call. */
export function townPaving(pixels: Uint8Array, ox: number, oz: number, w: number, h: number, res: number,
  town: 'leipalingis' | 'seirijai') {
  const links = town === 'leipalingis' ? leipalingis : seirijai;
  for (const [x, z, endX, endZ, halfWidth] of links) {
    const dx = endX - x, dz = endZ - z, len2 = dx * dx + dz * dz;
    const r = halfWidth + .18;
    const left = Math.max(0, Math.floor((Math.min(x, endX) - r - ox) * res));
    const top = Math.max(0, Math.floor((Math.min(z, endZ) - r - oz) * res));
    const right = Math.min(w, Math.ceil((Math.max(x, endX) + r - ox) * res));
    const bottom = Math.min(h, Math.ceil((Math.max(z, endZ) + r - oz) * res));
    for (let j = top; j < bottom; j++) for (let k = left; k < right; k++) {
      const px = ox + (k + .5) / res - x, pz = oz + (j + .5) / res - z;
      const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / len2));
      const edge = halfWidth - Math.hypot(px - t * dx, pz - t * dz);
      const fill = Math.min(1, Math.max(0, .5 + edge * res));
      if (!fill) continue;
      const i = (j * w + k) * 4;
      pixels[i + 1] = Math.max(pixels[i + 1], 255 * fill);
      pixels[i + 2] = Math.min(pixels[i + 2], 255 - fill * (edge < .08 ? 61 : 23));
      pixels[i + 3] = Math.max(pixels[i + 3], fill * (halfWidth > .4 ? 244 : 215));
    }
  }
}
