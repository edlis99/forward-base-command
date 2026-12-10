import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { TerrainCell } from '../game/types';
import { disposeGrassLayers, followCamera, type GrassLayers, makeGrassLayers } from './grassLayers';

/**
 * The High setting's grass layers (see `makeGrassLayers`), kept in step with the camera each frame. Hand the result to
 * each ground section's `GroundSurface`, which draws its layers on its own triangles. Null when the setting is off.
 */
export function useGrassShells(terrain: TerrainCell[][], regional: boolean, enabled: boolean): GrassLayers | null {
  const { camera } = useThree();
  const shells = useMemo(() => enabled ? makeGrassLayers(terrain, regional) : null, [terrain, regional, enabled]);
  useEffect(() => () => { if (shells) disposeGrassLayers(shells); }, [shells]);
  const focus = useMemo(() => ({ x: 0, z: 0 }), []);
  useFrame(() => { if (shells) followCamera(shells, camera, focus); });
  return shells;
}
