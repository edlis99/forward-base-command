import { CELL_SIZE } from '../game/constants';
import type { GameState, Position } from '../game/types';
import { isMuted, subscribeAudio } from './audioPreference';

/** Position effects in the camera's right/left frame, including after rotating the view. */
export function spatialMix(dx: number, dz: number, rightX: number, rightZ: number) {
  const d = Math.hypot(dx, dz);
  return {
    pan: Math.max(-.9, Math.min(.9, (dx * rightX + dz * rightZ) / Math.max(12, d))),
    gain: 1 / (1 + (d / 28) ** 2),
    delay: Math.min(.32, d / 285),
    cutoff: 480 + 7400 / (1 + d / 13),
  };
}

const lengths = { light: .32, heavy: .76, blast: 1.32, command: .11, motor: 1 } as const;
type Cue = keyof typeof lengths;

/** Build a short mono sample once per cue. The mixer can then reuse it for even a very busy scene. */
export function synthCue(cue: Cue, rate: number) {
  const data = new Float32Array(Math.round(rate * lengths[cue]));
  let seed = 8723, low = 0, middle = 0;
  const tau = 2 * Math.PI;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate, envelope = Math.min(1, t * 850, (lengths[cue] - t) * 55);
    if (cue === 'motor') {
      // Integral cycles avoid a click when the motor loops.
      const turn = 41 * t + .025 * Math.sin(tau * 3 * t);
      data[i] = (.39 * Math.sin(tau * turn) + .21 * Math.sin(tau * 2 * turn) +
        .12 * Math.sin(tau * 4 * turn)) * (.82 + .18 * Math.sin(tau * t * 9));
      continue;
    }
    if (cue === 'command') {
      data[i] = .21 * envelope * Math.exp(-t * 29) * Math.sin(tau * (760 * t + 1530 * t * t));
      continue;
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 2147483648 - 1;
    low += (white - low) * Math.min(1, 1500 / rate);
    middle += (white - middle) * Math.min(1, 9000 / rate);
    const light = cue === 'light', blast = cue === 'blast';
    const snap = white * .3 * Math.exp(-t * (light ? 125 : 66));
    const tail = middle * .72 * Math.exp(-t * (light ? 22 : blast ? 6 : 12));
    const body = (low * 2.4 + .32 * Math.sin(tau * ((light ? 134 : 51) * t + 2.1 * (1 - Math.exp(-32 * t)))))
      * Math.exp(-t * (light ? 38 : blast ? 4.2 : 8));
    data[i] = envelope * Math.tanh(snap + tail + body);
  }
  return data;
}

export function createBattleAudio(ctx: AudioContext) {
  const master = ctx.createGain(), limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -13;
  limiter.ratio.value = 6;
  master.connect(limiter).connect(ctx.destination);
  const buffer = (data: Float32Array) => {
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    return b;
  };
  const cues = new Map<Cue, AudioBuffer>();
  for (const key of Object.keys(lengths) as Cue[]) cues.set(key, buffer(synthCue(key, ctx.sampleRate)));
  const wind = ctx.createGain(), band = ctx.createBiquadFilter(), air = ctx.createBufferSource();
  const noise = new Float32Array(ctx.sampleRate * 2);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  air.buffer = buffer(noise); air.loop = true;
  band.type = 'bandpass'; band.frequency.value = 390; band.Q.value = .8;
  wind.gain.value = .03;
  air.connect(band).connect(wind).connect(master);
  air.start();

  const motor = ctx.createBufferSource(), engine = ctx.createGain(), stereo = ctx.createStereoPanner();
  motor.buffer = cues.get('motor')!; motor.loop = true; engine.gain.value = 0;
  motor.connect(engine).connect(stereo).connect(master);
  motor.start();

  let paused = false;
  const setVolume = () => master.gain.setTargetAtTime(isMuted() || document.hidden || paused ? 0 : .72, ctx.currentTime, .02);
  master.gain.value = 0;
  setVolume();
  const unsubscribe = subscribeAudio(setVolume);
  document.addEventListener('visibilitychange', setVolume);
  const seen = new WeakSet<object>();
  let allowance = 8, lastTime = 0, lastOrder = -1, nextMotor = 0;

  function update(state: GameState, focus: { x: number; z: number }, rightX: number, rightZ: number, height: number) {
    const now = ctx.currentTime;
    const silent = state.paused || state.gameOver;
    if (paused !== silent) { paused = silent; setVolume(); }
    const audible = !isMuted() && !document.hidden && !paused && ctx.state === 'running';
    allowance = Math.min(8, allowance + (now - lastTime) * 18);
    lastTime = now;
    const mix = (pos: Position) => spatialMix(pos.x / CELL_SIZE - focus.x, pos.y / CELL_SIZE - focus.z, rightX, rightZ);
    if (now >= nextMotor) {
      nextMotor = now + .08;
      let loudest = 0, pan = 0, revs = 0;
      for (const u of state.units) {
        if (!u.alive || u.insideOf || (u.type !== 'tank' && u.type !== 'apc') ||
          (u.team === 'enemy' && !u.spottedByEnemy)) continue;
        const speed = Math.min(1, Math.hypot(u.vel.x, u.vel.y) / Math.max(1, u.speed));
        if (speed < .025) continue;
        const spatial = mix(u.pos);
        const level = Math.sqrt(speed) * spatial.gain * spatial.gain / (1 + height / 32);
        if (level > loudest) { loudest = level; pan = spatial.pan; revs = speed; }
      }
      stereo.pan.setTargetAtTime(pan, now, .11);
      motor.playbackRate.setTargetAtTime(.87 + .68 * revs, now, .13);
      engine.gain.setTargetAtTime(.13 * loudest, now, .14);
      wind.gain.setTargetAtTime(.024 + .023 * Math.min(1, height / 90) + .009 * Math.sin(now * .33), now, .7);
    }

    function play(event: object, pos: Position, cue: Cue) {
      if (seen.has(event)) return;
      seen.add(event);
      if (!audible) return;
      const order = cue === 'command';
      if (order ? now - lastOrder < .08 : allowance < 1) return;
      const {gain, delay, pan, cutoff} = mix(pos);
      if (!order && gain < .028) return;
      if (order) lastOrder = now;
      else allowance--;
      const src = ctx.createBufferSource(), amp = ctx.createGain(), filter = ctx.createBiquadFilter(), side = ctx.createStereoPanner();
      src.buffer = cues.get(cue)!;
      src.playbackRate.value = order ? 1 : .91 + .18 * Math.random();
      filter.type = 'lowpass'; filter.frequency.value = order ? 4400 : cutoff;
      side.pan.value = order ? 0 : pan;
      amp.gain.value = order ? .42 : gain * (cue === 'blast' ? .85 : cue === 'heavy' ? .62 : .34);
      src.connect(filter).connect(side).connect(amp).connect(master);
      src.start(now + (order ? 0 : delay));
    }
    for (const m of state.commandMarkers) if (m.team === 'player') play(m, m.pos, 'command');
    for (const e of state.explosions) if (e.kind !== 'infantry') play(e, e.pos, 'blast');
    for (const p of state.projectiles) play(p, p.from, p.shooter === 'infantry' ? 'light' : 'heavy');
  }
  return { update, dispose() {
    unsubscribe();
    document.removeEventListener('visibilitychange', setVolume);
    void ctx.close();
  } };
}
