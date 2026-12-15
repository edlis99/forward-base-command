import { update } from '../game/engine';
import { TICK_DT } from '../game/match';
import { CELL_SIZE } from '../game/constants';
import type { GameState, InputState, Unit } from '../game/types';

/** Draw between the last two completed ticks. Game orders, physics and saved games always see the real units. */
interface Sample { x: number; y: number; facing: number }
interface Motion { previous: Sample; draw: Sample }
const motions = new WeakMap<Unit, Motion>();

export function drawPose(unit: Unit): Sample {
  return motions.get(unit)?.draw ?? { x: unit.pos.x, y: unit.pos.y, facing: unit.facing };
}

export function blendPose(out: Sample, from: Sample, unit: Unit, alpha: number) {
  const dx = unit.pos.x - from.x, dy = unit.pos.y - from.y;
  // Do not sweep across the map on unloading, relocation or respawn.
  if (dx * dx + dy * dy > (CELL_SIZE * .5) ** 2 || !unit.alive || unit.insideOf) alpha = 1;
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
        p.x = u.pos.x; p.y = u.pos.y; p.facing = u.facing;
      }
      // update applies timeScale itself. The tick remains 50 ms in game time at every speed.
      update(state, input, TICK_DT / scale);
      this.remainder = Math.max(0, this.remainder - TICK_DT);
    }
    const alpha = state.gameOver ? 1 : this.remainder / TICK_DT;
    for (const u of state.units) {
      const motion = motions.get(u);
      if (motion) blendPose(motion.draw, motion.previous, u, alpha);
    }
    return elapsed;
  }
}
