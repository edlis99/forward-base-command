/** Short mono sources. Noise is seeded independently of simulation randomness.
 * Pitch and early reflections vary again at playback. */
export const lengths = {
  light: .49, heavy: .95, cannon: .66, blast: 1.65, impact: .38, dirt: .2,
  select: .094, group: .15, command: .21, attack: .23, hold: .18, board: .24,
  pass: .138, gear: .164, ramp: .54, raise: .46, latch: .32, boot: .21, tread: .24, motor: 2,
} as const;
export type Cue = keyof typeof lengths;
export type Radio = 'select' | 'group' | 'command' | 'attack' | 'hold' | 'board';
const frequencies: Record<Radio, [number, number, number]> = {
  select: [1140, 0, 0], group: [980, 1360, .051], command: [670, 990, .083],
  attack: [1260, 790, .094], hold: [580, 485, .055], board: [510, 745, .121],
};
const tau = 2*Math.PI;
function noise(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

export function synthCue(cue: Cue, rate: number, variant = 0) {
  const count = Math.round(rate * lengths[cue]);
  const data = new Float32Array(count);
  const rand = noise(8723 + 739 * variant + 43*count);
  const radio = frequencies[cue as Radio];
  let bass = 0, mid = 0, air = 0;
  for (let i=0; i<count; i++) {
    const t = i/rate, w = rand();
    bass += (w-bass) * Math.min(1, 770/rate);
    mid += (w-mid) * Math.min(1, 5300/rate);
    air += (w-air) * Math.min(1, 20500/rate);
    const band = air - mid;
    let v: number;
    if (radio) {
      // Radio key, a little squelch, then the acknowledgement and release.
      const [a,b,gap] = radio, s = t-gap;
      const tone = (f: number, age: number) => age < 0 ? 0 : Math.min(1,age*480)*Math.exp(-age*48)*Math.sin(tau*f*age);
      const click = Math.exp(-t*255) + .57*Math.exp(-Math.abs(t-lengths[cue]+.031)*220);
      v = .27*(tone(a,t) + tone(b,s)) + band*(.78*click + .092*Math.exp(-t*18));
    } else if (cue === 'pass') {
      // Short pressure snap with a descending, noisy tail as it passes.
      const sweep = 2140*t - 5500*t*t;
      const snap = Math.exp(-Math.abs(t-.026)*300);
      v = (w*.74 + mid)*snap + (.71*band + .19*mid + .067*Math.sin(tau*sweep)) *
        Math.exp(-Math.abs(t-.043)*37);
    } else if (cue === 'gear') {
      const knock = Math.exp(-Math.abs(t-.019)*185) + .55*Math.exp(-Math.abs(t-.068)*123);
      v = (.5*band + .26*Math.sin(tau*1360*t) + .16*Math.sin(tau*2123*t)) * knock +
        .37*mid*Math.exp(-Math.abs(t-.051)*29);
    } else if (cue === 'motor') {
      const cycle = 34*t + .038*Math.sin(tau*2.5*t);
      const diesel = Math.sin(tau*cycle) + .52*Math.sin(2*tau*cycle) + .36*Math.sin(4*tau*cycle);
      v = diesel*(.27 + .05*Math.sin(tau*8*t)) + .44*bass + .135*mid*Math.max(0, Math.sin(tau*17*t))**5;
    } else if (cue === 'boot' || cue === 'dirt' || cue === 'tread') {
      const grit = Math.exp(-Math.abs(t-.034)*65) + .5*Math.exp(-Math.abs(t-.099)*83);
      v = (cue !== 'dirt' ? .34*Math.sin(tau*(127*t-194*t*t)) : 0)*Math.exp(-39*t) +
        (.7*mid+.32*band)*grit + w*.34*Math.exp(-210*t);
      if (cue === 'tread') v += (.28*Math.sin(tau*387*t) + .13*Math.sin(tau*863*t))*Math.exp(-25*t);
    } else if (cue === 'raise') {
      v = (.12*Math.sin(tau*(212*t+126*t*t)) + .29*mid + .07*band)*Math.sin(Math.PI*t/.46);
    } else if (cue === 'ramp' || cue === 'latch' || cue === 'impact') {
      const hydraulic = cue === 'ramp', steel = cue === 'impact';
      const strike = Math.exp(-t*44) + (steel ? 0 : Math.exp(-Math.abs(t-(hydraulic ? .46 : .058))*96));
      const ring = Math.sin(tau*188*t) + .58*Math.sin(tau*357*t) + .35*Math.sin(tau*733*t);
      v = (.31*ring + 1.2*mid + .54*band)*strike;
      if (hydraulic) v += (.13*Math.sin(tau*(326*t-103*t*t))+.24*mid+.06*band)*Math.sin(Math.PI*t/.54);
      if (steel) v += .28*Math.sin(tau*(2480*t-720*t*t))*Math.exp(-23*t);
    } else {
      const blast = cue === 'blast', rifle = cue === 'light', tank = cue === 'heavy';
      const hz = (rifle ? 129 : tank ? 54 : blast ? 39 : 89) + variant*2;
      const decay = rifle ? 24 : tank ? 7.8 : blast ? 4.9 : 14;
      const crack = (w*.77 + air*.61) * Math.exp(-t*(blast ? 49 : 146));
      const boom = Math.sin(tau*(hz*t + (rifle ? 1.4 : 2.4)*(1-Math.exp(-t*47))));
      const body = (.56*boom*Math.exp(-decay*t) + 4.9*bass + 1.05*mid)*Math.exp(-t*decay);
      const gas = (air*.48 + mid*.55)*Math.exp(-t*decay*1.95);
      const clack = rifle ? band*.57*Math.exp(-Math.abs(t-.073)*145) : 0;
      v = Math.tanh(crack + body + gas + clack);
    }
    const edge = Math.min(1,t*(cue === 'motor' ? 45 : 3200),(count-1-i)/rate*66);
    data[i] = edge ? Math.max(-1, Math.min(1, v*edge)) : 0;
  }
  return data;
}

/** Two stereo impulse responses shared by every weapon. Hard surfaces
 * return sharp early taps, open ground gives a later, more diffuse tail. */
export function reflections(rate: number, urban: boolean, channel: number) {
  const rand = noise((urban ? 5119 : 6307) + channel * 113);
  const result = new Float32Array(Math.round(rate*(urban ? 1.36 : 1.92)));
  const taps = urban ? [.034,.063,.109,.147,.219,.31] : [.122,.208,.331,.427,.58];
  const onset = taps[0];
  let smooth = 0;
  for (let i=Math.floor(onset*rate); i<result.length; i++) {
    const t = i/rate-onset;
    smooth += (rand()-smooth)*Math.min(1,(urban ? 14400 : 5400)/rate);
    result[i] = smooth*Math.min(1,t*28)*Math.exp(-t*(urban ? 4.9 : 3.4))*(urban ? .105 : .075)*Math.sqrt(48000/rate);
  }
  taps.forEach((tap,k) => {
    const start = Math.round((tap + channel * (k%2 ? -.007 : .009))*rate);
    const strength = (urban ? 1 : .75)*Math.exp(-k*.35)*(k%2 === channel ? 1 : .56);
    for (let j=0; j<rate*.025; j++) {
      result[start+j] += (j===0 ? 1 : rand()*.105) * strength * Math.exp(-j/rate*250);
    }
  });
  return result;
}
