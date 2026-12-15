import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { visibleGround } from './visibleGround';
import { useEffect, useMemo, useRef } from 'react';
import type { TerrainCell } from '../game/types';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { landscapeMaterial } from './roadMaterial';
import { makeGrainTexture } from './materials';
import { GROUND_ORDER } from './groundCover';
import { buildOuterGround, edgeWaters } from './outerGround';
import { buildOuterRoads } from './outerRoads';
import { withFarmland } from './farmland';

/** The whole board, for a material that takes no road data (the section only places a road texture). */
const WHOLE = { id: 'outer', x: 0, y: 0, width: MAP_COLS, height: MAP_ROWS };

/**
 * The countryside beyond the board: the board's ground carried on past its edge, then rolling pasture under a
 * patchwork of fields (outerGround.ts, farmland.ts), drawn with the board's own ground material so the join
 * cannot be seen. On the regional map its roads carry on across it (outerRoads.ts).
 */
export function OuterGround({ terrain, regional = false }: { terrain: TerrainCell[][]; regional?: boolean }) {
  const geometry = useMemo(() => buildOuterGround(terrain), [terrain]);
  const roads = useMemo(() => regional ? buildOuterRoads(terrain, geometry) : null, [regional, terrain, geometry]);
  const grain = useMemo(() => makeGrainTexture(1.6), []);
  // The rivers and lakes the board's edge cuts go on across it, painted.
  const waters = useMemo(() => edgeWaters(terrain), [terrain]);
  // Grass grows here as on the board's own pastures: the same depth of colour, with no layers drawn.
  const material = useMemo(() => withFarmland(landscapeMaterial(grain, undefined, WHOLE, { flat: 1 }), { w: MAP_COLS, h: MAP_ROWS }, waters), [grain, waters]);
  // The roads lie over it in the same ground, so the grass beside them and between a track's ruts is the same.
  const roadMaterial = useMemo(() => roads ? landscapeMaterial(grain, 'ribbon', WHOLE, { flat: 1 }) : null, [grain, roads]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => roads?.dispose(), [roads]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => roadMaterial?.dispose(), [roadMaterial]);
  useEffect(() => () => grain.dispose(), [grain]);
  const root = useRef<Group>(null);
  useFrame(() => { if (root.current) root.current.visible = visibleGround.outside; });
  return (
    <group ref={root}>
      <mesh geometry={geometry} receiveShadow raycast={() => null} renderOrder={GROUND_ORDER}>
        <primitive object={material} attach="material" />
      </mesh>
      {roads && roadMaterial && (
        <mesh geometry={roads} receiveShadow raycast={() => null} renderOrder={GROUND_ORDER + 1}>
          <primitive object={roadMaterial} attach="material" />
        </mesh>
      )}
    </group>
  );
}
