import { useFrame } from '@react-three/fiber';
import { updateViewLod } from './viewLod';

/** Keeps the far-level switch (viewLod.ts) in step with the camera. */
export function ViewLodDriver() {
  useFrame(({ camera, size }) => updateViewLod(camera.position.y - (camera.userData.focusY ?? 0), size.height,
    'fov' in camera ? camera.fov : undefined, camera.userData.focusDistance));
  return null;
}
