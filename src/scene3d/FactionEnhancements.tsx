import React, { Suspense, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { FactionId } from '../game/factions';
import { RIFLE_LENGTH } from './soldierRig';

import { bodyGeometry, bodyMaterial } from './modelGeometry';

type DetailProps = { faction: FactionId };
type Kit = 'tank' | 'tankTop' | 'apc' | 'apcTop' | 'helicopter';

function Trim({ faction, part }: DetailProps & { part: Kit }) {
  return <mesh name={part} geometry={bodyGeometry(faction, part)} material={bodyMaterial}
    dispose={null} castShadow receiveShadow raycast={() => null} />;
}
export const TankDetails = (props: DetailProps) => <Trim {...props} part="tank" />;
export const TankTurretDetails = (props: DetailProps) => <Trim {...props} part="tankTop" />;
export const CarrierDetails = (props: DetailProps) => <Trim {...props} part="apc" />;
export const CarrierTurretDetails = (props: DetailProps) => <Trim {...props} part="apcTop" />;
export const HelicopterDetails = (props: DetailProps) => <Trim {...props} part="helicopter" />;

// The weapons are genuine Quaternius Ultimate Guns Pack GLBs (CC0).
// Unlike procedural gun silhouettes, these have modelled stocks, grips and
// receivers. They are normalized against source dimensions at runtime.
const WEAPON_PATHS = {
  aster: 'scarl',
  vostran: 'ak74',
};
function LoadedWeapon({ faction }: { faction: FactionId }) {
  const gltf = useGLTF(`${import.meta.env.BASE_URL}assets/factions/${WEAPON_PATHS[faction]}.glb`);
  const model = useMemo(() => {
    const clone = gltf.scene.clone(true);
    const b = new THREE.Box3().setFromObject(clone);
    const size = b.getSize(new THREE.Vector3());
    const centre = b.getCenter(new THREE.Vector3());
    // 0.9 m long beside a soldier 0.27 tall (1.8 m); the hands' grip points assume this length.
    const scale = RIFLE_LENGTH / Math.max(size.x, size.y, size.z, .0001);
    clone.position.sub(centre.multiplyScalar(1));
    const root = new THREE.Group();
    root.scale.setScalar(scale);
    root.add(clone);
    return root;
  }, [gltf.scene]);
  return <primitive object={model} dispose={null} />;
}
class RifleBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}
export function FactionWeapon({ faction }: { faction: FactionId }) {
  return <RifleBoundary><Suspense fallback={null}><LoadedWeapon faction={faction}/></Suspense></RifleBoundary>;
}
