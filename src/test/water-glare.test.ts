import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLARE_CEILING, GLARE_KNEE, glareLimit, glareShader } from '../scene3d/waterGlare';

describe('the sun on the water', () => {
  it('leaves the dull water alone: light below the knee comes out as it went in', () => {
    for (const light of [0, 0.02, 0.1, 0.2, GLARE_KNEE]) expect(glareLimit(light)).toBe(light);
  });

  it('never lets the light past the ceiling, however strong the sun, and never below the knee once over it', () => {
    for (const light of [0.31, 0.5, 1, 3, 10, 100, 1e6]) {
      expect(glareLimit(light)).toBeLessThanOrEqual(GLARE_CEILING);
      expect(glareLimit(light)).toBeGreaterThan(GLARE_KNEE);
    }
    // Well short of white: the ceiling is a pale silver once tone mapped, not the top of the scale.
    expect(GLARE_CEILING).toBeLessThan(0.8);
    expect(GLARE_CEILING).toBeGreaterThan(GLARE_KNEE);
  });

  it('is smooth and keeps its order: brighter light is still brighter, and there is no kink at the knee', () => {
    let last = -1;
    for (let light = 0; light <= 20; light += 0.05) {
      const out = glareLimit(light);
      expect(out).toBeGreaterThanOrEqual(last);
      last = out;
    }
    const eps = 1e-5;
    expect((glareLimit(GLARE_KNEE + eps) - glareLimit(GLARE_KNEE)) / eps).toBeCloseTo(1, 3);
  });

  it('puts the same numbers in the shader, scaling red, green and blue together so the hue stays', () => {
    const code = glareShader();
    expect(code).toContain('max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b))');
    expect(code).toContain(`if (lakeTop > ${GLARE_KNEE.toFixed(3)})`);
    expect(code).toContain(`${(GLARE_CEILING - GLARE_KNEE).toFixed(3)} * (1.0 - exp(-(lakeTop - ${GLARE_KNEE.toFixed(3)}) / ${(GLARE_CEILING - GLARE_KNEE).toFixed(3)}))`);
    expect(code).toContain('outgoingLight *=');
  });

  it('goes into the lake material just before the colour is written, and three still has that chunk', () => {
    const source = readFileSync(join(process.cwd(), 'src/scene3d/LakeWaterMaterial.ts'), 'utf8');
    expect(source).toMatch(/replace\(\s*'#include <opaque_fragment>'/);
    expect(source).toContain('glareShader()');
    // If a three update renamed the chunk the limiter would quietly do nothing: this is the check that says so.
    const physical = THREE.ShaderLib.physical.fragmentShader;
    expect(physical).toContain('#include <opaque_fragment>');
    expect(physical.indexOf('vec3 outgoingLight')).toBeGreaterThan(-1);
    expect(physical.indexOf('vec3 outgoingLight')).toBeLessThan(physical.indexOf('#include <opaque_fragment>'));
  });
});
