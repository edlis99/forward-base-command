import * as THREE from 'three';

/**
 * Farmland for the ground beyond the board, drawn per pixel over the landscape material so field edges stay
 * sharp at every zoom: a patchwork of parcels, long and narrow, on a lattice turned a little off the map's axes
 * and wobbled so no boundary is ruled. Each parcel is pasture, young crop, ripe grain, hay, plough, rape or
 * fallow, with its rows or furrows (fading out where a row is under about four pixels), and some have a hedge
 * round them; woods stand over it in irregular stands. The first thirty cells from the board are its own pasture
 * carried on; beyond them the fields come in whole, one by one (a field's own distance decides, so none is cut
 * across, and none meets the board's edge in a hard line).
 *
 * Colours are linear, the ground texture's own lightness showing through them.
 */
const FARMLAND_GLSL = `
      // Farmland beyond the board.
      vec2 fw = gUv / gTile;
      float fPx = length(fwidth(fw));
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
        // Woods, in stands (a stand's edge stays sharp but draws back from the board): a canopy of crowns, dark between them, lit on their tops.
        float wood = smoothstep(0.645, 0.67, cNoise(fw * 0.011 + 31.7) * 0.6 + cNoise(fw * 0.027 + 17.3) * 0.4 + cNoise(fw * 0.09 + 3.3) * 0.06
          - 0.25 * (1.0 - smoothstep(20.0, 60.0, oD)));
        float crown = cNoise(fw * 1.6 + 5.3) * 0.55 + cNoise(fw * 4.1 + 2.7) * 0.45;
        vec3 canopy = mix(vec3(0.022, 0.05, 0.016), vec3(0.085, 0.13, 0.04), smoothstep(0.25, 0.75, crown));
        diffuseColor.rgb = mix(farm, canopy, wood);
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
    shader.fragmentShader = 'uniform vec2 uBoard;\n' + shader.fragmentShader.replace(BEFORE, FARMLAND_GLSL + '      ' + BEFORE);
  };
  material.customProgramCacheKey = () => `${key.call(material)}-farmland-v1`;
  return material;
}
