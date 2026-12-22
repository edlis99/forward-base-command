import { factionFor } from '../game/factions';
import { armourContact, wallContact } from './shotDetails';
import { reloadEvents, reloadProgress } from './infantryAction';
import { fieldAudio, isRecording, type BattleCue } from './fieldAudio';
import { commandRadio } from './commandRadio';
import { CELL_SIZE } from '../game/constants';
import type { CommandMarkerType, GameState, Position, Unit } from '../game/types';
import { selectionEvent } from '../game/selection';
import { isMuted, subscribeAudio } from './audioPreference';
import { lengths, reflections, synthCue, type Cue, type Radio } from './soundBank';
export { synthCue } from './soundBank';

/** Position effects in the camera's right/left frame, including after rotating the view. */
export function spatialMix(dx: number, dz: number, rightX: number, rightZ: number) {
  const d = Math.hypot(dx, dz);
  return {
    pan: Math.max(-.9, Math.min(.9, (dx * rightX + dz * rightZ) / Math.max(2.4, d))),
    gain: 1 / (1 + (d / 18) ** 2),
    delay: Math.min(.58, d / 65),
    cutoff: 480 + 10900 / (1 + d / 9),
  };
}

export function acousticZone(terrain: GameState['terrain'], pos: Position) {
  const x = Math.floor(pos.x/CELL_SIZE), y = Math.floor(pos.y/CELL_SIZE);
  let hard = 0, trees = 0;
  for (let j=y-3;j<=y+3;j++) for (let i=x-3;i<=x+3;i++) {
    const cell = terrain[j]?.[i]?.type;
    if (cell === 'urban' || cell === 'wall' || cell === 'rubble') hard++;
    if (cell === 'forest' || cell === 'hedgerow') trees++;
  }
  return { urban: hard >= 3, damp: 1/(1+trees*.046), wet: Math.min(.58,.27+hard*.024) };
}

const orders: Record<CommandMarkerType,Radio> = {
  move: 'command', capture: 'command', attack_move: 'attack', attack: 'attack', hold: 'hold', board: 'board',
};
const weapons = new Set<BattleCue>(['light','ak','heavy','cannon','blast']);
const localFoley = new Set<BattleCue>(['brass','release','insert','bolt','akRelease','akInsert','akBolt',
  'pouch','pass','gear','boot','tread','latch','ramp','raise']);
const akAction = {release:'akRelease',insert:'akInsert',bolt:'akBolt',pouch:'pouch'} as const;
const levels: Partial<Record<BattleCue,number>> = {
  release: .19, insert: .24, bolt: .23, brass: .135, ricochet: .21, masonry: .14,
  akRelease: .19, akInsert: .24, akBolt: .23, pouch: .12,
  light: .79, ak: .79, heavy: .84, cannon: .81, blast: .91, impact: .15, dirt: .095,
  pass: .23, gear: .115, ramp: .32, raise: .33, latch: .39, boot: .23, tread: .25,
};

/** Radio goes straight to the limiter. Pausing silences the entire world,
 * including its returns, without muting new orders during deployment. */
export function createBattleAudio(ctx: AudioContext) {
  const master = ctx.createGain(), world = ctx.createGain(), limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -16;
  limiter.knee.value = 9;
  limiter.ratio.value = 9;
  limiter.attack.value = .002;
  const output = ctx.createGain();
  output.gain.value = .84;
  world.connect(master).connect(limiter).connect(output).connect(ctx.destination);
  const buffer = (data: Float32Array) => {
    const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
    b.getChannelData(0).set(data);
    return b;
  };
  function room(urban: boolean) {
    const left = reflections(ctx.sampleRate, urban, 0), right = reflections(ctx.sampleRate, urban, 1);
    const impulse = ctx.createBuffer(2, left.length, ctx.sampleRate);
    impulse.getChannelData(0).set(left); impulse.getChannelData(1).set(right);
    const reverb = ctx.createConvolver();
    reverb.normalize = false;
    reverb.buffer = impulse;
    const eq = ctx.createBiquadFilter();
    eq.type = 'lowpass'; eq.frequency.value = urban ? 4300 : 1850;
    reverb.connect(eq).connect(world);
    return reverb;
  }
  const town = room(true), field = room(false);
  const recordings=fieldAudio(ctx);
  const bank = new Map<Cue,AudioBuffer[]>();
  for (const key of Object.keys(lengths) as Cue[]) {
    const n = key === 'pass' || key === 'tread' || key === 'boot' ? 3 : 1;
    bank.set(key, Array.from({length:n}, (_,i) => buffer(synthCue(key, ctx.sampleRate, i))));
  }

  const wind = ctx.createGain(), band = ctx.createBiquadFilter(), air = ctx.createBufferSource();
  const noise = new Float32Array(ctx.sampleRate * 2);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  air.buffer = buffer(noise); air.loop = true;
  band.type = 'bandpass'; band.frequency.value = 390; band.Q.value = .8;
  wind.gain.value = .03;
  air.connect(band).connect(wind).connect(world);
  air.start();
  const motor = ctx.createBufferSource(), engine = ctx.createGain(), stereo = ctx.createStereoPanner();
  motor.buffer = bank.get('motor')![0]; motor.loop = true; engine.gain.value = 0;
  motor.connect(engine).connect(stereo).connect(world);
  motor.start();

  let paused = false;
  const voices=commandRadio(ctx,master);
  const setVolume = () => {
    master.gain.setTargetAtTime(isMuted() || document.hidden ? 0 : .76, ctx.currentTime, .012);
    voices.volume();
  };
  master.gain.value = 0;
  setVolume();
  const unsubscribe = subscribeAudio(setVolume);
  document.addEventListener('visibilitychange', setVolume);
  const seen = new WeakSet<object>(), raising = new WeakSet<object>(), closed = new WeakSet<object>();
  const reloading = new WeakMap<Unit,number>();
  const steps = new WeakMap<Unit,{x:number; y:number; remaining:number; metal:boolean}>();
  let allowance = 10, lastTime = 0, lastOrder = -1, lastSelect = -1, nextMotor = 0;
  let previousSelection: ReturnType<typeof selectionEvent>;

  function update(state: GameState, focus: { x: number; z: number }, rightX: number, rightZ: number, height: number) {
    const now = ctx.currentTime;
    const silent = state.paused || state.gameOver;
    if (paused !== silent) { paused = silent; world.gain.setTargetAtTime(paused ? 0 : 1, now, .02); }
    // A gesture can arrive during an asynchronous AudioContext.resume().
    if (ctx.state !== 'running' && !document.hidden) return;
    const audible = !isMuted() && !document.hidden && !state.gameOver;
    const mix = (pos: Position) => spatialMix(pos.x / CELL_SIZE - focus.x, pos.y / CELL_SIZE - focus.z, rightX, rightZ);
    const radio = (cue: Radio, unloading=false) => {
      if (!audible) return;
      const src = ctx.createBufferSource(), amp = ctx.createGain();
      src.buffer = bank.get(cue)![0]; amp.gain.value = .48;
      src.connect(amp).connect(master); src.start(now);
      voices.say(unloading ? 'unload' : cue);
    };
    const selection = selectionEvent(state);
    if (selection !== previousSelection) {
      previousSelection = selection;
      if (selection && now - lastSelect > .062) {
        radio(selection.count > 1 ? 'group' : 'select');
        lastSelect = now;
      }
    }
    for (const marker of state.commandMarkers) {
      if (marker.team !== 'player' || seen.has(marker)) continue;
      seen.add(marker);
      if (now - lastOrder < .08) continue;
      radio(orders[marker.type],marker.unloading);
      lastOrder = now;
    }

    allowance = Math.min(10, allowance + (now - lastTime)*22);
    lastTime = now;
    function play(pos: Position, cue: BattleCue, offset = 0) {
      if (!audible || paused) return;
      const {gain, delay, pan, cutoff} = mix(pos);
      const firing = weapons.has(cue);
      const level = gain * (localFoley.has(cue) ? 1/(1+(height/6)**2) : 1);
      if (level < .027) return;
      const amp = ctx.createGain(), filter = ctx.createBiquadFilter(), side = ctx.createStereoPanner();
      filter.type = 'lowpass'; filter.frequency.value = Math.min(ctx.sampleRate*.45,cutoff);
      side.pan.value = pan;
      amp.gain.value = level * (levels[cue] ?? .3);
      filter.connect(side).connect(amp).connect(world);
      if (firing || cue==='ricochet' || cue==='masonry') {
        const zone = acousticZone(state.terrain, pos);
        const send = ctx.createGain();
        send.gain.value = zone.wet * zone.damp * (firing ? (zone.urban ? .86 : .43) : .45);
        amp.connect(send).connect(zone.urban ? town : field);
        filter.frequency.value *= .6 + .4*zone.damp;
      }
      const at=now+delay+offset;
      if (isRecording(cue)) {
        const range=Math.hypot(pos.x/CELL_SIZE-focus.x,pos.y/CELL_SIZE-focus.z);
        recordings.play(cue,filter,at,range,height);
      } else {
        const src=ctx.createBufferSource(),variants=bank.get(cue)!;
        src.buffer=variants[Math.floor(Math.random()*variants.length)];
        src.playbackRate.value=.92+.16*Math.random();
        src.connect(filter);
        src.start(at);
      }
    }
    if (now >= nextMotor) {
      nextMotor = now + .065;
      let loudest = 0, pan = 0, revs = 0, footsteps = 0, mechanisms = 0;
      for (const u of state.units) {
        if (!u.alive || u.insideOf || (u.team === 'enemy' && (!u.spottedByEnemy || u.detectionLevel < .7))) continue;
        if (u.type === 'infantry') {
          if (!paused && (u.reloadTimer>0 || reloading.has(u))) {
            const progress=reloadProgress(u);
            const previous=reloading.get(u) ?? 0;
            if (progress<0) reloading.delete(u);
            else reloading.set(u,progress);
            // Do not play a backlog of clicks on camera cuts or after boarding.
            if (progress>previous && progress-previous<.3 && height<6 &&
                mechanisms<4 && mix(u.pos).gain>.92) {
              for (const e of reloadEvents) if (previous<e.at && progress>=e.at) {
                play(u.pos,factionFor(state,u.team).id==='vostran' ? akAction[e.sound] : e.sound);
                mechanisms++;
              }
            }
          }
          if (paused || footsteps >= 3 || height > 9 || (!u.transfer && !u.targetPos) || u.prone) continue;
          if (Math.hypot(u.vel.x,u.vel.y) < 2 || mix(u.pos).gain < .94) continue;
          // Count distance in game space, so pausing and changing speed
          // never leave the boots marching in place. Shorter steps on steel.
          const metal = (u.transfer?.lift ?? 0) > 0;
          const gait = steps.get(u) ?? { ...u.pos, remaining: 0, metal };
          gait.remaining -= Math.hypot(u.pos.x - gait.x, u.pos.y - gait.y) / CELL_SIZE;
          gait.x = u.pos.x; gait.y = u.pos.y;
          if (gait.remaining > 0 && gait.metal === metal) continue;
          gait.remaining = metal ? .038 : Math.min(.13, .052 + .003*Math.hypot(u.vel.x,u.vel.y));
          if (metal !== gait.metal) play(u.pos, 'gear', .024);
          gait.metal = metal;
          steps.set(u, gait);
          play(u.pos, metal ? 'tread' : 'boot'); footsteps++;
          continue;
        }
        if (u.type !== 'tank' && u.type !== 'apc') continue;
        if (u.ramp && !paused) {
          if (!seen.has(u.ramp)) { seen.add(u.ramp); play(u.pos,'ramp'); }
          if (state.time >= u.ramp.close && !raising.has(u.ramp)) { raising.add(u.ramp); play(u.pos,'raise'); }
          if (state.time >= u.ramp.close + .39 && !closed.has(u.ramp)) { closed.add(u.ramp); play(u.pos,'latch'); }
        }
        const speed = Math.min(1, Math.hypot(u.vel.x,u.vel.y) / Math.max(1,u.speed));
        const spatial = mix(u.pos);
        const level = (.19+.81*Math.sqrt(speed)) * spatial.gain**3 / (1+height/18);
        if (level > loudest) { loudest = level; pan = spatial.pan; revs = speed; }
      }
      stereo.pan.setTargetAtTime(pan, now, .11);
      motor.playbackRate.setTargetAtTime(.87+.68*revs, now, .13);
      engine.gain.setTargetAtTime(.17*loudest, now, .14);
      wind.gain.setTargetAtTime(.023+.016*Math.min(1,height/90)+.009*Math.sin(now*.33),now,.7);
    }

    for (const e of state.explosions) {
      if (e.kind === 'infantry' || seen.has(e)) continue;
      seen.add(e);
      if (allowance < 1) continue;
      allowance--;
      play(e.pos, 'blast');
    }
    for (const p of state.projectiles) {
      if (seen.has(p)) continue;
      seen.add(p);
      if (allowance < 1 || mix(p.from).gain < .028) continue;
      allowance--;
      const rifle=factionFor(state,p.team).id==='vostran' ? 'ak' : 'light';
      play(p.from, p.shooter === 'infantry' ? rifle : p.shooter === 'tank' ? 'heavy' : 'cannon');
      if (p.shooter==='infantry' && height<4 && allowance>2 && mix(p.from).gain>.965) {
        const surface=state.terrain[Math.floor(p.from.y/CELL_SIZE)]?.[Math.floor(p.from.x/CELL_SIZE)];
        if (surface && (surface.bridge || ['rubble','road','urban','gravel'].includes(surface.type))) {
          const fall=(.11+Math.sqrt(.0121+1.224*(p.shooterHeight??.09)))/.612;
          play(p.from,'brass',fall/(state.timeScale||1));
        }
      }
      // A tracer covers its visible path in 70% of its lifetime.
      const arrival = Math.max(0, p.timer - .3 * (p.life ?? .2)) / (state.timeScale || 1);
      const plate=armourContact(p);
      const wall=wallContact(state.terrain,p);
      if (allowance>2 && plate?.bounce) {
        const contact={x:plate.x*CELL_SIZE,y:plate.z*CELL_SIZE};
        play(contact,'impact',arrival);
        play(contact,'ricochet',arrival+.012);
      } else if (allowance>2 && wall) {
        play({x:wall.x*CELL_SIZE,y:wall.z*CELL_SIZE},'masonry',arrival);
      } else if (allowance > 3 && (p.shooter === 'tank' || p.hit && p.targetType !== 'infantry')) {
        play(p.to, p.hit && p.targetType !== 'infantry' ? 'impact' : 'dirt', arrival);
      } else if (allowance > 2 && height < 5 && p.targetType === 'infantry' &&
          p.team === 'enemy' && Math.hypot(p.to.x/CELL_SIZE-focus.x,p.to.y/CELL_SIZE-focus.z) < 1.5) {
        play(p.to, 'pass', Math.max(0, arrival - .026));
        play(p.to, p.hit ? 'gear' : 'dirt', arrival);
      }
    }
  }
  return { update, ready:recordings.ready, dispose() {
    recordings.dispose();
    unsubscribe();
    voices.dispose();
    document.removeEventListener('visibilitychange', setVolume);
    void ctx.close();
  } };
}
