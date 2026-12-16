import { MathUtils } from 'three';

/** Both graphics settings use the same anchored, wind-animated grass.
 * Standard draws a small patch instead of populating every loaded section. */
export const grassLimit = (high: boolean) => high ? 52000 : 4096;

export function grassPatch(high: boolean, height: number) {
  const h = Math.max(1, height);
  if (high) {
    return {
      fade: 1 - MathUtils.smoothstep(h, 9, 14),
      r: Math.min(20, Math.max(7, h * 1.35 + 3)),
      density: Math.min(1, Math.max(.22, (6 / h) ** 2)),
    };
  }
  const r = Math.min(11, Math.max(5, h * 1.1 + 1));
  // Limit density in the largest all-meadow patch, leaving space for the
  // ragged edge and thicker grass clumps. The hard limit is enforced in Tufts.
  return {
    fade: 1 - MathUtils.smoothstep(h, 7, 11),
    r,
    density: Math.min(.25, 10 / (r * r)),
  };
}
