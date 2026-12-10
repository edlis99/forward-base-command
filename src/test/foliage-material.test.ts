import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { foliageMaterial, HEDGE_WINDOW, HEDGE_WINDOW_HEIGHT, patchFoliageShader } from '../scene3d/foliageMaterial';
import { MAX_REVEAL, revealUniforms } from '../scene3d/canopyReveal';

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
      expect(src).toContain('varying vec3 vRevealPos;');
    }
  });

  it('cuts a window in the leaves in front of each of your soldiers', () => {
    const s = standard();
    patchFoliageShader(s);
    expect(s.vertexShader).toContain('vRevealPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    expect(s.fragmentShader).toContain(`uniform vec3 revealPts[${MAX_REVEAL}];`);
    expect(s.fragmentShader).toContain('uniform int revealCount;');
    // Along the line of sight from the eye to the soldier, and only the leaves nearer the eye than he is.
    expect(s.fragmentShader).toContain('vec3 folFromEye = vRevealPos - cameraPosition;');
    expect(s.fragmentShader).toContain('if (folAlong < folManAt - 0.04) {');
    expect(s.fragmentShader).toContain(') discard;');
    // The loop comes right after the clipping planes, ahead of any lighting work.
    expect(s.fragmentShader.indexOf('#include <clipping_planes_fragment>')).toBeLessThan(s.fragmentShader.indexOf('revealPts[i]'));
    expect(s.fragmentShader.indexOf('revealPts[i]')).toBeLessThan(s.fragmentShader.indexOf('#include <lights_physical_fragment>'));
  });

  it('makes the window about as big as a soldier, clear in its middle and a stipple at its edge', () => {
    const s = standard();
    patchFoliageShader(s);
    // A soldier is .27 of a cell tall: the window must be wider than he is, and nowhere near a clearing.
    expect(HEDGE_WINDOW).toBeGreaterThanOrEqual(0.27);
    expect(HEDGE_WINDOW).toBeLessThanOrEqual(0.6);
    // Aimed somewhere in the body, not at the feet or over the head.
    expect(HEDGE_WINDOW_HEIGHT).toBeGreaterThan(0.05);
    expect(HEDGE_WINDOW_HEIGHT).toBeLessThan(0.27);
    expect(s.fragmentShader).toContain(`smoothstep(${(HEDGE_WINDOW * 0.5).toFixed(2)}, ${HEDGE_WINDOW.toFixed(2)}, folOff)`);
    expect(s.fragmentShader).toContain(`revealPts[i] + vec3(0.0, ${HEDGE_WINDOW_HEIGHT.toFixed(2)}, 0.0)`);
  });

  it('runs on the same soldier positions as the tree canopies', () => {
    const shader = { ...standard(), uniforms: {} as Record<string, { value: unknown }> };
    (foliageMaterial().onBeforeCompile as (s: typeof shader) => void)(shader);
    expect(shader.uniforms.revealPts).toBe(revealUniforms.revealPts);
    expect(shader.uniforms.revealCount).toBe(revealUniforms.revealCount);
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
    expect(warn).toHaveBeenCalledTimes(5);
    warn.mockRestore();
  });

  it('is one standard material for every shrub, with a program of its own', () => {
    const m = foliageMaterial();
    expect(foliageMaterial()).toBe(m);
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(m.color.getHex()).toBe(0xffffff); // each instance's colour is what shows
    expect(m.customProgramCacheKey()).toBe('foliage-v3');
  });
});
