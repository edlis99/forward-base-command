import * as THREE from 'three';

const forward = new THREE.Vector3();

/**
 * The ground point (cells) the camera looks at, found along its view axis down to the ground's level, so it holds
 * for a view turned with Q / E as well. Layers that follow the view took `camera.z - height * .65`, which is
 * right only for the unturned view: turned a quarter, their patch lay three quarters of the zoom distance to the
 * side of the screen's centre, turned right round, more than the whole distance behind it.
 * A camera looking level or up has no ground in front of it and keeps its own spot.
 */
export function viewFocus(camera: THREE.Camera, out: { x: number; z: number }) {
  camera.getWorldDirection(forward);
  const run = forward.y < -.05 ? (camera.position.y - (camera.userData.focusY ?? 0)) / -forward.y : 0;
  out.x = camera.position.x + forward.x * run;
  out.z = camera.position.z + forward.z * run;
  return out;
}
