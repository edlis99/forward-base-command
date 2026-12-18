import * as THREE from 'three';

/**
 * Small, mipmapped clumps of overlapping leaves for branch tips. The left
 * half of this shared atlas holds the opaque wood/crown interior. The right
 * half holds lobes of leaves with a broken outer edge. All silhouettes are
 * rooted in the branch geometry, including when viewing from above.
 */
export function leafClusters(interior: THREE.DataTexture) {
  const size = 128;
  const pixels = new Uint8Array(size * size * 8);
  const grain = interior.image.data as Uint8Array;
  let seed = 842;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const ellipse = (cx: number, cy: number, r: number, w: number, a: number, l: number) => {
    const cos = Math.cos(a), sin = Math.sin(a);
    for (let y = Math.max(2, Math.floor(cy - r)); y <= Math.min(size - 3, cy + r); y++) {
      for (let x = Math.max(2, Math.floor(cx - r)); x <= Math.min(size - 3, cx + r); x++) {
        const u = ((x - cx) * cos + (y - cy) * sin) / r;
        const v = ((y - cy) * cos - (x - cx) * sin) / w;
        if (u * u + v * v > 1) continue;
        const i = (y * size * 2 + size + x) * 4;
        const value = Math.min(255, l * (.79 + random() * .28 + v * .15));
        pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
        pixels[i + 3] = 255;
      }
    }
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size * 2 + x) * 4;
    const value = grain[((x % 64) + (y % 64) * 64) * 4];
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = 255;
    // Keep a little colour beyond the cutout so mip levels keep the same hue.
    pixels[i + 4 * size] = pixels[i + 4 * size + 1] = pixels[i + 4 * size + 2] = 134;
  }
  for (let i = 0; i < 39; i++) {
    const a = i * 2.4, r = Math.sqrt(random()) * 51;
    const x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r;
    const shade = 113 + random() * 105;
    ellipse(x, y, 10.1, 7.3, a, shade * .74);
    for (let j = 0; j < 39; j++) {
      const t = 6.283 * random(), d = Math.sqrt(random()) * 15;
      ellipse(x + Math.cos(t) * d, y + Math.sin(t) * d, 1.8 + 3.2 * random(), 1.2 + random(), t, shade * (.74 + random() * .67));
    }
  }
  const map = new THREE.DataTexture(pixels, 2 * size, size);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  interior.dispose();
  return map;
}
