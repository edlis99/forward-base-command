import * as THREE from 'three';

/**
 * Farmland for the ground beyond the board, drawn per pixel over the landscape material so field edges stay
 * sharp at every zoom: a patchwork of parcels, long and narrow, on a lattice turned a little off the map's axes
 * and wobbled so no boundary is ruled. Each parcel is pasture, young crop, ripe grain, hay, plough, rape or
 * fallow, with its rows or furrows (fading out where a row is under about four pixels), and some have a hedge
 * round them; woods stand over it in irregular stands, a canopy of crowns with fuzzy fringes (a speckle a pixel or two
 * wide from afar, smooth crowns near). The first thirty cells from the board are its own pasture carried on; beyond
 * them the fields come in whole, one by one (a field's own distance decides, so none is cut across, and none meets
 * the board's edge in a hard line). Where the board's own wood meets its edge, the wood carries on outwards, thinning
 * out into the pasture (`outerWood` in outerGround.ts gives each vertex its share, `vEdgeWood` here).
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

/** Where the farmland goes in the landscape material's fragment shader: before the cloud shadows fall on it. */
const BEFORE = '// Drifting cloud shadows';

/** Add the farmland beyond a `board.w` x `board.h` board to a landscape material (see landscapeMaterial). */
export function withFarmland<T extends THREE.Material>(material: T, board: { w: number; h: number }): T {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uBoard = { value: new THREE.Vector2(board.w, board.h) };
    // The geometry's `edgeWood` (outerGround.ts) reaches the fragment shader as a varying; a geometry without it reads 0.
    shader.vertexShader = 'attribute float edgeWood;\nvarying float vEdgeWood;\n' + shader.vertexShader.replace('void main() {', 'void main() {\n  vEdgeWood = edgeWood;');
    shader.fragmentShader = 'uniform vec2 uBoard;\nvarying float vEdgeWood;\n' + shader.fragmentShader.replace(BEFORE, FARMLAND_GLSL + '      ' + BEFORE);
  };
  material.customProgramCacheKey = () => `${key.call(material)}-farmland-v2`;
  return material;
}
