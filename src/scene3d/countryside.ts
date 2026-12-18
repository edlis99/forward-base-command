/**
 * All passes use the same world coordinates. Fields follow long, slightly bent
 * boundaries, with different lengths and offsets in neighbouring strips.
 * Leave a grass headland between crops. Rows, cut hay and tractor lanes fade
 * before their spacing drops below the resolution of the screen.
 */
export const FIELD_COLOUR = /* glsl */ `
float fieldCoverage(vec2 grass, float town, float roadEdge) {
  return smoothstep(.33, .92, grass.x + .68 * grass.y) *
    (1. - smoothstep(.05, .49, town)) * (1. - smoothstep(-.47, -.16, roadEdge));
}
vec3 fieldColour(vec2 p, vec3 base, float usable, float variation, vec2 stepSize) {
  float footprint = max(stepSize.x, stepSize.y);
  float luminance = dot(base, vec3(.26, .64, .10));
  // Older swards and dry stalks, a cooler shadow under the grass.
  vec3 turf = mix(base, luminance * vec3(.86, .98, .60), .39) * vec3(.94, .94, 1.07);
  vec2 uv = mat2(.943, -.333, .333, .943) * p;
  vec2 swath = uv + 1.12 * sin(uv.yx * vec2(.092,.079) + vec2(1.7,2.1))
                  + 1.85 * sin(uv.xy * .037);
  float row = floor(swath.y / 12.0);
  float shift = cHash(vec2(row, 23.0));
  float width = 15. + 13. * shift;
  float cx = (swath.x + shift * 23.) / width;
  float q = fract(swath.y / 12.0);
  vec2 plot = vec2(floor(cx), row);
  float choice = cHash(plot + 9.17);
  float divider = .32 + .34 * cHash(plot + 4.1);
  float split = step(.26, choice);
  float strip = step(divider, q) * split;
  float d = min(min(fract(cx), 1. - fract(cx)) * width, min(q, 1. - q) * 12.);
  d = min(d, mix(50., abs(q - divider) * 12., split));
  float seed = cHash(plot * vec2(1.6, 3.9) + strip * 27.1 + 1.7);
  float expiry = 1. - smoothstep(.34, .84, footprint);
  float border = smoothstep(.055, .185 + footprint * .68, d + (variation - .5) * .16);
  float across = (choice < .23 ? uv.x : uv.y) + .08 * sin(.54 * uv.x + shift) + seed * 12.;
  float crop = smoothstep(.13, .22, seed);
  // Late summer in the district. Old pasture, mown meadow, young crop,
  // stubble, standing grain, and occasional strips of freshly worked soil.
  vec3 tint = seed < .21 ? vec3(.124, .169, .071) :
              seed < .41 ? vec3(.204, .213, .092) :
              seed < .63 ? vec3(.133, .193, .070) :
              seed < .79 ? vec3(.305, .236, .120) :
              seed < .92 ? vec3(.371, .295, .112) : vec3(.139, .094, .061);
  vec3 field = mix(turf, tint * clamp(.57 + 2.45 * luminance, .61, 1.47), .44 + .40 * crop);
  float pitch = seed < .41 ? .47 : seed < .63 ? .18 : .28;
  float rows = sin(across * 6.283185 / pitch);
  float swathLight = sin(across * 6.283185 / 1.36);
  float track = abs(fract(across / 1.36) - .5) * 1.36;
  float wheels = 1. - smoothstep(.012, .032 + footprint * .9, abs(track - .072));
  float hay = 1. - smoothstep(.025, .078 + footprint, abs(track - .38));
  float rowLight = rows * .087 * (1. - smoothstep(.15, .55, footprint / pitch));
  float tram = (seed < .41 ? hay * .105 : -wheels * .225) * (1. - smoothstep(.03, .17, footprint));
  float headland = smoothstep(.24, .72, d);
  field *= 1. + crop * headland * (rowLight + tram + swathLight * .044 * expiry);
  field *= 1. - .10 * (1. - headland) * expiry;
  return mix(turf, mix(turf * .86, field, border), usable);
}
`;
