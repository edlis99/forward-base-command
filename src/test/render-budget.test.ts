import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bodyGeometry } from '../scene3d/modelGeometry';
import { nextCloseMode } from '../scene3d/viewLod';
import { GroundView, windowInstances } from '../scene3d/visibleGround';
import { FACTION_IDS } from '../game/factions';

describe('model detail', () => {
  it('only changes the active rig outside the hysteresis band', () => {
    expect(nextCloseMode(false, 50)).toBe(false);
    expect(nextCloseMode(true, 50)).toBe(true);
    expect(nextCloseMode(true, 30)).toBe(false);
    expect(nextCloseMode(false, 90)).toBe(true);
  });

  it.each(FACTION_IDS)('shares one bounded batch per rigid part for %s', faction => {
    for (const part of ['infantry', 'tankSmall', 'apcSmall', 'tank', 'tankTop', 'apc', 'apcTop', 'hub', 'helicopter'] as const) {
      const geometry = bodyGeometry(faction, part);
      expect(bodyGeometry(faction, part)).toBe(geometry);
      expect(geometry.groups).toHaveLength(0);
      expect(geometry.attributes.position.count).toBe(geometry.attributes.color.count);
      expect(geometry.boundingSphere.radius).toBeLessThan(.65);
      expect(geometry.index.count % 3).toBe(0);
      if (part === 'infantry' || part.endsWith('Small')) expect(geometry.index.count / 3).toBeLessThan(160);
      geometry.computeBoundingBox();
      if (part === 'tank') {
        expect(geometry.boundingBox.max.x).toBeLessThan(.21);
        expect(geometry.boundingBox.max.z).toBeLessThan(.21);
        expect(geometry.boundingBox.max.y).toBeLessThan(.19);
      }
    }
  });
});

describe('camera window', () => {
  it('includes the focus in every direction and keeps the distant scenery only on edge views', () => {
    const view = new GroundView();
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, .1, 4500);
    for (const x of [1, 220, 439]) for (const a of [0, Math.PI / 2, Math.PI, -2]) {
      camera.position.set(x + Math.sin(a) * 18, 27, 160 + Math.cos(a) * 18);
      camera.lookAt(x, 0, 160);
      camera.updateMatrixWorld();
      view.fit(camera);
      expect(view.contains(x, 160)).toBe(true);
      expect(view.outside).toBe(x !== 220);
    }
  });

  it('compacts the atlas in lockstep with the matrices and restores off-screen instances after panning back', () => {
    const view = new GroundView();
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 3);
    const atlas = new THREE.InstancedBufferAttribute(new Float32Array([1, 2, 3, 4, 5, 6]), 2);
    [50, 150, 300].forEach((x, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 55)));
    const refresh = windowInstances(mesh, atlas);
    const pan = (x: number) => {
      Object.assign(view, { left: x - 10, right: x + 10, top: 20, bottom: 60 });
      refresh(view);
    };
    pan(150);
    expect(mesh.count).toBe(1);
    expect(mesh.instanceMatrix.array[12]).toBe(150);
    expect(atlas.getX(0)).toBe(3);
    const version = mesh.instanceMatrix.version;
    pan(151);
    expect(mesh.instanceMatrix.version).toBe(version);
    pan(200);
    expect(mesh.visible).toBe(false);
    pan(300);
    expect(mesh.visible).toBe(true);
    expect(atlas.getY(0)).toBe(6);
    pan(50);
    expect(mesh.instanceMatrix.array[12]).toBe(50);
    expect(atlas.getY(0)).toBe(2);
  });
});
