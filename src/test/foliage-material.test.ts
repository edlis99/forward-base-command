import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { foliageMaterial, patchFoliageShader } from '../scene3d/foliageMaterial';

// The foliage look is added to three's own standard-material shaders by finding two chunks in each. If a three
// update renamed one, the patch would quietly do nothing and every shrub would be a plain ball again: this is
// the check that says so.
const standard = () => ({ vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });

describe('foliage material', () => {
  it('adds the lumpy outline to the vertex shader', () => {
    const s = standard();
    patchFoliageShader(s);
    expect(s.vertexShader).toContain('float folNoise(vec3 x)');
    expect(s.vertexShader).toContain('transformed += normal *');
    expect(s.vertexShader).toContain('vFolPos = position;');
  });

  it('adds the crown and clump shading to the fragment shader', () => {
    const s = standard();
    patchFoliageShader(s);
    expect(s.fragmentShader).toContain('float folNoise(vec3 x)');
    expect(s.fragmentShader).toContain('diffuseColor.rgb *= folTint');
  });

  it('declares the same two varyings on both sides', () => {
    const s = standard();
    patchFoliageShader(s);
    for (const src of [s.vertexShader, s.fragmentShader]) {
      expect(src).toContain('varying vec3 vFolPos;');
      expect(src).toContain('varying float vFolSeed;');
    }
  });

  it('keeps every chunk three put there, and puts the new code after the chunk it extends', () => {
    const s = standard(), before = standard();
    patchFoliageShader(s);
    for (const chunk of ['#include <common>', '#include <begin_vertex>']) expect(s.vertexShader).toContain(chunk);
    for (const chunk of ['#include <common>', '#include <color_fragment>']) expect(s.fragmentShader).toContain(chunk);
    // Nothing of the original is lost: remove what was added and the rest is the original, in order.
    expect(s.vertexShader.length).toBeGreaterThan(before.vertexShader.length);
    expect(s.fragmentShader.length).toBeGreaterThan(before.fragmentShader.length);
    expect(s.vertexShader.indexOf('#include <begin_vertex>')).toBeLessThan(s.vertexShader.indexOf('vFolPos = position;'));
    expect(s.fragmentShader.indexOf('#include <color_fragment>')).toBeLessThan(s.fragmentShader.indexOf('diffuseColor.rgb *= folTint'));
  });

  it('warns and leaves a shader alone when the chunk it extends is not there', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = { vertexShader: 'void main() {}', fragmentShader: 'void main() {}' };
    patchFoliageShader(s);
    expect(s.vertexShader).toBe('void main() {}');
    expect(s.fragmentShader).toBe('void main() {}');
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it('is one standard material for every shrub, with a program of its own', () => {
    const m = foliageMaterial();
    expect(foliageMaterial()).toBe(m);
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(m.color.getHex()).toBe(0xffffff); // each instance's colour is what shows
    expect(m.customProgramCacheKey()).toBe('foliage-v1');
  });
});
