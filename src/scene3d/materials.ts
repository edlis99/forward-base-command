import * as THREE from 'three';
import { hash2 } from './terrainHeight';

/** Grained material without downloads: world-scaled, repeatable and crisp close up. */
export function makeGrainTexture(repeat = 1) {
  const data = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < 128 * 128; i++) {
    const v = 200 + Math.floor(hash2(i % 128, Math.floor(i / 128)) * 55);
    data.set([v, v, v, 255], i * 4);
  }
  const tex = new THREE.DataTexture(data, 128, 128, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat); tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.needsUpdate = true; return tex;
}


// R3F returns the same Texture object for each useLoader consumer. Setting
// needsUpdate on every mounted section re-uploads the entire image and its
// mip chain. A new WebGL context uploads a cached texture on its first use.
export function prepareColourMap(texture: THREE.Texture, repeat: boolean, anisotropy: number, flipY = true) {
  const edge = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (texture.wrapS === edge && texture.wrapT === edge && texture.anisotropy === anisotropy &&
      texture.colorSpace === THREE.SRGBColorSpace && texture.flipY === flipY) return;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = edge;
  texture.flipY = flipY;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
}
