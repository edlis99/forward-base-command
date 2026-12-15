import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGovernor, MAX_LEVEL, QUALITY_LEVELS, resetGovernor, sampleFrame, SEVERE_MS, SLOW_MS } from '../scene3d/qualityGovernor';

/** Runs `seconds` of frames at a steady `frameMs` through a governor, from time `start`; returns the level at the end and the time. */
function run(governor: ReturnType<typeof createGovernor>, frameMs: number, seconds: number, start: number) {
  let now = start, level = governor.level;
  for (let spent = 0; spent < seconds * 1000; spent += frameMs) { now += frameMs; level = sampleFrame(governor, frameMs, now); }
  return { level, now };
}

describe('the quality governor', () => {
  it('leaves a machine that keeps up alone, however long it plays', () => {
    const governor = createGovernor(0);
    expect(run(governor, 16.7, 120, 0).level).toBe(0);
    expect(run(governor, 12, 120, 120000).level).toBe(0);
  });

  it('steps down once frames stay slow for some seconds, then waits to see if that was enough', () => {
    const governor = createGovernor(0);
    // The first seconds are the map loading in; nothing is judged then.
    let { level, now } = run(governor, 35, 3.5, 0);
    expect(level).toBe(0);
    ({ level, now } = run(governor, 35, 10, now));
    expect(level).toBe(1);
    // Fast again at the new level: it stays there.
    ({ level, now } = run(governor, 16.7, 60, now));
    expect(level).toBe(1);
    // Slow again: the next step, not a jump to the bottom.
    ({ level, now } = run(governor, 35, 10, now));
    expect(level).toBe(2);
  });

  it('drops two levels at once when frames are far too slow, and gets there sooner', () => {
    const governor = createGovernor(0);
    const { level } = run(governor, SEVERE_MS * 2, 7, 4000);
    expect(level).toBe(2);
  });

  it('does not take a few hitches for slowness (sections coming into view, a garbage collection)', () => {
    const governor = createGovernor(0);
    let now = 5000;
    for (let i = 0; i < 2000; i++) { const ms = i % 12 === 0 ? 180 : 16.7; now += ms; sampleFrame(governor, ms, now); }
    expect(governor.level).toBe(0);
  });

  it('ignores a hidden tab\'s frames and never goes past the last level', () => {
    const governor = createGovernor(0);
    let now = 5000;
    for (let i = 0; i < 500; i++) { now += 2500; sampleFrame(governor, 2500, now); }
    expect(governor.level).toBe(0);
    let result = run(governor, 80, 20, now);
    for (let i = 0; i < 12; i++) result = run(governor, 80, 20, result.now);
    expect(result.level).toBe(MAX_LEVEL);
  });

  it('recovers from sustained multi-hundred-millisecond frames without punishing a single load stall', () => {
    const g = createGovernor();
    sampleFrame(g, 900, 5000);
    expect(run(g, 16, 1, 5000).level).toBe(0);
    expect(run(g, 510, 4.1, 6000).level).toBe(2);
  });

  it('starts over when High is chosen again', () => {
    const governor = createGovernor(0);
    const { level, now } = run(governor, 60, 20, 0);
    expect(level).toBeGreaterThan(0);
    resetGovernor(governor, now);
    expect(governor.level).toBe(0);
    expect(run(governor, 16.7, 20, now).level).toBe(0);
  });

  it('gives up the costliest things first and ends at the Standard look', () => {
    expect(QUALITY_LEVELS[0]).toMatchObject({ dpr: 1.5, shadowMap: 4096, occlusion: true, grass: true, post: true });
    for (let i = 1; i < QUALITY_LEVELS.length; i++) {
      const was = QUALITY_LEVELS[i - 1], now = QUALITY_LEVELS[i];
      // Each level keeps or lowers every setting; none goes back up.
      expect(now.dpr).toBeLessThanOrEqual(was.dpr); expect(now.shadowMap).toBeLessThanOrEqual(was.shadowMap);
      for (const flag of ['occlusion', 'grass', 'post'] as const) expect(Number(now[flag])).toBeLessThanOrEqual(Number(was[flag]));
    }
    expect(QUALITY_LEVELS[MAX_LEVEL]).toMatchObject({ dpr: 1, shadowMap: 2048, occlusion: false, grass: false, post: false });
    expect(SLOW_MS).toBeGreaterThan(20); expect(SLOW_MS).toBeLessThan(34);
  });

  it('is wired into the scene: the level sets the shadow map, grass layers and finishing pass, and the HUD says so', () => {
    const scene = readFileSync(join(process.cwd(), 'src/scene3d/Scene3D.tsx'), 'utf8');
    expect(scene).toContain('<QualityGovernor active={highQuality} resetKey={highQuality} onLevel={setQuality} />');
    expect(scene).toContain('highQuality && level.post && <PostEffects occlusion={level.occlusion} />');
    expect(scene).toContain('grass={level.grass}');
    expect(scene).toContain('const mapSize = highQuality ? level.shadowMap : 2048;');
    expect(scene).toContain('High (auto ${quality})');
  });
});
