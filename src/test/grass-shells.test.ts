import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { generateTerrain } from '../game/terrain';
import { GRASS_LAYERS_ORDER } from '../scene3d/groundCover';
import { buildGroundGeometry } from '../scene3d/groundGeometry';
import { followCamera, type GrassLayers, grassMaterial, makeShellMesh, SHELL_LAYERS } from '../scene3d/grassLayers';
import { distanceToSection, FULL_BELOW, SHOW_BELOW, shellFade, shellRadius } from '../scene3d/grassReach';
import { MAP_SECTIONS, type MapSection } from '../scene3d/mapSections';
import { viewFocus } from '../scene3d/viewFocus';

/** A camera set as the game's camera rig sets it: `d` cells from the point it looks at, turned `yaw` about it. */
function rig(x: number, z: number, d: number, yaw: number, ground = 0) {
  const camera = new THREE.PerspectiveCamera(50, 1.5, .1, 4500);
  camera.position.set(x + Math.sin(yaw) * d * .55, ground + d * .85, z + Math.cos(yaw) * d * .55);
  camera.lookAt(x, ground, z);
  return camera;
}

describe('grass layers: how far and how strongly they reach', () => {
  it('stands at full height with the camera low, and is gone from high up', () => {
    expect(shellFade(0)).toBe(1);
    expect(shellFade(FULL_BELOW)).toBe(1);
    expect(shellFade(SHOW_BELOW)).toBe(0);
    expect(shellFade(200)).toBe(0);
    expect(shellFade((FULL_BELOW + SHOW_BELOW) / 2)).toBeCloseTo(.5, 6);
    for (let h = 0; h < 50; h += .5) expect(shellFade(h + .5)).toBeLessThanOrEqual(shellFade(h) + 1e-12);
  });

  it('reaches 16 cells close in and 48 further out, easing between rather than jumping', () => {
    expect(shellRadius(0)).toBe(16);
    expect(shellRadius(12)).toBe(16);
    expect(shellRadius(16)).toBe(48);
    expect(shellRadius(200)).toBe(48);
    let worst = 0;
    for (let h = 0; h < 40; h += .1) {
      const step = shellRadius(h + .1) - shellRadius(h);
      expect(step).toBeGreaterThanOrEqual(-1e-12);
      worst = Math.max(worst, step);
    }
    expect(worst).toBeLessThan(1.3); // the old switch at 14 cells up jumped 32 cells at once
  });

  it('measures the distance from a point to a map section, 0 anywhere inside', () => {
    const section: MapSection = { id: 'test', x: 32, y: 64, width: 32, height: 32 };
    expect(distanceToSection(section, 40, 70)).toBe(0);
    expect(distanceToSection(section, 32, 64)).toBe(0);
    expect(distanceToSection(section, 64, 96)).toBe(0);
    expect(distanceToSection(section, 20, 70)).toBe(12);
    expect(distanceToSection(section, 40, 50)).toBe(14);
    expect(distanceToSection(section, 29, 61)).toBeCloseTo(Math.hypot(3, 3), 9);
    expect(distanceToSection(section, 70, 100)).toBeCloseTo(Math.hypot(6, 4), 9);
  });
});

describe('where the camera looks', () => {
  it('finds the ground point under the view axis, however the view is turned', () => {
    const out = { x: 0, z: 0 };
    for (const d of [3, 12, 32, 200]) for (const yaw of [0, Math.PI / 2, Math.PI, -2, 5.1]) {
      const focus = viewFocus(rig(120, 80, d, yaw), out);
      expect(focus.x).toBeCloseTo(120, 5);
      expect(focus.z).toBeCloseTo(80, 5);
    }
  });

  it('stays within a cell or two over rolling ground, where the old formula was off by the whole zoom distance', () => {
    const out = { x: 0, z: 0 };
    const turned = rig(120, 80, 32, Math.PI, 2);
    const focus = viewFocus(turned, out);
    expect(Math.hypot(focus.x - 120, focus.z - 80)).toBeLessThan(2);
    // What the layers used before: right only for the unturned view.
    const old = Math.hypot(turned.position.x - 120, turned.position.z - turned.position.y * .65 - 80);
    expect(old).toBeGreaterThan(30);
    const unturned = rig(120, 80, 32, 0, 2);
    expect(Math.hypot(unturned.position.x - 120, unturned.position.z - unturned.position.y * .65 - 80)).toBeLessThan(2);
  });

  it('keeps its own spot, finite, when looking level or up', () => {
    const level = new THREE.PerspectiveCamera(50, 1.5, .1, 4500);
    level.position.set(5, 3, 7); level.lookAt(5, 3, 0);
    expect(viewFocus(level, { x: 0, z: 0 })).toEqual({ x: 5, z: 7 });
    const up = new THREE.PerspectiveCamera(50, 1.5, .1, 4500);
    up.position.set(5, 3, 7); up.lookAt(5, 30, 0);
    const focus = viewFocus(up, { x: 0, z: 0 });
    expect(Number.isFinite(focus.x) && Number.isFinite(focus.z)).toBe(true);
  });
});

describe('grass layers follow the camera', () => {
  /** The shared state `followCamera` works on, without the textures: uniforms and a mesh per section. */
  function layersOver(sections: MapSection[]) {
    const uniforms = { uFade: { value: 0 }, uRadius: { value: 0 }, uCentre: { value: new THREE.Vector2() } };
    const meshes = new Map(sections.map(section => [makeShellMesh(new THREE.BufferGeometry(), grassMaterial({})), section] as const));
    return { shells: { material: grassMaterial({}), uniforms, blades: null, meshes } as unknown as GrassLayers, uniforms, shown: () => [...meshes].filter(([mesh]) => mesh.visible).map(([, section]) => section.id) };
  }
  const near: MapSection = { id: 'near', x: 96, y: 64, width: 32, height: 32 };   // holds the focus (120, 80)
  const mid: MapSection = { id: 'mid', x: 160, y: 64, width: 32, height: 32 };    // 40 cells east of it
  const far: MapSection = { id: 'far', x: 320, y: 64, width: 32, height: 32 };    // 200 cells east of it

  it('draws the layers only in sections within reach of the point looked at, at full height from the usual zoom', () => {
    const { shells, uniforms, shown } = layersOver([near, mid, far]);
    followCamera(shells, rig(120, 80, 32, 0));
    expect(shown()).toEqual(['near', 'mid']);
    expect(uniforms.uRadius.value).toBe(48);
    expect(uniforms.uFade.value).toBeGreaterThan(.95);
    expect(uniforms.uCentre.value.x).toBeCloseTo(120, 5);
    expect(uniforms.uCentre.value.y).toBeCloseTo(80, 5);
  });

  it('reaches less far close in, and nowhere from high up', () => {
    const { shells, uniforms, shown } = layersOver([near, mid, far]);
    followCamera(shells, rig(120, 80, 10, 0));
    expect(uniforms.uRadius.value).toBe(16);
    expect(shown()).toEqual(['near']);
    followCamera(shells, rig(120, 80, 50, 0));
    expect(uniforms.uFade.value).toBe(0);
    expect(shown()).toEqual([]);
  });

  it('draws the same sections with the view turned right round', () => {
    const { shells, uniforms, shown } = layersOver([near, mid, far]);
    for (const yaw of [Math.PI / 2, Math.PI, -2]) {
      followCamera(shells, rig(120, 80, 32, yaw));
      expect(shown()).toEqual(['near', 'mid']);
      expect(uniforms.uCentre.value.x).toBeCloseTo(120, 5);
      expect(uniforms.uCentre.value.y).toBeCloseTo(80, 5);
    }
  });
});

describe('grass layers drawn on the ground itself', () => {
  const terrain = generateTerrain('leipalingis_region', 1917);

  it("draws a section's own ground mesh again, a layer to an instance, hidden until the camera shows it", () => {
    const ground = buildGroundGeometry(terrain, MAP_SECTIONS[5], true);
    const layers = makeShellMesh(ground, grassMaterial({}));
    // The very geometry of the ground, so the layers can neither sink into it nor leave it showing through.
    expect(layers.geometry).toBe(ground);
    expect(SHELL_LAYERS).toBe(8);
    expect(layers.count).toBe(SHELL_LAYERS);
    expect(layers.visible).toBe(false);
    expect(layers.castShadow).toBe(false);
    expect(layers.receiveShadow).toBe(true);
    expect(layers.renderOrder).toBe(GRASS_LAYERS_ORDER);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < layers.count; i++) { layers.getMatrixAt(i, matrix); expect(matrix.equals(new THREE.Matrix4())).toBe(true); }
  });

  it('takes each layer from its instance number, so the ground needs no attribute of its own for it', () => {
    const material = grassMaterial({});
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: 'void main() {\n#include <begin_vertex>\n}', fragmentShader: 'void main() {\n#include <color_fragment>\n}' };
    material.onBeforeCompile(shader as unknown as Parameters<typeof material.onBeforeCompile>[0], {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('gl_InstanceID');
    expect(shader.vertexShader).not.toMatch(/attribute\s+float\s+aShell/);
    // Writes no depth (units and rings are never hidden in the grass), and wins ties against the ground it lies on.
    expect(material.depthWrite).toBe(false);
    expect(material.polygonOffset).toBe(true);
    expect(material.polygonOffsetFactor).toBeLessThan(0);
  });
});
