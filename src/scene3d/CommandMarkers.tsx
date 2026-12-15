import { useEffect, useMemo, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GameState, CommandMarkerType } from '../game/types';
import { CELL_SIZE } from '../game/constants';
import { surfaceY } from './terrainHeight';

const colors: Record<CommandMarkerType, string> = {
  move: '#7ec0ff', attack: '#ff6a4a', capture: '#f0d04a',
  board: '#7adc7a', hold: '#e8e8e8', attack_move: '#ffb070',
};
const squads = ['#7ec0ff', '#8ef0c0', '#ffd98e', '#e59bff', '#9fe8ff'];

/** Reuse the same buffers as orders fade and the player drags a formation around. */
export function createMarkerLayer() {
  const group = new THREE.Group();
  const circle = new THREE.RingGeometry(.92, 1, 48);
  const dot = new THREE.CircleGeometry(.09, 16);
  const slot = new THREE.RingGeometry(.16, .23, 20);
  const box = new THREE.PlaneGeometry(1, 1);
  const arrow = new THREE.ConeGeometry(.33, .85, 10);
  const materials: THREE.MeshBasicMaterial[] = [];
  function mesh(geometry: THREE.BufferGeometry, color: string, opacity: number) {
    const material = new THREE.MeshBasicMaterial({color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false});
    materials.push(material);
    const obj = new THREE.Mesh(geometry, material);
    obj.rotation.x = -Math.PI / 2;
    obj.raycast = () => {};
    group.add(obj);
    return obj;
  }
  type Marker = ReturnType<typeof mesh>;
  const pings: { ring: Marker; center: Marker }[] = [], slots: Marker[] = [];
  const head = mesh(arrow, '#cfe8ff', .85);
  const shaft = mesh(box, '#cfe8ff', .85);
  head.visible = shaft.visible = false;
  let previous: GameState['commandPreview'] = null;
  function update(state: GameState) {
    let count = 0;
    for (const m of state.commandMarkers) {
      if (m.team !== 'player') continue;
      const color = colors[m.type];
      const { ring, center } = pings[count++] ??= {ring: mesh(circle, color, 1), center: mesh(dot, color, 1)};
      const fraction = m.timer / m.max, x = m.pos.x / CELL_SIZE, z = m.pos.y / CELL_SIZE;
      ring.visible = center.visible = true;
      ring.position.set(x, surfaceY(x, z) + .065, z);
      center.position.copy(ring.position);
      ring.material.color.set(color);
      center.material.color.copy(ring.material.color);
      ring.material.opacity = center.material.opacity = fraction * .95;
      ring.scale.setScalar(.45 + 1.05 * (1 - fraction));
    }
    for (let i = count; i < pings.length; i++) pings[i].ring.visible = pings[i].center.visible = false;

    const preview = state.commandPreview;
    if (previous === preview) return;
    previous = preview;
    head.visible = shaft.visible = !!preview;
    for (let i = preview?.slots.length ?? 0; i < slots.length; i++) slots[i].visible = false;
    if (!preview) return;
    preview.slots.forEach((s, i) => {
      const obj = slots[i] ??= mesh(slot, squads[0], .7);
      const x = s.pos.x / CELL_SIZE, z = s.pos.y / CELL_SIZE;
      const infantry = s.type === 'infantry', width = s.type === 'tank' ? .65 : .55;
      obj.visible = true;
      obj.geometry = infantry ? slot : box;
      obj.material.color.set(squads[s.squad % squads.length]);
      obj.material.opacity = infantry ? .7 : .42;
      if (infantry) obj.scale.setScalar(1);
      else obj.scale.set(width, s.type === 'helicopter' ? 1.2 : width * 1.7, 1);
      obj.rotation.z = Math.PI / 2 - preview.facing;
      obj.position.set(x, surfaceY(x, z) + .06, z);
    });
    const cx = preview.dest.x / CELL_SIZE, cz = preview.dest.y / CELL_SIZE;
    const dx = Math.cos(preview.facing) * 4.2, dz = Math.sin(preview.facing) * 4.2;
    head.position.set(cx + dx, surfaceY(cx + dx, cz + dz) + .24, cz + dz);
    head.rotation.set(0, -preview.facing, -Math.PI / 2, 'YXZ');
    shaft.position.set(cx + dx / 2, (surfaceY(cx, cz) + .24 + head.position.y) / 2, cz + dz / 2);
    shaft.scale.set(.05, 4.2, 1);
    shaft.rotation.z = -preview.facing - Math.PI / 2;
  }
  return { group, update, dispose() {
    for (const resource of [circle, dot, slot, box, arrow, ...materials]) resource.dispose();
  } };
}

export function CommandMarkersLayer({ gameStateRef }: {gameStateRef: MutableRefObject<GameState>}) {
  const layer = useMemo(createMarkerLayer, []);
  useEffect(() => () => layer.dispose(), [layer]);
  useFrame(() => layer.update(gameStateRef.current));
  return <primitive object={layer.group} />;
}
