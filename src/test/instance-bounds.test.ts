import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { refitInstances } from '../scene3d/instanceBounds';

/** The frustum of a camera 30 up and 20 back, looking at the ground point (x, z). */
function viewOf(x: number, z: number) {
  const camera = new THREE.PerspectiveCamera(40, 1.5, .1, 300);
  camera.position.set(x, 30, z + 20);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
}

/** A mesh of three rocks, as the ground detail layer makes them: drawn once before its effect has placed them. */
function rocks() {
  const mesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial(), 3);
  // The renderer's first look at it (the frustum test it culls with): the culling sphere is made now, from matrices still at the origin.
  viewOf(0, 0).intersectsObject(mesh);
  return mesh;
}

const place = (mesh: THREE.InstancedMesh, spots: Array<[number, number]>) => {
  const tmp = new THREE.Object3D();
  spots.forEach(([x, z], i) => { tmp.position.set(x, 0, z); tmp.scale.setScalar(.3); tmp.updateMatrix(); mesh.setMatrixAt(i, tmp.matrix); });
};

describe('instanced meshes whose matrices are set after their first draw', () => {
  const spots: Array<[number, number]> = [[48, 20], [52, 24], [55, 18]];

  it('would stay culled wherever they really are, with the sphere three made at the first draw (the premise)', () => {
    const mesh = rocks();
    place(mesh, spots);
    mesh.instanceMatrix.needsUpdate = true;
    expect(viewOf(52, 21).intersectsObject(mesh)).toBe(false);
  });

  it('are drawn again, where their instances are, once refitted', () => {
    const mesh = rocks();
    place(mesh, spots);
    refitInstances(mesh);
    expect(viewOf(52, 21).intersectsObject(mesh)).toBe(true);
  });

  it('and are still culled when the camera looks somewhere else', () => {
    const mesh = rocks();
    place(mesh, spots);
    refitInstances(mesh);
    expect(viewOf(200, 150).intersectsObject(mesh)).toBe(false);
    expect(viewOf(0, 0).intersectsObject(mesh)).toBe(false);
  });

  it('keep the sphere round all of their instances, whatever their size', () => {
    const mesh = rocks();
    place(mesh, spots);
    refitInstances(mesh);
    const sphere = mesh.boundingSphere!;
    for (const [x, z] of spots) expect(sphere.center.distanceTo(new THREE.Vector3(x, 0, z))).toBeLessThanOrEqual(sphere.radius);
  });

  it('flag their matrices and colours for upload', () => {
    const mesh = rocks();
    place(mesh, spots);
    mesh.setColorAt(0, new THREE.Color('#7b756c'));
    const matrices = mesh.instanceMatrix.version, colours = mesh.instanceColor!.version;
    refitInstances(mesh);
    expect(mesh.instanceMatrix.version).toBeGreaterThan(matrices);
    expect(mesh.instanceColor!.version).toBeGreaterThan(colours);
  });

  it('are left alone when there is no mesh, and survive having no instances (nothing to draw either way)', () => {
    expect(() => refitInstances(null)).not.toThrow();
    expect(() => refitInstances(undefined)).not.toThrow();
    const empty = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 0);
    expect(() => refitInstances(empty)).not.toThrow();
  });
});
