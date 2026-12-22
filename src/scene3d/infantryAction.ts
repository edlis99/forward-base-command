import { UNIT_STATS } from '../game/constants';
import type { Unit } from '../game/types';

/** All reload events are fractions of the simulation's magazine change.
 * Sampling the timer also works for a newly visible soldier midway through. */
export const reloadEvents = [
  {at: .22, sound: 'release'}, {at: .48, sound: 'pouch'},
  {at: .72, sound: 'insert'}, {at: .84, sound: 'bolt'},
] as const;

export const ramp = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function reloadProgress(unit: Unit) {
  return unit.alive && !unit.insideOf && !unit.transfer && unit.type === 'infantry' && unit.reloadTimer > 0
    ? Math.max(0, 1 - unit.reloadTimer / UNIT_STATS.infantry.reloadTime) : -1;
}

export function magazineMotion(t: number) {
  const draw = ramp(.22,.34,t) - ramp(.61,.72,t);
  const pouch = ramp(.34,.46,t) - ramp(.52,.61,t);
  return {
    lift: ramp(.035,.18,t) - ramp(.82,1,t),
    hand: ramp(.095,.22,t) - ramp(.74,.9,t),
    x: -.024 * pouch, y: -.027 * draw - .013 * pouch, z: -.028 * pouch,
    visible: t < .45 || t >= .53,
  };
}

export function firingPose(unit: Unit, moving: boolean) {
  if (!unit.alive || unit.transfer || moving) return 'stand';
  if (unit.prone) return 'prone';
  return unit.inCover ? 'kneel' : 'stand';
}

export type Muzzle = {x:number; y:number; z:number};
export const muzzleSamples = new WeakMap<Unit,{at:number; muzzle:Muzzle; port:Muzzle}>();
