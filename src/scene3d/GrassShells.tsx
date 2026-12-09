import React, { useEffect, useMemo } from 'react';
import type * as THREE from 'three';
import type { MapSection } from './mapSections';
import { type GrassLayers, makeShellMesh } from './grassLayers';

/**
 * The grass layers over one ground section, drawn on the section's own triangles (`geometry` is the ground's, shared):
 * the layers follow the ground exactly, with nothing of it left showing through.
 */
export function SectionShells({ geometry, section, shells }: { geometry: THREE.BufferGeometry; section: MapSection; shells: GrassLayers }) {
  const mesh = useMemo(() => makeShellMesh(geometry, shells.material), [geometry, shells]);
  useEffect(() => {
    shells.meshes.set(mesh, section);
    // The geometry goes with the ground: only the layers' instancing is freed here.
    return () => { shells.meshes.delete(mesh); mesh.dispose(); };
  }, [mesh, section, shells]);
  return <primitive object={mesh} />;
}
