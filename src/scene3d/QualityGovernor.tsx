import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { createGovernor, QUALITY_LEVELS, resetGovernor, sampleFrame } from './qualityGovernor';

/**
 * Times the frames and, when they stay slow, steps the High setting down a level (qualityGovernor.ts). The pixel
 * density follows here; the rest (the sun's shadow map, occlusion, grass layers, the finishing pass) the scene reads
 * from the level it is told. Choosing High again (`resetKey` changes) starts over from the top.
 */
export function QualityGovernor({ active, resetKey, onLevel }: { active: boolean; resetKey: unknown; onLevel: (level: number) => void }) {
  const { setDpr, gl } = useThree();
  const governor = useRef(createGovernor(performance.now()));
  const reported = useRef(0);
  useEffect(() => {
    resetGovernor(governor.current, performance.now());
    reported.current = 0;
    onLevel(0);
  }, [resetKey, onLevel]);
  useEffect(() => { gl.domElement.dataset.qualityLevel = '0'; }, [gl]);
  useFrame((_, delta) => {
    if (!active || document.hidden) return;
    const level = sampleFrame(governor.current, delta * 1000, performance.now());
    if (level === reported.current) return;
    reported.current = level;
    gl.domElement.dataset.qualityLevel = String(level);
    setDpr(Math.max(1, Math.min(window.devicePixelRatio || 1, QUALITY_LEVELS[level].dpr)));
    onLevel(level);
  });
  return null;
}
