import { useEffect, useMemo } from 'react';
import type { TerrainCell } from '../game/types';
import { MAP_COLS, MAP_ROWS } from '../game/constants';
import { landscapeMaterial } from './roadMaterial';
import { makeGrainTexture } from './materials';
import { GROUND_ORDER } from './groundCover';
import { buildOuterGround } from './outerGround';
import { withFarmland } from './farmland';

/** The whole board, for a material that takes no road data (the section only places a road texture). */
const WHOLE = { id: 'outer', x: 0, y: 0, width: MAP_COLS, height: MAP_ROWS };

/**
 * The countryside beyond the board: the board's ground carried on past its edge, then rolling pasture under a
 * patchwork of fields (outerGround.ts, farmland.ts), drawn with the board's own ground material so the join
 * cannot be seen.
 */
export function OuterGround({ terrain }: { terrain: TerrainCell[][] }) {
  const geometry = useMemo(() => buildOuterGround(terrain), [terrain]);
  const grain = useMemo(() => makeGrainTexture(1.6), []);
  // Grass grows here as on the board's own pastures: the same depth of colour, with no layers drawn.
  const material = useMemo(() => withFarmland(landscapeMaterial(grain, undefined, WHOLE, { flat: 1 }), { w: MAP_COLS, h: MAP_ROWS }), [grain]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => grain.dispose(), [grain]);
  return (
    <mesh geometry={geometry} receiveShadow raycast={() => null} renderOrder={GROUND_ORDER}>
      <primitive object={material} attach="material" />
    </mesh>
  );
}
