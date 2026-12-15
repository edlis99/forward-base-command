/**
 * Keeps the game playable on whatever machine it runs on: when frames are slow for a sustained stretch, the High
 * setting gives up its costliest finishing touches one step at a time, until the frames are fast again.
 *
 * Nothing can tell beforehand how fast a player's graphics card is, and the same scene is a pleasure on one and a
 * slide show on another. So this measures: a frame that takes longer than `SLOW_MS` (about 37 frames a second) for
 * a few seconds running, by the median of the last second or two (a hitch while the map loads, or a section or
 * two coming into view, does not count), costs the next level. Steps only go down: a machine that was too slow for
 * a level will not be faster in a minute, and going back up would only flicker. Choosing High again on the HUD
 * starts over.
 */
export interface QualityLevel {
  /** The most device pixels a screen pixel is drawn with (1 on an ordinary screen anyway). */
  dpr: number;
  /** Size of the sun's shadow map. */
  shadowMap: number;
  /** Ambient occlusion (the soft dark where things meet the ground). */
  occlusion: boolean;
  /** The grass layers over the meadows. */
  grass: boolean;
  /** The finishing pass at all (occlusion, smoothing, colour grading); off is the Standard look. */
  post: boolean;
}
export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { dpr: 1.5, shadowMap: 4096, occlusion: true, grass: true, post: true },
  { dpr: 1.25, shadowMap: 4096, occlusion: true, grass: true, post: true },
  { dpr: 1, shadowMap: 2048, occlusion: false, grass: true, post: true },
  { dpr: 1, shadowMap: 2048, occlusion: false, grass: false, post: true },
  { dpr: 1, shadowMap: 2048, occlusion: false, grass: false, post: false },
];
export const MAX_LEVEL = QUALITY_LEVELS.length - 1;

/** A frame slower than this is a slow one, and one slower than `SEVERE_MS` (under 22 frames a second) is far too slow to wait on (milliseconds). */
export const SLOW_MS = 27;
export const SEVERE_MS = 45;
/** Frames each verdict is the median of (half a second to a second of play): new ones every time, none left over from before. */
const VERDICT_FRAMES = 30;
/** Slow verdicts in a row that cost a level, the quiet after the game starts or a level changes, and the longest frame that counts (a hidden tab's is not one). */
const SLOW_VERDICTS = 3, SETTLE_MS = 4000, LONGEST_MS = 2000;

export interface Governor {
  level: number;
  frames: number[];
  slowVerdicts: number;
  quietUntil: number;
}
export function createGovernor(now = 0): Governor {
  return { level: 0, frames: [], slowVerdicts: 0, quietUntil: now + SETTLE_MS };
}
export function resetGovernor(governor: Governor, now: number) {
  governor.level = 0; governor.frames.length = 0; governor.slowVerdicts = 0; governor.quietUntil = now + SETTLE_MS;
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** Feed one frame's duration (ms) and the time (ms); returns the level to draw at from now on. */
export function sampleFrame(governor: Governor, frameMs: number, now: number): number {
  if (now < governor.quietUntil || frameMs > LONGEST_MS || frameMs <= 0) return governor.level;
  governor.frames.push(frameMs);
  // At single-digit FPS even one 30-frame sample can take half a minute.
  // Eight consecutive visible slow frames justify an earlier drop, isolated stalls do not.
  if (frameMs >= 120 && governor.frames.length >= 8 && governor.frames.slice(-8).every(ms => ms >= 120)) {
    governor.level = Math.min(MAX_LEVEL, governor.level + 2);
    governor.frames.length = 0;
    governor.slowVerdicts = 0;
    governor.quietUntil = now + SETTLE_MS;
    return governor.level;
  }
  if (governor.frames.length < VERDICT_FRAMES) return governor.level;
  const typical = median(governor.frames);
  governor.frames.length = 0;
  governor.slowVerdicts = typical > SLOW_MS ? governor.slowVerdicts + 1 : 0;
  // Far too slow: a step is not enough, and two verdicts are as many as it takes to be sure.
  const severe = typical > SEVERE_MS;
  if ((governor.slowVerdicts >= SLOW_VERDICTS || (severe && governor.slowVerdicts >= 2)) && governor.level < MAX_LEVEL) {
    governor.level = Math.min(MAX_LEVEL, governor.level + (severe ? 2 : 1));
    governor.slowVerdicts = 0; governor.quietUntil = now + SETTLE_MS;
  }
  return governor.level;
}
