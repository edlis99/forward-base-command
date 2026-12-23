import React, { Suspense, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { FactionId } from '../game/factions';
import { magazineFaces } from './magazine';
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
// The receiver and the magazine share immutable vertex data. The magazine
// has a separate transform on each soldier so the support hand can carry it.
const rifles = new WeakMap<THREE.Group,THREE.Mesh>();
function rifleTemplate(scene: THREE.Group, faction: FactionId) {
  const ready = rifles.get(scene);
  if (ready) return ready;
  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(scene);
  const scale = RIFLE_LENGTH / Math.max(...bounds.getSize(new THREE.Vector3()).toArray());
  const transform = new THREE.Matrix4().makeScale(scale,scale,scale)
    .multiply(new THREE.Matrix4().setPosition(bounds.getCenter(new THREE.Vector3()).negate()));
  const pos: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  function add(geo: THREE.BufferGeometry, color: THREE.Color) {
    const p = geo.attributes.position, n = geo.attributes.normal, base = pos.length/3;
    for (let i=0;i<p.count;i++) {
      pos.push(p.getX(i),p.getY(i),p.getZ(i));
      normals.push(n.getX(i),n.getY(i),n.getZ(i));
      colors.push(color.r,color.g,color.b);
    }
    for (let k=0;k<(geo.index?.count ?? p.count);k++) indices.push(base+(geo.index?.getX(k) ?? k));
    geo.dispose();
  }
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const c = o.material.name === 'MainLight' ? new THREE.Color('#655e48') : o.material.color;
    add(o.geometry.clone().applyMatrix4(transform.clone().multiply(o.matrixWorld)), c);
  });
  const graphite = new THREE.Color('#363832');
  const optic = faction === 'aster' ? .014 : .011;
  add(new THREE.BoxGeometry(.012,.005,.006).translate(-.014,.016,0),graphite);
  add(new THREE.CylinderGeometry(.0034,.0034,optic,14).rotateZ(Math.PI/2).translate(-.014,.0198,0),graphite);
  add(new THREE.CylinderGeometry(.0027,.0027,.001,14).rotateZ(Math.PI/2).translate(-.014+optic/2,.0198,0),new THREE.Color('#536665'));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setIndex(indices);
  const { fixed, magazine } = magazineFaces(g);
  g.setIndex(fixed);
  const model = new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true, roughness:.58, metalness:.26}));
  if (magazine.length) {
    const piece = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) piece.setAttribute(name,attr);
    piece.setIndex(magazine);
    const mag = new THREE.Mesh(piece, model.material);
    mag.name = 'detachable-magazine';
    mag.castShadow = mag.receiveShadow = true;
    model.add(mag);
  }
  model.castShadow = model.receiveShadow = true;
  rifles.set(scene,model);
  return model;
}
function LoadedWeapon({ faction }: { faction: FactionId }) {
  const gltf = useGLTF(`${import.meta.env.BASE_URL}assets/factions/${WEAPON_PATHS[faction]}.glb`);
  const model = useMemo(() => rifleTemplate(gltf.scene,faction).clone(), [gltf.scene,faction]);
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
