/** One step for every animated layer in the battle. Standalone previews use the renderer's delta. */
let step: number | undefined;
export function setAnimationStep(seconds: number | undefined) { step = seconds; }
export const animStep = (dt: number) => step ?? Math.min(dt, .05);
