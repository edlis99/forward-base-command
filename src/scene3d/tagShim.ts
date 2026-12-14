// The preview host tags JSX elements with attributes like "data-tsd-source".
// R3F treats dashed props as nested paths (instance.data.tsd.source) and crashes
// on three.js objects that have no `data` field. Give them a harmless sink.
import * as THREE from 'three';

const sink = (): any => new Proxy({}, { get: (t: any, k) => (k in t ? t[k] : (t[k] = sink())) });
const targets: any[] = [
  THREE.Object3D, THREE.Material, THREE.BufferGeometry, THREE.Texture,
  THREE.Fog, THREE.FogExp2, THREE.Color, THREE.Vector2, THREE.Vector3, THREE.Euler,
];
for (const C of targets) {
  if (!C?.prototype || Object.prototype.hasOwnProperty.call(C.prototype, 'data')) continue;
  Object.defineProperty(C.prototype, 'data', {
    configurable: true,
    get() { const v = sink(); Object.defineProperty(this, 'data', { value: v, writable: true, configurable: true }); return v; },
    set(v) { Object.defineProperty(this, 'data', { value: v, writable: true, configurable: true }); },
  });
}
