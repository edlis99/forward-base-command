import * as THREE from 'three';
import { MAP_COLS, MAP_ROWS } from '../game/constants';

/** Conservative bounds of the whole camera viewport. Include slopes, tall trees and their shadows. */
export class GroundView {
  left = -Infinity;
  right = Infinity;
  top = -Infinity;
  bottom = Infinity;
  readonly frustum = new THREE.Frustum();
  private clip = new THREE.Matrix4();
  private ray = new THREE.Vector3();

  fit(camera: THREE.Camera) {
    const eye = camera.position;
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.left = this.top = Infinity;
    this.right = this.bottom = -Infinity;
    for (let i = 0; i < 4; i++) {
      const d = this.ray.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, .5).unproject(camera).sub(eye);
      if (d.y >= 0) {
        this.left = this.top = -Infinity;
        this.right = this.bottom = Infinity;
        return;
      }
      for (let k = 0; k < 2; k++) {
        const t = Math.max(0, ((k ? 7 : -4) - eye.y) / d.y);
        const x = eye.x + t * d.x, z = eye.z + t * d.z;
        this.left = Math.min(this.left, x);
        this.right = Math.max(this.right, x);
        this.top = Math.min(this.top, z);
        this.bottom = Math.max(this.bottom, z);
      }
    }
  }

  contains(x: number, z: number, pad = 3) {
    return x >= this.left - pad && x <= this.right + pad && z >= this.top - pad && z <= this.bottom + pad;
  }

  get outside() {
    return this.left < 1 || this.top < 1 || this.right > MAP_COLS - 1 || this.bottom > MAP_ROWS - 1;
  }
}
export const visibleGround = new GroundView();

/** Repack static instances only after crossing a padded window. The optional atlas follows its matrix. */
export function windowInstances(mesh: THREE.InstancedMesh, atlas?: THREE.InstancedBufferAttribute) {
  const capacity = mesh.count;
  const data = mesh.instanceMatrix.array.slice();
  const rects = atlas?.array.slice();
  const window = new GroundView();
  let initialized = false;
  return (view: GroundView) => {
    if (initialized && view.left >= window.left + 3 && view.right <= window.right - 3 &&
        view.top >= window.top + 3 && view.bottom <= window.bottom - 3 &&
        view.right - view.left + 48 >= window.right - window.left && view.bottom - view.top + 48 >= window.bottom - window.top) return;
    window.left = view.left - 10; window.right = view.right + 10;
    window.top = view.top - 10; window.bottom = view.bottom + 10;
    initialized = true;
    let n = 0;
    for (let i = 0; i < capacity; i++) {
      const j = i * 16;
      if (!window.contains(data[j + 12], data[j + 14], 0)) continue;
      mesh.instanceMatrix.array.set(data.subarray(j, j + 16), n * 16);
      if (atlas && rects) {
        const s = atlas.itemSize;
        atlas.array.set(rects.subarray(i * s, (i + 1) * s), n * s);
      }
      n++;
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    const upload = (attribute: THREE.InstancedBufferAttribute) => {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, n * attribute.itemSize);
      attribute.needsUpdate = true;
    };
    upload(mesh.instanceMatrix);
    if (atlas) upload(atlas);
  };
}
