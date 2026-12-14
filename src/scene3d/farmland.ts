import * as THREE from 'three';
import { EDGE_WATER_MAX, type EdgeWater } from './outerGround';

/**
 * Farmland for the ground beyond the board, drawn per pixel over the landscape material so field edges stay
 * sharp at every zoom: a patchwork of parcels, long and narrow, on a lattice turned a little off the map's axes
 * and wobbled so no boundary is ruled. Each parcel is pasture, young crop, ripe grain, hay, plough, rape or
 * fallow, with its rows or furrows (fading out where a row is under about four pixels), and some have a hedge
 * round them; woods stand over it in irregular stands, a canopy of crowns with fuzzy fringes (a speckle a pixel or two
 * wide from afar, smooth crowns near). The first thirty cells from the board are its own pasture carried on; beyond
 * them the fields come in whole, one by one (a field's own distance decides, so none is cut across, and none meets
 * the board's edge in a hard line). Where the board's own wood meets its edge, the wood carries on outwards, thinning
 * out into the pasture (`outerWood` in outerGround.ts gives each vertex its share, `vEdgeWood` here), and the rivers
 * and lakes the edge cuts carry on as painted water (`edgeWaters`, passed in).
 *
 * Colours are linear, the ground texture's own lightness showing through them.
 */
const FARMLAND_GLSL = `
      // Farmland beyond the board.
      vec2 fw = gUv / gTile;
      vec2 fp = fwidth(fw);
      float fPx = length(fp);
      float oD = length(max(max(-fw, vec2(0.0)), fw - uBoard));
      if (oD > 5.0) {
        vec3 base = diffuseColor.rgb;
        float tl = clamp(dot(base, vec3(0.3333)) / 0.2, 0.5, 1.6);
        vec2 wp = fw + (vec2(cNoise(fw * 0.012 + 3.1), cNoise(fw * 0.012 + 8.2)) - 0.5) * 20.0;
        vec2 pu = vec2(wp.x * 0.952 - wp.y * 0.305, wp.x * 0.305 + wp.y * 0.952);
        vec2 pq = pu / vec2(40.0, 26.0);
        vec2 pid = floor(pq);
        vec2 pe = min(fract(pq), 1.0 - fract(pq)) * vec2(40.0, 26.0);
        float edge = min(pe.x, pe.y);
        float pr = cHash(pid * 1.7 + 11.3), pr2 = cHash(pid * 3.1 + 2.9);
        // A parcel is farmland, whole, once its centre is far enough from the board: no field is cut across, and the
        // first thirty cells and more are pasture, the board's own ground carried on.
        vec2 pc = (pid + 0.5) * vec2(40.0, 26.0);
        vec2 pw = vec2(pc.x * 0.952 + pc.y * 0.305, pc.y * 0.952 - pc.x * 0.305);
        float on = step(30.0 + 40.0 * cHash(pid * 5.3 + 1.9), length(max(max(-pw, vec2(0.0)), pw - uBoard)));
        // The colour the parcel gives the ground, how fully, and its rows (spacing in cells, strength).
        vec3 target = base; float strength = 0.0, period = 2.2, contrast = 0.05;
        if (pr >= 0.97) { target = vec3(0.48, 0.40, 0.05); strength = 0.80; period = 0.5; contrast = 0.12; }
        else if (pr >= 0.88) { target = vec3(0.28, 0.24, 0.12); strength = 0.75; period = 1.0; contrast = 0.10; }
        else if (pr >= 0.80) { target = vec3(0.20, 0.135, 0.08); strength = 0.90; period = 0.6; contrast = 0.30; }
        else if (pr >= 0.70) { target = vec3(0.34, 0.29, 0.13); strength = 0.85; period = 1.6; contrast = 0.12; }
        else if (pr >= 0.58) { target = vec3(0.42, 0.31, 0.08); strength = 0.80; period = 0.5; contrast = 0.16; }
        else if (pr >= 0.42) { target = vec3(0.16, 0.29, 0.05); strength = 0.85; period = 0.45; contrast = 0.20; }
        float rows = 0.5 + 0.5 * sin((pr2 < 0.5 ? pu.x : pu.y) * 6.2832 / period);
        float rowVis = 1.0 - smoothstep(period * 0.15, period * 0.45, fPx);
        vec3 farm = mix(base, target * mix(1.0, tl, 0.55), strength * on);
        farm *= mix(1.0, (0.92 + 0.16 * cNoise(fw * 0.2 + pid * 7.0)) * (1.0 + (rows - 0.5) * contrast * rowVis), on);
        // The boundary: a grass margin, a hedge along some (the line is never thinner than a pixel and a quarter).
        float line = (1.0 - smoothstep(0.0, max(0.35, fPx * 1.3), edge)) * on;
        float hedge = (1.0 - smoothstep(0.2, 0.6, edge)) * step(0.55, pr2) * (1.0 - smoothstep(0.2, 0.6, fPx)) * on;
        farm = mix(farm, base * 0.9, line * 0.9);
        farm = mix(farm, vec3(0.04, 0.09, 0.03) * (0.7 + 0.6 * cNoise(fw * 3.0)), hedge * 0.8);
        diffuseColor.rgb = farm;
      }
      // Woods, over the farmland and over the ground along the board's edge. Stands of them with ragged, fuzzy fringes; they
      // draw back from the board, except where the board's own wood meets its edge (vEdgeWood, from the vertices): that one
      // carries on outwards, thinning out, and is no longer cut off in a line.
      if (oD > 0.5) {
        // Crowns seen from afar: a speckle a pixel or two wide, on lattices whose cells are a power of two cells across (each way
        // on its own, so a cell stays about as wide as it is tall on the screen however the ground is foreshortened). It stands
        // still as the view moves and fades from one size to the next as it zooms, a size looking the same whether it is fading
        // in or out (each has a seed of its own). It takes over from the smooth crowns as those shrink below a pixel (a noise
        // sampled at the pixel's own scale would crawl instead).
        vec2 sz = log2(max(fp * 1.6, 0.25)), sz0 = floor(sz), lf = sz - sz0, c0 = exp2(sz0);
        float h00 = cHash(floor(fw / c0) + 3.7 + sz0.x * 7.3 + sz0.y * 11.1);
        float h10 = cHash(floor(fw / (c0 * vec2(2.0, 1.0))) + 3.7 + (sz0.x + 1.0) * 7.3 + sz0.y * 11.1);
        float h01 = cHash(floor(fw / (c0 * vec2(1.0, 2.0))) + 3.7 + sz0.x * 7.3 + (sz0.y + 1.0) * 11.1);
        float h11 = cHash(floor(fw / (c0 * 2.0)) + 3.7 + (sz0.x + 1.0) * 7.3 + (sz0.y + 1.0) * 11.1);
        // The sizes are independent of one another, so the blend of them is scaled back up to keep the speckle as strong half way.
        vec4 wt = vec4((1.0 - lf.x) * (1.0 - lf.y), lf.x * (1.0 - lf.y), (1.0 - lf.x) * lf.y, lf.x * lf.y);
        float speck = (dot(wt, vec4(h00, h10, h01, h11)) - 0.5) * inversesqrt(dot(wt, wt));
        float grain = smoothstep(0.06, 0.25, fPx);
        float near = 1.0 - smoothstep(0.25, 1.0, fPx);
        // The same noise turned, so no lattice shows as squares.
        vec2 q1 = vec2(0.8 * fw.x - 0.6 * fw.y, 0.6 * fw.x + 0.8 * fw.y), q2 = vec2(-0.17 * fw.x - 0.98 * fw.y, 0.98 * fw.x - 0.17 * fw.y);
        float stand = cNoise(fw * 0.011 + 31.7) * 0.6 + cNoise(fw * 0.027 + 17.3) * 0.4
          + (cNoise(q1 * 0.09 + 3.3) - 0.5) * 0.14 + (cNoise(q2 * 0.31 + 12.9) - 0.5) * 0.10 * near + speck * 0.05 * grain
          - 0.25 * (1.0 - smoothstep(20.0, 60.0, oD));
        // The board's wood carried on: where its share (vEdgeWood) is over a limit that wanders from place to place, so the
        // wood's far fringe is ragged, not a line parallel to the edge.
        float carried = 0.0;
        if (vEdgeWood > 0.0) {
          float edgeLimit = 0.15 + 0.55 * cNoise(q1 * 0.07 + 7.7) + (cNoise(q2 * 0.33 + 1.3) - 0.5) * 0.25 * near;
          carried = smoothstep(edgeLimit - 0.012, edgeLimit + 0.012, vEdgeWood + speck * 0.08 * grain);
        }
        float wood = max(smoothstep(0.6155, 0.6395, stand) * step(5.0, oD), carried) * smoothstep(0.5, 3.0, oD);
        if (wood > 0.002) {
          // The canopy: crowns, dark between them and lit on their tops. A smooth octave of them drops out once a pixel is
          // wider than about half a crown; the speckle stands in for them.
          float crown = 0.5 + (cNoise(fw * 4.1 + 2.7) - 0.5) * 0.60 * (1.0 - smoothstep(0.06, 0.15, fPx))
            + (cNoise(q1 * 1.6 + 5.3) - 0.5) * 0.75 * (1.0 - smoothstep(0.15, 0.40, fPx))
            + (cNoise(q2 * 0.45 + 9.1) - 0.5) * 0.45 * (1.0 - smoothstep(0.40, 1.00, fPx))
            + speck * 0.9 * grain;
          // Stands of conifers (darker, bluer) and of broadleaves (a little lighter and yellower), a hundred cells or so across;
          // the tone between the crowns is far darker than on them, and their average is the board's own forest from afar.
          float broad = smoothstep(0.35, 0.65, cNoise(q1 * 0.02 + 61.3));
          vec3 shade = mix(vec3(0.029, 0.044, 0.014), vec3(0.035, 0.048, 0.013), broad);
          vec3 lit = mix(vec3(0.185, 0.300, 0.096), vec3(0.210, 0.315, 0.088), broad);
          vec3 canopy = mix(shade, lit, smoothstep(0.0, 1.0, crown));
          diffuseColor.rgb = mix(diffuseColor.rgb, canopy, wood);
        }
      }
`;

/**
 * Streams and lakes the board's edge cuts, carried on past it and painted over everything else, after the cloud shadows (the
 * board's own water takes none, so neither does this): the ground out there is far too coarse to hold a stream three cells wide.
 * uStreamA: where the water leaves the board (xy) and which way it goes on (zw); uStreamB: half its width there, how far it runs,
 * 1 for a lake (it ends in a rounded end, a stream does not) and a number of its own. The ground beside it is a little darker, wet.
 */
const STREAMS_GLSL = `
      for (int si = 0; si < STREAMS; si++) {
        vec4 sa = uStreamA[si], sb = uStreamB[si];
        vec2 sp = fw - sa.xy;
        float al = dot(sp, sa.zw), lat = dot(sp, vec2(-sa.w, sa.z));
        // Only a strip is looked at, the rest of the ground is left at once (and changed in nothing by it). Its reach across: the
        // widest the water gets (1.31 of its half width at the edge, the wavering included), the wander (at most 5.6 cells), the
        // bank beside it (0.6) and the soft edge (0.7 of a pixel); the 6.6 and the pixel's width cover the last three.
        if (al > 0.0 && al < sb.y && abs(lat) < sb.x * 1.31 + 6.6 + fPx) {
          // Its course wanders, not at all at first (it meets the board's own water where that ends), more with distance.
          float wob = smoothstep(8.0, 80.0, al) * (sin(al * 0.043 + sb.w) * 4.0 + sin(al * 0.117 + sb.w * 2.3) * 1.6);
          float across = lat - wob, off = abs(across);
          float end = sb.z > 0.5 ? sqrt(max(1.0 - (al / sb.y) * (al / sb.y), 0.0)) : 1.0 - smoothstep(sb.y - 60.0, sb.y, al);
          // Near enough to see, the banks are not ruled lines: the width wavers by a tenth or so (and not at all at the board's edge).
          float seen = 1.0 - smoothstep(0.2, 0.6, fPx);
          float jag = (cNoise(vec2(al * 0.35, sb.w * 5.0)) - 0.5) * 0.25 * smoothstep(0.0, 6.0, al) * seen;
          float hw = sb.x * (1.0 + 0.18 * smoothstep(8.0, 40.0, al) * sin(al * 0.071 + sb.w * 3.1) + jag) * end;
          // The edge is soft by about a pixel (and covers as much as it should however far the view is).
          float soft = max(0.2, fPx * 0.7), here = smoothstep(0.0, 0.6, hw);
          float wat = (1.0 - smoothstep(hw - soft, hw + soft, off)) * here;
          float bank = (1.0 - smoothstep(hw, hw + 0.6 + soft, off)) * here;
          // The board's own water is one dark teal right across, a shade lighter and greener only in the last half cell at its banks;
          // streaked along its flow when close enough to see (and not at its start, where it must match the board's own water:
          // the streak there is one lattice cell, 4.5 cells, wide, and a darker one is a patch beside the water it joins).
          vec3 wcol = mix(vec3(0.0567, 0.1297, 0.1177), vec3(0.0741, 0.1450, 0.1123), smoothstep(hw - 0.45, hw, off));
          float flow = cNoise(vec2(al * 0.22, across * 0.9) + sb.w * 3.0);
          wcol *= 1.0 + (flow - 0.5) * 0.3 * seen * smoothstep(3.0, 14.0, al);
          diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.16 * bank), wcol, wat);
        }
      }
`;

/** Where the farmland goes in the landscape material's fragment shader: before the cloud shadows fall on it. */
const BEFORE = '// Drifting cloud shadows';
/** The last of the cloud shadows: the waters are painted straight after it. */
const AFTER_CLOUDS = 'diffuseColor.rgb *= 1.0 - smoothstep(0.52, 0.74, cloud) * 0.26;';

/**
 * Add the farmland beyond a `board.w` x `board.h` board to a landscape material (see landscapeMaterial), with the streams
 * and lakes its edge cuts (`edgeWaters`, outerGround.ts) carried on past it.
 */
export function withFarmland<T extends THREE.Material>(material: T, board: { w: number; h: number }, waters: ReadonlyArray<EdgeWater> = []): T {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
  const kept = waters.slice(0, EDGE_WATER_MAX), size = Math.max(kept.length, 1);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uBoard = { value: new THREE.Vector2(board.w, board.h) };
    // Per water: where it leaves the board and which way it goes, then half its width, how far it runs, lake or stream, a seed of its own.
    shader.uniforms.uStreamA = { value: Array.from({ length: size }, (_, i) => kept[i] ? new THREE.Vector4(kept[i].x, kept[i].z, kept[i].dx, kept[i].dz) : new THREE.Vector4()) };
    shader.uniforms.uStreamB = { value: Array.from({ length: size }, (_, i) => kept[i] ? new THREE.Vector4(kept[i].half, kept[i].length, kept[i].lake ? 1 : 0, (kept[i].x * 0.37 + kept[i].z * 0.91) % 6.2832) : new THREE.Vector4()) };
    // The geometry's `edgeWood` (outerGround.ts) reaches the fragment shader as a varying; a geometry without it reads 0.
    shader.vertexShader = 'attribute float edgeWood;\nvarying float vEdgeWood;\n' + shader.vertexShader.replace('void main() {', 'void main() {\n  vEdgeWood = edgeWood;');
    // (The waters go after the cloud shadows; where those are not to be found they go before them, with the rest.)
    const afterClouds = shader.fragmentShader.includes(AFTER_CLOUDS);
    shader.fragmentShader = `uniform vec2 uBoard;\nvarying float vEdgeWood;\n#define STREAMS ${kept.length}\nuniform vec4 uStreamA[${size}];\nuniform vec4 uStreamB[${size}];\n`
      + shader.fragmentShader.replace(BEFORE, FARMLAND_GLSL + (afterClouds ? '' : STREAMS_GLSL) + '      ' + BEFORE)
        .replace(AFTER_CLOUDS, AFTER_CLOUDS + STREAMS_GLSL);
  };
  material.customProgramCacheKey = () => `${key.call(material)}-farmland-v3-w${kept.length}`;
  return material;
}
