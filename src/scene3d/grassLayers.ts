import * as THREE from 'three';
import type { TerrainCell } from '../game/types';
import type { MapSection } from './mapSections';
import { ambienceUniforms } from './ambienceUniforms';
import { groundTex, TILE_CELLS } from './groundTextures';
import { COVER_UV, GRASS_LAYERS_ORDER, grassMask, MEADOW_HEIGHT, PASTURE_HEIGHT, trampleMap } from './groundCover';
import { distanceToSection, shellFade, shellRadius } from './grassReach';
import { viewFocus } from './viewFocus';
import { FIELD_COLOUR } from './countryside';
import { ROAD_GUTTER, ROAD_E_MAX } from './roadMaterial';

/** Layers of grass stacked over the ground, one instance of each ground section's mesh apiece. */
export const SHELL_LAYERS = 8;

/**
 * Blade heights for the shells: a tiling 256-texel field (a texel is about
 * 2 cm of ground) where most texels carry a blade of some height, in clumps,
 * with bare soil between. Mipmapped, so far off it melts into an even sward.
 */
function bladeTexture(): THREE.DataTexture {
  const size = 256, data = new Uint8Array(size * size * 4);
  let seed = 90127;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lattice = Array.from({ length: 17 * 17 }, rnd);
  const clump = (x: number, y: number) => {
    const u = x / 16, v = y / 16, i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
    const at = (a: number, b: number) => lattice[(b % 16) * 17 + (a % 16)];
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = clump(x, y), r = rnd();
    const blade = r < .82 ? (.3 + .7 * rnd()) * (.55 + .45 * c) : r * .25;
    const v = Math.round(blade * 255), o = (y * size + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  return tex;
}

/** The sward's shader: the ground drawn again as stacked layers, each keeping only the pixels where a blade reaches that high. */
export function grassMaterial(uniforms: Record<string, THREE.IUniform>, region?: { roads: THREE.Texture; section: MapSection }) {
  // No depth written: units and rings are never hidden in the grass (see GRASS_LAYERS_ORDER). Pulled a hair towards
  // the camera so the lowest layers win the depth test against the ground they lie on, far off as well as near.
  const m = new THREE.MeshLambertMaterial({ color: '#ffffff', depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { uTime: ambienceUniforms.uTime });
    if (region) {
      const { section, roads } = region;
      shader.uniforms.uPlan = { value: roads.userData.overlap };
      shader.uniforms.uStreet = { value: roads };
      shader.uniforms.uBounds = { value: new THREE.Vector4(section.x - ROAD_GUTTER, section.y - ROAD_GUTTER,
        section.width + 2 * ROAD_GUTTER, section.height + 2 * ROAD_GUTTER) };
    }
    shader.vertexShader = `
      ${region ? 'attribute vec3 splatA; varying vec2 vGrassWeight;' : ''}
      uniform sampler2D uMask; uniform sampler2D uTrample; uniform vec2 uCoverUv; uniform float uPasture; uniform float uMeadow;
      uniform float uFade; uniform float uTime; uniform float uLayers; uniform vec2 uCentre; uniform float uRadius;
      varying vec3 vGround; varying float vLevel;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        // The layer this instance draws: the first an eighth of the way up the sward, the last at its full height.
        float aShell = float(gl_InstanceID + 1) / uLayers;
        vec2 cuv = position.xz * uCoverUv;
        vec2 grass = texture2D(uMask, cuv).rg;
        float flattened = texture2D(uTrample, cuv).r;
        // Fades out round the patch's edge (a circle: a square's straight edges showed).
        float edge = 1.0 - smoothstep(uRadius * 0.6, uRadius, length(position.xz - uCentre));
        float h = mix(uPasture, uMeadow, grass.g) * uFade * edge * (1.0 - flattened * 0.88);
        vLevel = aShell;
        vGround = position;
        ${region ? 'vGrassWeight = splatA.xy;' : ''}
        transformed.y += aShell * h + 0.003;
        // The meadow's wind waves lean the upper sward.
        float ph = dot(position.xz, vec2(0.83, 0.56)) * 0.9 - uTime * 1.6;
        float sway = sin(ph) * 0.55 + sin(ph * 2.7 + position.x * 3.1) * 0.2 + 0.3;
        transformed.xz += vec2(0.83, 0.56) * sway * h * 0.5 * aShell * aShell;`);
    // One shadow lookup per layer, not the soft filter's sixteen.
    shader.fragmentShader = `#undef SHADOWMAP_TYPE_PCF_SOFT
      uniform sampler2D uMask; uniform sampler2D uTrample; uniform vec2 uCoverUv; uniform sampler2D uBlades; uniform float uFade;
      uniform sampler2D gGrass; uniform sampler2D gField; uniform float gTile; uniform float uTime;
      varying vec3 vGround; varying float vLevel;
      float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float sNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x), u.y); }
      ${region ? 'uniform sampler2D uPlan; uniform sampler2D uStreet; uniform vec4 uBounds; varying vec2 vGrassWeight;' + FIELD_COLOUR : ''}
      ` + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec2 p = vGround.xz, cuv = p * uCoverUv;
        vec2 grass = texture2D(uMask, cuv).rg;
        float flattened = texture2D(uTrample, cuv).r;
        float blade = texture2D(uBlades, p * 2.0).r * 0.6 + texture2D(uBlades, mat2(0.8, -0.6, 0.6, 0.8) * p * 4.7 + 0.37).r * 0.4;
        float strand = blade * smoothstep(0.08, 0.7, grass.r) * (1.0 - flattened * 0.9) * (0.55 + 0.45 * uFade);
        ${region ? `
        vec2 areaUv = (p - uBounds.xy) / uBounds.zw;
        vec4 parcel = texture2D(uPlan, areaUv);
        vec2 stepSize = fwidth(p);
        float roadEdge = (texture2D(uStreet, areaUv).r - .5) * ${(2 * ROAD_E_MAX).toFixed(2)};
        strand *= (1. - smoothstep(.04, .47, parcel.a)) * (1. - smoothstep(-.19, -.08, roadEdge));
        ` : ''}
        if (vLevel > strand) discard;
        // The same photographed grass as the ground beneath, with its meadow
        // patches, shaded deep in the sward and lighter at the tips.
        vec2 gUv = p * gTile, uvB = mat2(0.8, -0.6, 0.6, 0.8) * gUv * 0.37 + 0.31;
        vec3 pasture = (texture2D(gGrass, gUv).rgb * 0.65 + texture2D(gGrass, uvB).rgb * 0.35) * vec3(0.74, 1.02, 0.60);
        vec3 meadow = (texture2D(gField, gUv).rgb * 0.65 + texture2D(gField, uvB).rgb * 0.35) * vec3(0.92, 1.0, 0.72);
        // As bright on average as the bare ground drawn where the layers fade out
        // (the edge of the patch, zooming out): no lighter patches or bands there.
        vec3 col = mix(pasture, meadow, grass.g) * 1.15;
        float broad = sNoise(p * 0.085 + 7.3) * 0.6 + sNoise(p * 0.21 + 2.1) * 0.4;
        float damp = sNoise(p * 0.13 + vec2(4.7, 9.1));
        vec3 shade = mix(vec3(0.86, 1.12, 0.74), vec3(1.16, 1.06, 0.74), smoothstep(0.42, 0.78, broad));
        shade = mix(shade, vec3(0.74, 0.92, 0.70), smoothstep(0.62, 0.86, damp) * 0.7);
        shade *= 0.9 + (sNoise(p * 1.9 + 3.7) * 0.6 + sNoise(p * 4.3 + 1.1) * 0.4) * 0.2;
        float wave = sin(dot(p, vec2(0.83, 0.56)) * 0.9 - uTime * 1.6 + sNoise(p * 0.15) * 4.0);
        shade *= 1.0 + smoothstep(0.35, 1.0, wave) * smoothstep(0.25, 0.75, sNoise(p * 0.05 + vec2(uTime * 0.05, 0.0))) * 0.075;
        ${region ? `
        float usable = fieldCoverage(vGrassWeight, parcel.g, roadEdge);
        col = fieldColour(p, col * shade, usable, sNoise(p * 3.85), stepSize);
        shade = vec3(mix(parcel.b, 1., .30 * smoothstep(.03, .4, parcel.g)));
        ` : ''}
        // Flattened grass (tracks, trodden paths) shows its paler, bent stalks.
        col *= mix(vec3(1.0), vec3(1.2, 1.12, 0.9), smoothstep(0.15, 0.7, flattened));
        diffuseColor.rgb = col * shade * mix(0.6 + flattened * 0.25, 1.1, vLevel);`);
  };
  m.customProgramCacheKey = () => `grass-shells-v5-${SHELL_LAYERS}-${!!region}`;
  return m;
}

/** What the ground sections share to draw their grass: a base material and its uniforms and the layer meshes now on show. */
export interface GrassLayers {
  material: THREE.MeshLambertMaterial;
  uniforms: Record<string, THREE.IUniform>;
  blades: THREE.DataTexture;
  /** The layer mesh of each ground section on show, with the section it covers. */
  meshes: Map<THREE.InstancedMesh, MapSection>;
}

/**
 * Grass with height: over the meadows round the point the camera looks at,
 * the ground is drawn again in stacked layers, each a little higher, keeping
 * only the pixels where a blade reaches that high. The sward stands like real
 * grass (thick at the roots, thin tips), sways in the same wind that runs over
 * the meadow colours, takes the shadows of units and trees, and lies flat
 * where vehicles have driven or soldiers walked (the trample map). It fades
 * out at the edge of the patch and as the camera climbs.
 *
 * The layers are the ground sections' own triangles (see `makeShellMesh`), so
 * they follow the ground exactly. They once lay on a grid of their own, split
 * into triangles a different way: on banks and slopes the ground stood up
 * through the lowest layers as hard dark squares and half squares.
 *
 * This makes what the sections share; `useGrassShells` keeps it in step with
 * the camera, and each section's `GroundSurface` draws its layers from it.
 */
export function makeGrassLayers(terrain: TerrainCell[][], regional: boolean): GrassLayers {
  const blades = bladeTexture();
  const uniforms: Record<string, THREE.IUniform> = {
    uLayers: { value: SHELL_LAYERS },
    uMask: { value: grassMask(terrain, regional) }, uTrample: { value: trampleMap(terrain).texture }, uCoverUv: { value: COVER_UV },
    uBlades: { value: blades }, uPasture: { value: PASTURE_HEIGHT }, uMeadow: { value: MEADOW_HEIGHT }, uFade: { value: 0 },
    uCentre: { value: new THREE.Vector2() }, uRadius: { value: shellRadius(0) },
    gGrass: { value: groundTex('grass', 'diffuse') }, gField: { value: groundTex('field', 'diffuse') }, gTile: { value: 1 / TILE_CELLS },
  };
  return { material: grassMaterial(uniforms), uniforms, blades, meshes: new Map() };
}

export function disposeGrassLayers(shells: GrassLayers) {
  shells.material.dispose();
  shells.blades.dispose();
}

/** Keeps the layers in step with the camera: how far they reach and how tall they stand, and which sections draw them. */
export function followCamera(shells: GrassLayers, camera: THREE.Camera, focus: { x: number; z: number } = { x: 0, z: 0 }) {
  const h = camera.position.y - (camera.userData.focusY ?? 0), { x, z } = viewFocus(camera, focus);
  const fade = shellFade(h), radius = shellRadius(h), u = shells.uniforms;
  u.uFade.value = fade; u.uRadius.value = radius; (u.uCentre.value as THREE.Vector2).set(x, z);
  // Only the sections within the patch draw their layers.
  // Once grass is only one or two pixels tall the intermediate layers
  // mostly resample the same pixels. Keep the full blade height at all LODs.
  const layers = h < 8 ? SHELL_LAYERS : h < 14 ? 5 : h < 21 ? 3 : 2;
  if (u.uLayers) u.uLayers.value = layers;
  for (const [mesh, section] of shells.meshes) {
    mesh.count = layers;
    mesh.visible = fade > 0 && distanceToSection(section, x, z) < radius;
  }
}

const NO_OFFSET = new THREE.Matrix4();

/**
 * The grass layers over one piece of ground: its mesh drawn again, a layer to an instance (the shader lifts each by
 * its number, so the ground's geometry serves as it is), which keeps the grass from ever sinking into the ground or
 * leaving it showing through. Hidden until the camera's frame shows it.
 */
export function makeShellMesh(geometry: THREE.BufferGeometry, material: THREE.Material) {
  const layers = new THREE.InstancedMesh(geometry, material, SHELL_LAYERS);
  for (let i = 0; i < SHELL_LAYERS; i++) layers.setMatrixAt(i, NO_OFFSET);
  layers.receiveShadow = true; layers.castShadow = false; layers.raycast = () => null;
  layers.renderOrder = GRASS_LAYERS_ORDER;
  layers.visible = false;
  return layers;
}
