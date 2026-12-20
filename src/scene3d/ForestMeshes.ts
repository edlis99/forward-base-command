import * as THREE from 'three';
import { leafClusters } from './leafClusters';

/**
 * Botanical low-/mid-poly meshes generated once per species/variant and then
 * instanced by the renderer. Unlike the old meshes, there are no faceted
 * icosahedral leaf blobs or conical tree crowns: trunks fork into actual limbs,
 * fine twigs carry dozens of separate translucent leaf/needle sprigs.
 *
 * Tree meshes are normalized to approximately one unit tall. LOD swaps the
 * number of branches and botanical sprigs, not the full-tree silhouette.
 */
export type ForestSpecies = 'pine' | 'spruce' | 'birch' | 'oak' | 'alder' | 'apple';
export type ForestDetail = 'near' | 'far';
export interface ForestGeometry { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry; }

const cache = new Map<string, ForestGeometry>();
const golden = Math.PI * (3 - Math.sqrt(5));
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
function seeded(seed: number) {
  let value = seed >>> 0;
  return () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
}

class MeshWriter {
  /** Optional per-position light factor (crown self-shading for foliage). */
  crownLight?: (p: THREE.Vector3) => number;
  positions: number[] = [];
  normals: number[] = [];
  uv: number[] = [];
  colors: number[] = [];
  indices: number[] = [];
  addVertex(point: THREE.Vector3, normal: THREE.Vector3, u: number, t: number, light: number) {
    const n = this.positions.length / 3;
    this.positions.push(point.x, point.y, point.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.uv.push(u, t);
    this.colors.push(light, light, light);
    return n;
  }
  tube(start: THREE.Vector3, end: THREE.Vector3, r0: number, r1: number, sides = 7, light = 1) {
    const axis = end.clone().sub(start);
    if (axis.lengthSq() < .000001) return;
    axis.normalize();
    const tangent = v(1, 0, 0).cross(axis).normalize();
    if (tangent.lengthSq() < .001) tangent.set(0, 0, 1).cross(axis).normalize();
    const bitangent = axis.clone().cross(tangent).normalize();
    const base = this.positions.length / 3;
    for (let i = 0; i <= sides; i++) {
      const theta = i / sides * Math.PI * 2;
      const radial = tangent.clone().multiplyScalar(Math.cos(theta)).addScaledVector(bitangent, Math.sin(theta));
      this.addVertex(start.clone().addScaledVector(radial, r0), radial, i / sides, 0, light);
      this.addVertex(end.clone().addScaledVector(radial, r1), radial, i / sides, 1, light);
    }
    for (let i = 0; i < sides; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      // Counter-clockwise from outside the tube; reversed winding makes every
      // trunk disappear with FrontSide culling enabled.
      this.indices.push(a, c, b, c, d, b);
    }
  }
  sprig(center: THREE.Vector3, width: number, height: number, roll: number, tilt: number, shade: number) {
    shade *= this.crownLight?.(center) ?? 1;
    // Each sprig is tiny, so crossing planes are individual needle branches /
    // leaves, never the entire silhouette of a tree.
    const right = v(Math.cos(roll), 0, Math.sin(roll));
    const up = v(Math.sin(tilt) * -Math.sin(roll), Math.cos(tilt), Math.sin(tilt) * Math.cos(roll));
    const facing = right.clone().cross(up).normalize();
    const hw = width * .5, hh = height * .5;
    const corners: [number, number][] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
    const base = this.positions.length / 3;
    for (const [x, y] of corners) {
      const p = center.clone().addScaledVector(right, x).addScaledVector(up, y);
      this.addVertex(p, facing, (x / hw + 1) / 2, (y / hh + 1) / 2, shade);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}

function createTree(species: ForestSpecies, variant: number, detail: ForestDetail): ForestGeometry {
  const seed = 1987 + variant * 901 + ['pine', 'spruce', 'birch', 'oak', 'alder', 'apple'].indexOf(species) * 1079;
  const rand = seeded(seed);
  const wood = new MeshWriter(), leaf = new MeshWriter();
  const conifer = species === 'pine' || species === 'spruce';
  const isPine = species === 'pine';
  const isSpruce = species === 'spruce';
  const isOak = species === 'oak';
  // Fruit tree: short stout trunk, low wide rounded crown (orchards and gardens).
  const isApple = species === 'apple';
  const trunkRadius = isOak ? .042 : isApple ? .044 : isPine ? .025 : isSpruce ? .023 : .021;
  const trunkLean = (rand() - .5) * .08;

  const near = detail === 'near';
  // Far trees are nearly every tree in a forest and are drawn twice (view and
  // shadow), so they stay light: a short trunk, single limbs and a few large
  // leaf-cluster cards (each card is a whole leafy twig). Around 300
  // triangles instead of 2,000; only the few trees nearest the camera are
  // built in full detail.
  const trunkSegments = near ? 8 : 4;
  // Multi-segment, tapered trunk instead of a straight unbroken cylinder.
  const trunk = Array.from({ length: trunkSegments + 1 }, (_, i) => {
    const t = i / trunkSegments;
    return v(trunkLean * t + Math.sin(t * 6 + seed) * .009 * t, t, (rand() - .5) * .016 * t);
  });
  for (let i = 0; i < trunkSegments; i++) {
    const t = i / trunkSegments;
    wood.tube(trunk[i], trunk[i + 1], trunkRadius * (1 - .77 * t), trunkRadius * (1 - .77 * (i + 1) / trunkSegments), near ? 9 : 6);
  }

  const branchCount = isSpruce ? (near ? 58 : 14)
    : isPine ? (near ? 42 : 11)
    : isOak ? (near ? 42 : 11) : isApple ? (near ? 36 : 10) : (near ? 38 : 10);
  const leafPerBranch = isSpruce ? (near ? 11 : 5)
    : isPine ? (near ? 10 : 5)
    : isOak || isApple ? (near ? 12 : 6) : (near ? 11 : 5);
  const cardScale = near ? 1.06 : 1.70;
  // Branch bark is darker than the trunk (birch limbs are grey, not white).
  const limbLight = species === 'birch' ? .5 : .78;
  const crownStart = isPine ? .57 : isSpruce ? .18 : isOak ? .44 : isApple ? .3 : .42;
  // Crown self-shading: leaves low and deep inside the crown get less light
  // than the sunlit top and rim. Without it every leaf was equally bright and
  // a tree read as a flat paper cut-out.
  leaf.crownLight = p => {
    const hn = Math.min(1, Math.max(0, (p.y - crownStart) / (1 - crownStart)));
    const rn = Math.min(1, Math.hypot(p.x - trunkLean * p.y, p.z) / (conifer ? .3 : .4));
    return .52 + .5 * (.55 * hn + .45 * rn);
  };

  for (let i = 0; i < branchCount; i++) {
    const h = crownStart + ((i + .45 * rand()) / branchCount) * (.94 - crownStart);
    const a = i * golden + variant * .72 + (rand() - .5) * .38;
    const taper = 1 - (h - crownStart) / (.98 - crownStart);
    const spread = isSpruce ? .16 + .31 * taper :
      isPine ? .15 + .29 * Math.sin(Math.PI * (h - crownStart) / (.99 - crownStart)) :
      isOak ? .28 + .19 * (taper ** .4) :
      isApple ? .2 + .27 * Math.sin(Math.PI * Math.min(1, (h - crownStart) / (.97 - crownStart))) :
      .16 + .24 * Math.sqrt(taper);
    const length = spread * (.76 + .45 * rand());
    const direction = v(Math.cos(a), 0, Math.sin(a));
    const start = v(trunkLean * h, h, 0);
    const bend = isSpruce ? -.10 : isPine ? .035 : isApple ? .2 : .14;
    const mid = start.clone().addScaledVector(direction, length * .50).add(v(0, bend * length * .5 + .04 * rand(), 0));
    const end = start.clone().addScaledVector(direction, length).add(v(0, bend * length + .09 * rand(), 0));
    // Conifer limbs are slim: thick ones showed as dark stars from above.
    const radius = (isOak ? .024 : isApple ? .018 : conifer ? .0075 : .012) * (.5 + taper) * (.78 + .4 * rand());
    // The limb's wood stops short of its foliage, so no bare tips stick out.
    const woodEnd = start.clone().lerp(end, .86);
    if (near) {
      wood.tube(start, mid, radius, radius * .67, 6, limbLight);
      wood.tube(mid, woodEnd, radius * .67, .003, 6, limbLight);
    } else wood.tube(start, woodEnd, radius, .003, 4, limbLight);

    // Forks with real woody secondary branches and terminal foliage sprays.
    const forkCount = near ? 3 : 1;
    for (let fork = 0; fork < forkCount; fork++) {
      const fraction = .54 + rand() * .40;
      const forkStart = start.clone().lerp(end, fraction);
      const dev = (fork - (forkCount - 1) / 2) * .52 + (rand() - .5) * .2;
      const forkDir = v(Math.cos(a + dev), 0, Math.sin(a + dev));
      const twigEnd = forkStart.clone().addScaledVector(forkDir, length * (.28 + rand() * .31))
        .add(v(0, (conifer ? -.02 : .05) + rand() * .06, 0));
      if (near) wood.tube(forkStart, twigEnd, radius * .30, .0016, 4, limbLight);
      const count = Math.max(1, Math.ceil(leafPerBranch / forkCount));
      for (let k = 0; k < count; k++) {
        // Foliage clothes the outer limb and its tip as well as the twigs:
        // leaves only on twig ends left long stretches of bare wood showing.
        const pick = rand();
        const at = pick < .5 ? twigEnd.clone().lerp(forkStart, rand() * .7)
          : pick < .75 ? start.clone().lerp(end, (conifer ? .18 : .4) + rand() * (conifer ? .82 : .6))
          : end.clone();
        const jx = (rand() - .5) * (conifer ? .085 : .11);
        const jy = (rand() - .5) * (conifer ? .08 : .13);
        const jz = (rand() - .5) * (conifer ? .085 : .11);
        at.add(v(jx, jy, jz));
        // Each card is a leafy twig (square atlas), not a single leaf.
        const size = isPine ? [.2, .22] : isSpruce ? [.2, .24] : isOak || isApple ? [.22, .24] : [.19, .21];
        const light = .70 + rand() * .42;
        const spin = a + rand() * Math.PI;
        leaf.sprig(at, size[0] * cardScale * (.75 + rand() * .5), size[1] * cardScale * (.8 + rand() * .5),
          spin, (rand() - .5) * 1.7, light);
        // A second small leaf/needle sheet at a different angle provides
        // three-dimensional parallax from the overhead tactical camera.
        if (near) {
          const second = at.clone().add(v((rand() - .5) * .027, (rand() - .5) * .025, (rand() - .5) * .027));
          leaf.sprig(second, size[0] * (.65 + rand() * .35), size[1] * (.72 + rand() * .22),
            spin + Math.PI * .45, (rand() - .5) * 1.8, .81 + rand() * .22);
        }
      }
    }
  }
  // Leafy crown top over the trunk tip, where the highest limbs meet: without
  // it the converging bare limbs showed as a dark star from the overhead camera.
  for (let i = 0; i < (near ? 22 : 6); i++) {
    const t = rand(), r = Math.sqrt(rand()) * (conifer ? .09 : .17), th = rand() * Math.PI * 2;
    const pt = v(trunkLean + Math.cos(th) * r, .84 + rand() * .15, Math.sin(th) * r);
    leaf.sprig(pt, (conifer ? .15 : .19) * cardScale, ((conifer ? .16 : .2) + t * .06) * cardScale, rand() * Math.PI * 2, (rand() - .5) * 1.2, .86 + t * .16);
  }
  // The face of each tiny spray is a poor approximation of its light.
  // Blend a little orientation into the normal of the enclosing crown.
  const norm = new THREE.Vector3();
  for (let j = 0; j < leaf.normals.length; j += 3) {
    norm.set(leaf.positions[j] * 2.4 + leaf.normals[j] * .21,
      .26 + .76 * (leaf.positions[j + 1] - crownStart) + Math.abs(leaf.normals[j + 1]) * .31,
      leaf.positions[j + 2] * 2.4 + leaf.normals[j + 2] * .21).normalize();
    norm.toArray(leaf.normals, j);
  }
  const result = { wood: wood.build(), leaves: leaf.build() };
  result.wood.userData = { species, detail, role: 'real branching timber' };
  result.leaves.userData = { species, detail, role: 'independent botanical leaf and needle cutouts' };
  return result;
}

/** Shared geometry instances across every forest section; no per-tree geometry builds. */
export function forestGeometry(species: ForestSpecies, variant: number, detail: ForestDetail): ForestGeometry {
  const key = `${species}/${variant}/${detail}`;
  let value = cache.get(key);
  if (!value) { value = createTree(species, variant, detail); cache.set(key, value); }
  return value;
}

/**
 * The far crowns: what a tree is when it is a few pixels across (the view far out, DistForest.tsx). Branches and
 * leaf cards cannot be told apart at that size, they only shimmer, so the whole tree is one closed crown of
 * thirty triangles. Use the opaque side of the leaf atlas for grain, and
 * turn successive whorls to break up the repeating hexagonal outline.
 */
const CROWN_COLOUR: Record<ForestSpecies, string> = {
  pine: '#495e51', spruce: '#364e47', birch: '#778b55', oak: '#617542', alder: '#516840', apple: '#596e43',
};
/** [height, radius, light] of each ring of a crown, bottom to top; a radius of 0 closes the crown to a point. */
const CROWN_PROFILE: Record<ForestSpecies, Array<[number, number, number]>> = {
  pine: [[.50, .36, .7], [.66, .56, .86], [.88, .32, 1], [1, 0, 1]],
  spruce: [[.12, .60, .66], [.40, .46, .84], [.72, .24, .96], [1, 0, 1]],
  birch: [[.38, .28, .7], [.58, .42, .86], [.82, .34, 1], [1, 0, 1]],
  oak: [[.36, .38, .7], [.56, .60, .88], [.80, .48, 1], [.98, 0, 1]],
  alder: [[.40, .30, .7], [.60, .46, .86], [.84, .36, 1], [1, 0, 1]],
  apple: [[.26, .42, .7], [.46, .62, .88], [.76, .46, 1], [.94, 0, 1]],
};
const CROWN_SIDES = 6;
const crowns = new Map<ForestSpecies, THREE.BufferGeometry>();

export function distCrown(species: ForestSpecies): THREE.BufferGeometry {
  let geometry = crowns.get(species);
  if (geometry) return geometry;
  const base = new THREE.Color(CROWN_COLOUR[species]);
  const positions: number[] = [], colours: number[] = [], indices: number[] = [], uvs: number[] = [];
  const rings: number[][] = [];
  for (const [y, radius, light] of CROWN_PROFILE[species]) {
    const ring: number[] = [];
    for (let side = 0; side < (radius > 0 ? CROWN_SIDES : 1); side++) {
      const layer = rings.length;
      const angle = side / CROWN_SIDES * Math.PI * 2 + layer * .32;
      const twist = Math.sin(side * 4.1 + layer * 4.4);
      const r = radius * (.94 + twist * .095);
      const ax = Math.cos(angle) * r + .042 * Math.sin(layer * 2.4);
      const az = Math.sin(angle) * r + .031 * Math.cos(layer * 1.8);
      ring.push(positions.length / 3);
      positions.push(ax, y + twist * radius * .087, az);
      uvs.push(.235 + ax * .17, .50 + az * .33);
      const brightness = light * (1.29 + twist * .21);
      colours.push(base.r * brightness, base.g * brightness, base.b * brightness);
    }
    rings.push(ring);
  }
  // Counter-clockwise from outside; the underside is left open (it is never in view, nor in the sun's).
  for (let r = 0; r + 1 < rings.length; r++) {
    const low = rings[r], high = rings[r + 1];
    for (let side = 0; side < CROWN_SIDES; side++) {
      const next = (side + 1) % CROWN_SIDES;
      if (high.length === 1) indices.push(low[side], high[0], low[next]);
      else indices.push(low[side], high[next], low[next], low[side], high[side], high[next]);
    }
  }
  geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.userData = { species, detail: 'dist', role: 'closed far crown' };
  crowns.set(species, geometry);
  return geometry;
}

/**
 * At tactical zoom the branches are smaller than a pixel, but the gaps
 * between their tips are visible. Model the mass of each bough as a separate,
 * irregular whorl. The trunk, shadowed skirts and sunlit tips form one mesh.
 * All species share an opaque interior and cutout branch tips.
 */
const middleTrees = new Map<ForestSpecies, THREE.BufferGeometry>();
export function middleTree(species: ForestSpecies): THREE.BufferGeometry {
  const cached = middleTrees.get(species);
  if (cached) return cached;
  const pine = species === 'pine', spruce = species === 'spruce', conifer = pine || spruce;
  const oak = species === 'oak', birch = species === 'birch', apple = species === 'apple';
  const base = new THREE.Color(CROWN_COLOUR[species]);
  const bark = new THREE.Color(birch ? '#bcbaa4' : pine ? '#895e46' : '#655040');
  const profile = CROWN_PROFILE[species];
  const rand = seeded(species.charCodeAt(1) * 31 + species.length);
  const writer = new MeshWriter();
  const girth = oak ? .05 : apple ? .04 : .028;
  writer.tube(v(0, -.025, 0), v(.018, .77, -.02), girth, girth * .45, 4);
  for (let i = 0; i < writer.colors.length; i += 3) bark.toArray(writer.colors, i);
  const vertex = (p: THREE.Vector3, n: THREE.Vector3, shade: number) => {
    const k = writer.addVertex(p, n.normalize(), p.x * .94 + p.y * .16, p.z * 1.49 + p.y * .68, shade);
    writer.colors[k * 3] *= base.r;
    writer.colors[k * 3 + 1] *= base.g;
    writer.colors[k * 3 + 2] *= base.b;
    return k;
  };
  // Opaque mass inside, broken leaf clusters at the outermost tips. Two
  // sprays tilted in different directions cost four triangles per branch.
  const sprays: [number, number, number, number, number, number][] = [];
  const bough = (x: number, y: number, z: number, radius: number, rise: number, rotation: number, sides: number) => {
    const light = (.49 + y * .70) * (.89 + rand() * .32);
    sprays.push([x, y, z, radius, rotation, light]);
    // Keep the angular interior under the textured tips, including when
    // looking across the canopy at a low angle.
    radius *= conifer ? .56 : .59;
    const top = vertex(v(x * .94, y + rise, z * .94), v(x * .3, 1, z * .3), light * 1.57);
    const bottom = vertex(v(x * .92, y - rise * .49, z * .92), v(x * .35, -1, z * .35), light * .56);
    const first = top + 2;
    for (let i = 0; i < sides; i++) {
      const a = rotation + Math.PI * 2 * (i + rand() * .19) / sides;
      const dx = Math.cos(a), dz = Math.sin(a);
      const r = radius * (.78 + .38 * rand());
      const point = v(x + r * dx, y + rise * (rand() - .5) * .46, z + r * dz);
      const n = v(dx + x, .19 + rand() * .45, dz + z);
      const j = vertex(point, n, light * (.74 + rand() * .44));
      const next = first + (i + 1) % sides;
      writer.indices.push(j, top, next, j, next, bottom);
    }
  };

  const count = spruce ? 10 : conifer ? 9 : 8;
  for (let i = 0; i < count; i++) {
    const t = i / count, a = i * golden;
    const spread = profile[1][1] * (conifer ? (spruce ? 1.25 : .91) * (1 - t * .79) : 1 - t * t * .44);
    const offset = spread * (.43 + .19 * rand());
    const height = profile[0][0] + (.84 - profile[0][0]) * t + rand() * .045;
    bough(Math.cos(a) * offset, height, Math.sin(a) * offset,
      spread * (conifer ? .52 : .59), (conifer ? .158 : .19) * (1 - .5 * t), a, conifer ? 3 : 4);
  }
  bough(.018, .805, -.012, spruce ? .15 : pine ? .22 : oak ? .34 : .26, .195, 1, 6);
  for (let j = 0; j < writer.uv.length; j += 2) {
    writer.uv[j] = Math.max(.02, Math.min(.48, .25 + .38 * (writer.uv[j] - .11)));
    writer.uv[j + 1] = Math.max(.02, Math.min(.98, writer.uv[j + 1] + .12));
  }
  for (const [x, y, z, size, a, light] of sprays) {
    for (const side of [-1, 1]) {
      const begin = writer.positions.length / 3;
      const reach = oak || apple ? .97 : 1.10;
      const p = v(x * reach, y + size * (.19 + rand() * .17), z * reach);
      const ang = a + side * (.33 + rand() * .38);
      const tip = oak || apple ? size * .89 : size;
      writer.sprig(p, tip * (conifer ? 2 : 1.95), tip * (conifer ? 1.81 : 1.86),
        ang, -1.11 + side * .43, light * (1.12 + rand() * .88));
      for (let j = begin; j < begin + 4; j++) {
        writer.uv[2 * j] = .502 + writer.uv[2 * j] * .496;
        writer.positions[3 * j + 1] = Math.min(.996, writer.positions[3 * j + 1]);
        writer.colors[j * 3] *= base.r;
        writer.colors[j * 3 + 1] *= base.g;
        writer.colors[j * 3 + 2] *= base.b;
      }
    }
  }
  const result = writer.build();
  result.userData = { species, detail: 'tactical' };
  middleTrees.set(species, result);
  return result;
}

/** Greyscale variation inside boughs. Mipmaps filter out the smaller leaves as the camera pulls back. */
export function boughTexture() {
  const side = 64, data = new Uint8Array(side * side * 4);
  const rand = seeded(917);
  const noise = Float32Array.from({ length: side * side }, rand);
  const sample = (x: number, y: number) => noise[(x & 63) + ((y & 63) * side)];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const fleck = sample(x, y), clump = (sample(x + 1, y) + sample(x, y + 1) + sample(x - 1, y + 1)) / 3;
    const value = Math.min(255, 30 + 168 * fleck + 163 * clump);
    const offset = (y * side + x) * 4;
    data[offset] = data[offset + 1] = data[offset + 2] = value;
    data[offset + 3] = 255;
  }
  const map = new THREE.DataTexture(data, side, side);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}


export const clusterMap = leafClusters(boughTexture());

/** Shadow-only branches at the same height and spread as the far crown.
 * Open gaps between the boughs and alpha-test leaf tips into the shadow map
 * instead of projecting the whole closed polygon onto roads and rooftops. */
const shadowBranches = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
export function crownShadow(crown: THREE.BufferGeometry) {
  const cached = shadowBranches.get(crown);
  if (cached) return cached;
  const profile = CROWN_PROFILE[crown.userData.species as ForestSpecies];
  const writer = new MeshWriter();
  for (let layer = 0; layer < 3; layer++) {
    const [y, radius] = profile[layer];
    for (let k = 0; k < 5; k++) {
      const a = k * Math.PI * .4 + layer * 1.21;
      const tip = v(Math.cos(a) * radius * .43, y, Math.sin(a) * radius * .43);
      writer.sprig(tip, radius * 1.15, radius * 1.45, a + 1.57, -1.2 + k * .13, 1);
    }
  }
  for (let k = 0; k < writer.uv.length; k += 2) writer.uv[k] = .51 + writer.uv[k] * .48;
  const result = writer.build();
  shadowBranches.set(crown, result);
  return result;
}
