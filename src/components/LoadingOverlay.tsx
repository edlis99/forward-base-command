import React from 'react';
import { usePreloadPercent } from '../scene3d/preloadVisuals';

/** `download`: the first battle's files are on their way (a real percentage); `build`: the battlefield is being made. */
export type LoadStage = 'download' | 'build';

/**
 * The screen over the game while it prepares. It stays until the battlefield has drawn its first frames, so the
 * player watches a progress bar instead of a frozen menu.
 */
const LoadingOverlay: React.FC<{ stage: LoadStage }> = ({ stage }) => {
  const percent = usePreloadPercent();
  const building = stage === 'build';
  return (
    <div role="status" aria-live="polite" data-loading-stage={stage}
      className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-[#0a161c] text-[#f1e9d8] font-mono text-center px-4">
      <div className="text-lg tracking-[0.2em]">PREPARING THE BATTLEFIELD</div>
      <div className="mt-3 text-xs tracking-widest text-[#9cb3b7]">
        {building ? 'Raising the terrain, forests and roads…' : `Loading forest models and ground textures… ${percent}%`}
      </div>
      <div className="mt-6 h-1 w-48 overflow-hidden bg-[#20323b]">
        {building
          ? <div className="h-full w-2/5 bg-[#f1c47b]" style={{ animation: 'load-slide 1.1s ease-in-out infinite' }} />
          : <div className="h-full bg-[#f1c47b] transition-[width] duration-200" style={{ width: `${percent}%` }} />}
      </div>
    </div>
  );
};

export default LoadingOverlay;
