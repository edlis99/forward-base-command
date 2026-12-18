import React, { useEffect, useMemo } from 'react';
import type * as THREE from 'three';
import type { MapSection } from './mapSections';
import { type GrassLayers, grassMaterial, makeShellMesh } from './grassLayers';

/**
 * The grass layers over one ground section, drawn on the section's own triangles (`geometry` is the ground's, shared):
 * the layers follow the ground exactly, with nothing of it left showing through.
 */
export function SectionShells({ geometry, section, shells, roads }: { roads?: THREE.Texture; geometry: THREE.BufferGeometry; section: MapSection; shells: GrassLayers }) {
  // Only the two map textures differ between sections. They share the
  // compiled program, animated uniforms and underlying ground triangles.
  const material = useMemo(() => roads ? grassMaterial(shells.uniforms, { roads, section }) : shells.material,
    [roads, section, shells]);
  const mesh = useMemo(() => makeShellMesh(geometry, material), [geometry, material]);
  useEffect(() => () => { if (material !== shells.material) material.dispose(); }, [material, shells]);
  useEffect(() => {
    shells.meshes.set(mesh, section);
    // The geometry goes with the ground: only the layers' instancing is freed here.
    return () => { shells.meshes.delete(mesh); mesh.dispose(); };
  }, [mesh, section, shells]);
  return <primitive object={mesh} />;
}
