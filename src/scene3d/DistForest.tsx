import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { TerrainCell } from '../game/types';
import { addForestBlock, forestBlockId } from './forestBlocks';
import { scatter } from './forestLayout';
import { MAP_SECTIONS } from './mapSections';
import type { TreePlacement } from './treePlacement';
import { setDistForestReady, useDistForest } from './viewLod';

/**
 * The overview uses closed crowns at the same positions as the detailed trees.
 * Within each two-by-two block of sections, trees of a species share one draw.
 * Blocks outside the camera and sun frusta can each be skipped independently.
 *
 * Laid out in the background a few sections at a time once the battle has begun, so it is ready when the player
 * first zooms out, and never costs a frame more than a few milliseconds.
 */
const START_DELAY = 1500, SLICE_MS = 5, SLICE_GAP = 24;

export function DistForest({ terrain, highQuality }: { terrain: TerrainCell[][]; highQuality: boolean }) {
  const showing = useDistForest();
  const [forest, setForest] = useState<THREE.Group | null>(null);
  // Laid out slice by slice, a few milliseconds at a time.
  useEffect(() => {
    let cancelled = false, timer = 0, next = 0;
    const forest = new THREE.Group();
    forest.name = 'dist-forest';
    const blocks = new Map<string, { pine: TreePlacement[]; broadleaf: TreePlacement[] }>();
    const slice = () => {
      if (cancelled) return;
      const start = performance.now();
      while (next < MAP_SECTIONS.length && performance.now() - start < SLICE_MS) {
        const section = MAP_SECTIONS[next++];
        const id = forestBlockId(section);
        const block = blocks.get(id) ?? { pine: [], broadleaf: [] };
        const part = scatter(terrain, section, true);
        block.pine.push(...part.pine);
        block.broadleaf.push(...part.broadleaf);
        blocks.set(id, block);
      }
      // Construct GPU batches in the same time budget as the layout.
      while (next === MAP_SECTIONS.length && blocks.size && performance.now() - start < SLICE_MS) {
        const [id, block] = blocks.entries().next().value!;
        addForestBlock(forest, block.pine, block.broadleaf);
        blocks.delete(id);
      }
      if (next < MAP_SECTIONS.length || blocks.size) { timer = window.setTimeout(slice, SLICE_GAP); return; }
      setForest(forest);
    };
    timer = window.setTimeout(slice, START_DELAY);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [terrain]);
  useEffect(() => () => {
    forest?.traverse(object => { if ((object as THREE.InstancedMesh).isInstancedMesh) (object as THREE.InstancedMesh).dispose(); });
  }, [forest]);
  useEffect(() => {
    setDistForestReady(!!forest);
    return () => setDistForestReady(false);
  }, [forest]);
  // At overview distance Standard keeps the baked ground shade. High
  // also projects each crown into the sun's shadow map.
  useEffect(() => {
    forest?.traverse(object => { if ((object as THREE.InstancedMesh).isInstancedMesh) object.castShadow = highQuality; });
  }, [forest, highQuality]);
  if (!forest) return null;
  return <primitive object={forest} visible={showing} />;
}
