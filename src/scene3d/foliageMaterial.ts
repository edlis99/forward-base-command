import * as THREE from 'three';
import { MAX_REVEAL, revealUniforms } from './canopyReveal';

/**
 * The material of the round shrubs on the ground: the bushes of the hedgerows and the scrub on open fields.
 *
 * Each shrub is a smooth sphere stretched by its instance matrix, and a plain smooth sphere reads as a toy: a
 * green ball. Without a texture and without more triangles, this gives it what a shrub has seen from a height:
 *   - a lumpy outline: every vertex is pushed out or in along its normal by a little value noise,
 *   - a dark underside and a bright crown, so the mass has depth where the sun does not reach,
 *   - mottling in two sizes, the light and dark clumps of leaves, the light ones warmer and yellower and the
 *     dark ones cooler, as foliage is.
 * The noise is seeded by where the shrub stands, so the bushes along one hedge are not copies of one bush.
 *
 * And a hedge has a window in it for each of your soldiers who stands in it or by it: a soldier is about a
 * quarter of a cell tall, a hedge crown is three times that, and a man standing in a hedgerow cell would
 * otherwise vanish. The leaves between the eye and him are dissolved into a fine stipple, in a round window
 * about as wide as he is tall, and nothing else of the hedge is touched. (The tree canopies thin out the same
 * way from above, `canopyReveal.ts`, but a hedge is too low to thin from above: the leaves that hide a soldier
 * are the ones in front of him.)
 */

/** How far from the line of sight to a soldier the leaves are cut (cells): clear out to half of this, a stipple out to all of it. */
export const HEDGE_WINDOW = 0.34;
/** Where the window is aimed: this far above a soldier's feet (cells), about the middle of him. */
export const HEDGE_WINDOW_HEIGHT = 0.14;

const NOISE = /* glsl */ `
float folHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float folNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(folHash(i), folHash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(folHash(i + vec3(0.0, 1.0, 0.0)), folHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(folHash(i + vec3(0.0, 0.0, 1.0)), folHash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(folHash(i + vec3(0.0, 1.0, 1.0)), folHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}`;

const VARYINGS = /* glsl */ `
varying vec3 vFolPos;
varying float vFolSeed;
varying vec3 vRevealPos;`;

const REVEAL_UNIFORMS = /* glsl */ `
uniform vec3 revealPts[${MAX_REVEAL}];
uniform int revealCount;`;

const VERTEX = /* glsl */ `
#ifdef USE_INSTANCING
  vec2 folAt = instanceMatrix[3].xz;
#else
  vec2 folAt = vec2(0.0);
#endif
vFolSeed = fract(sin(dot(folAt, vec2(12.9898, 78.233))) * 43758.5453);
vFolPos = position;
transformed += normal * (folNoise(position * 1.7 + vFolSeed * 29.0) - 0.5) * 0.42;
#ifdef USE_INSTANCING
  vRevealPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
  vRevealPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif`;

const FRAGMENT = /* glsl */ `
float folCrown = smoothstep(-0.55, 0.85, vFolPos.y);
float folClump = 0.6 * folNoise(vFolPos * 4.2 + vFolSeed * 41.0) + 0.4 * folNoise(vFolPos * 9.0 + vFolSeed * 17.0);
vec3 folTint = mix(vec3(0.88, 0.97, 0.95), vec3(1.08, 1.03, 0.88), folClump);
diffuseColor.rgb *= folTint * mix(0.55, 1.14, folCrown) * (0.29 + 1.45 * folClump);`;

// For each soldier: the leaves nearer the eye than he is, and within the window's width of the line of sight to him.
const REVEAL = /* glsl */ `
vec3 folFromEye = vRevealPos - cameraPosition;
for (int i = 0; i < ${MAX_REVEAL}; i++) {
  if (i >= revealCount) break;
  vec3 folToMan = revealPts[i] + vec3(0.0, ${HEDGE_WINDOW_HEIGHT.toFixed(2)}, 0.0) - cameraPosition;
  float folManAt = length(folToMan);
  vec3 folSight = folToMan / folManAt;
  float folAlong = dot(folFromEye, folSight);
  if (folAlong < folManAt - 0.04) {
    float folOff = length(folFromEye - folSight * folAlong);
    float folCut = 1.0 - smoothstep(${(HEDGE_WINDOW * 0.5).toFixed(2)}, ${HEDGE_WINDOW.toFixed(2)}, folOff);
    if (fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) < folCut) discard;
  }
}`;

/** Put `code` after the first `token` in a shader's source. A chunk that is not there is a warning, not a crash. */
function after(source: string, token: string, code: string) {
  if (!source.includes(token)) {
    console.warn(`Foliage shader: ${token} not found in the standard material's shader; shrubs stay plain.`);
    return source;
  }
  return source.replace(token, () => `${token}\n${code}`);
}

/** The standard material's shaders with the foliage look added: used by the material below, and by its test. */
export function patchFoliageShader(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = after(after(shader.vertexShader, '#include <common>', VARYINGS + NOISE), '#include <begin_vertex>', VERTEX);
  shader.fragmentShader = after(after(after(shader.fragmentShader, '#include <common>', VARYINGS + REVEAL_UNIFORMS + NOISE),
    '#include <color_fragment>', FRAGMENT), '#include <clipping_planes_fragment>', REVEAL);
}

let shared: THREE.MeshStandardMaterial | null = null;

/** One material for every shrub on the map: white, so that each instance's own green is what shows. */
export function foliageMaterial() {
  if (!shared) {
    shared = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    shared.onBeforeCompile = shader => {
      shader.uniforms.revealPts = revealUniforms.revealPts;
      shader.uniforms.revealCount = revealUniforms.revealCount;
      patchFoliageShader(shader);
    };
    shared.customProgramCacheKey = () => 'foliage-v3';
  }
  return shared;
}
