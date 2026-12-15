import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import type { TerrainCell } from '../game/types';
import type { MapSection } from './mapSections';
import { VolumetricTrees } from './VolumetricTrees';
import { scatter, type NatureLayout } from './forestLayout';
import type { TreePlacement } from './treePlacement';
import { viewFocus } from './viewFocus';

const ROOT = `${import.meta.env.BASE_URL}assets/nature`;
function Instances({ geometry, material, plants }: {
  geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; plants: TreePlacement[];
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const instanced = ref.current;
    if (!instanced) return;
    const dummy = new THREE.Object3D();
    plants.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.size);
      dummy.updateMatrix();
      instanced.setMatrixAt(i, dummy.matrix);
    });
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
  }, [plants]);
  if (!plants.length) return null;
  return <instancedMesh ref={ref} args={[geometry, material, plants.length]}
    receiveShadow={false} castShadow={false} raycast={() => null} />;
}
/** Understory meshes are licensed 3D OBJ/glTF assets, not tree billboards. */
function ImportedUnderstory({ layout, highQuality }: {
  layout: NatureLayout; highQuality: boolean;
}) {
  const shrubObj = useLoader(OBJLoader, `${ROOT}/shrub/shrub.obj`);
  const grassObj = useLoader(OBJLoader, `${ROOT}/grass/grass.obj`);
  const fernGltf = useLoader(GLTFLoader, `${ROOT}/fern_02/fern_02_1k.gltf`);
  const [shrubTex, grassTex] = useLoader(THREE.TextureLoader, [
    `${ROOT}/shrub/Textures/shrub_foliage.png`,
    `${ROOT}/grass/Textures/grass_blades.png`,
  ]);
  const mats = useMemo(() => {
    [shrubTex, grassTex].forEach(t => {
      t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    });
    return {
      shrub: new THREE.MeshStandardMaterial({ map: shrubTex, alphaTest: .4, side: THREE.DoubleSide, roughness: 1 }),
      grass: new THREE.MeshStandardMaterial({ map: grassTex, alphaTest: .4, side: THREE.DoubleSide, roughness: 1 }),
    };
  }, [shrubTex, grassTex]);
  useEffect(() => () => Object.values(mats).forEach(m => m.dispose()), [mats]);
  const meshes = useMemo(() => {
    const collect = (obj: THREE.Object3D) => {
      const out: THREE.Mesh[] = [];
      obj.traverse(child => { if ((child as THREE.Mesh).isMesh) out.push(child as THREE.Mesh); });
      return out;
    };
    return { shrub: collect(shrubObj), grass: collect(grassObj), fern: collect(fernGltf.scene) };
  }, [shrubObj, grassObj, fernGltf.scene]);
  // Forest-floor plants are mostly hidden under the canopy from the tactical
  // camera, yet were ~680k triangles per section: keep a light scattering.
  const shrubs = useMemo(() => layout.shrub.slice(0, highQuality ? 12 : 5), [layout, highQuality]);
  const grasses = useMemo(() => layout.grass.slice(0, highQuality ? 36 : 16), [layout, highQuality]);
  const ferns = useMemo(() => layout.fern.slice(0, highQuality ? 15 : 6), [layout, highQuality]);
  const draw = (name: 'shrub' | 'grass', plants: TreePlacement[]) => meshes[name].map((mesh, i) => (
    <Instances key={`${name}-${i}`} geometry={mesh.geometry} material={mats[name]} plants={plants} />
  ));
  return <group name="3d-forest-understory">
    {draw('shrub', shrubs)}
    {draw('grass', grasses)}
    {meshes.fern.map((mesh, i) => <Instances key={`fern-${i}`}
      geometry={mesh.geometry} material={mesh.material}
      plants={ferns.filter((_, k) => k % Math.max(1, meshes.fern.length) === i)} />)}
  </group>;
}
class NatureBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.warn('Optional forest understory unavailable', error.message); }
  render() { return this.state.failed ? null : this.props.children; }
}
/** Whether a map section lies close to where the camera looks (checked twice a second). */
function useSectionNearCamera(section: MapSection, range: number, maxHeight: number) {
  const { camera } = useThree();
  const [near, setNear] = React.useState(false);
  const timer = useRef(1), focus = useRef({ x: 0, z: 0 });
  useFrame((_, delta) => {
    timer.current += delta;
    if (timer.current < .5) return;
    timer.current = 0;
    const { x, z } = viewFocus(camera, focus.current);
    const dx = Math.max(section.x - x, 0, x - (section.x + section.width));
    const dz = Math.max(section.y - z, 0, z - (section.y + section.height));
    const next = camera.position.y < maxHeight && Math.hypot(dx, dz) < range;
    if (next !== near) setNear(next);
  });
  return near;
}

export function RealisticVegetation({ terrain, section, highQuality }: {
  terrain: TerrainCell[][]; section: MapSection; highQuality: boolean;
}) {
  const layout = useMemo(() => scatter(terrain, section), [terrain, section]);
  // Undergrowth only in sections near the view centre and when zoomed in.
  const understory = useSectionNearCamera(section, highQuality ? 10 : 7, highQuality ? 14 : 9);
  return <group>
    {/* 3D trees are always present: no 2D cards during asset loading or at distance. */}
    <VolumetricTrees pine={layout.pine} broadleaf={layout.broadleaf} highQuality={highQuality} />
    {understory && <NatureBoundary><Suspense fallback={null}>
      <ImportedUnderstory layout={layout} highQuality={highQuality} />
    </Suspense></NatureBoundary>}
  </group>;
}
