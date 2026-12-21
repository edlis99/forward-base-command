import { update } from '../game/engine';
import { TICK_DT } from '../game/match';
import { CELL_SIZE } from '../game/constants';
import type { GameState, InputState, Unit } from '../game/types';

/** Draw between the last two completed ticks. Game orders, physics and saved games always see the real units. */
interface Sample { x: number; y: number; facing: number; lift?: number; rampAngle?: number; aboard?: boolean }
interface Motion { previous: Sample; draw: Sample }
const motions = new WeakMap<Unit, Motion>();

// Real frame intervals belong to this canvas session, never to the saved
// simulation. Retain running totals rather than a list of every frame.
class BattleStats {
  private seconds = 0;
  private frames = 0;
  private windowTime = 0;
  private windowFrames = 0;
  private tickTime = 0;
  private ticks = 0;
  fps = 0;
  slowFrames = 0;
  worstMs = 0;
  get averageFps() { return this.seconds ? this.frames / this.seconds : 0; }
  get msPerTick() { return this.ticks ? this.tickTime / this.ticks : 0; }

  record(seconds: number, ticks: number, elapsedMs: number) {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return;
    this.seconds += seconds;
    this.frames++;
    this.windowTime += seconds;
    this.windowFrames++;
    this.tickTime += elapsedMs;
    this.ticks += ticks;
    if (seconds > .05) this.slowFrames++;
    this.worstMs = Math.max(this.worstMs, seconds * 1000);
    if (this.windowTime >= 1) {
      this.fps = this.windowFrames / this.windowTime;
      this.windowTime = this.windowFrames = 0;
    }
  }
}
const readings = new WeakMap<GameState, BattleStats>();
export function battleStats(state: GameState) {
  let reading = readings.get(state);
  if (!reading) { reading = new BattleStats(); readings.set(state, reading); }
  return reading;
}

export function drawPose(unit: Unit): Sample {
  return motions.get(unit)?.draw ?? { x: unit.pos.x, y: unit.pos.y, facing: unit.facing };
}

export function blendPose(out: Sample, from: Sample, unit: Unit, alpha: number) {
  const dx = unit.pos.x - from.x, dy = unit.pos.y - from.y;
  // Do not sweep across the map on unloading, relocation or respawn.
  if (dx * dx + dy * dy > (CELL_SIZE * .5) ** 2 || !unit.alive || unit.insideOf || from.aboard) alpha = 1;
  const height = from.lift ?? 0;
  out.lift = height + ((unit.transfer?.lift ?? 0) - height) * alpha;
  if (unit.type === 'apc') {
    const angle = from.rampAngle ?? 0;
    out.rampAngle = angle + ((unit.ramp?.angle ?? 0) - angle) * alpha;
  }
  out.x = from.x + dx * alpha;
  out.y = from.y + dy * alpha;
  const delta = unit.facing - from.facing;
  out.facing = from.facing + Math.atan2(Math.sin(delta), Math.cos(delta)) * alpha;
}

/** One clock for the simulation, the poses and particles. Bound catch-up to avoid a spiral after a long stall. */
export class BattleFrame {
  private remainder = 0;
  private active = false;
  private game: GameState | null = null;

  advance(state: GameState, input: InputState, wallSeconds: number, running: boolean) {
    if (this.game !== state) {
      this.remainder = 0;
      this.active = false;
      this.game = state;
    }
    const scale = state.timeScale ?? 1;
    if (!running || state.paused || state.gameOver || scale <= 0) {
      this.active = false;
      return 0;
    }
    // The first delta belongs to the loading screen, a hidden tab or a pause.
    if (!this.active) { this.active = true; return 0; }
    const elapsed = Math.min(Math.max(0, wallSeconds) * scale, TICK_DT * 3);
    this.remainder += elapsed;
    let ticks = 0;
    const start = state.defence ? performance.now() : 0;
    while (this.remainder + 1e-9 >= TICK_DT && !state.gameOver) {
      for (const u of state.units) {
        if (!u.alive) continue;
        let motion = motions.get(u);
        if (!motion) {
          const sample = { x: u.pos.x, y: u.pos.y, facing: u.facing };
          motion = { previous: sample, draw: { ...sample } };
          motions.set(u, motion);
        }
        const p = motion.previous;
        p.x = u.pos.x; p.y = u.pos.y; p.facing = u.facing; p.aboard = !!u.insideOf; p.lift = u.transfer?.lift ?? 0; p.rampAngle = u.ramp?.angle ?? 0;
      }
      // update applies timeScale itself. The tick remains 50 ms in game time at every speed.
      update(state, input, TICK_DT / scale);
      ticks++;
      this.remainder = Math.max(0, this.remainder - TICK_DT);
    }
    if (state.defence) battleStats(state).record(wallSeconds, ticks, ticks ? performance.now() - start : 0);
    const alpha = state.gameOver ? 1 : this.remainder / TICK_DT;
    for (const u of state.units) {
      const motion = motions.get(u);
      if (motion) blendPose(motion.draw, motion.previous, u, alpha);
    }
    return elapsed;
  }
}
