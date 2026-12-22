import { takes, type Recording } from './fieldTakes';
import type { Cue } from './soundBank';

let download: Promise<ArrayBuffer> | undefined;
function fetchTakes() {
  if (!download) {
    download = fetch(import.meta.env.BASE_URL+'assets/audio/field-recordings.mp3')
      .then(response => {
        if (!response.ok) throw new Error('Cannot load field recordings');
        return response.arrayBuffer();
      }).catch(err => { download=undefined; throw err; });
  }
  return download;
}

// Download during map setup. Creating the live context still waits for a user gesture.
export function warmFieldAudio() {
  void fetchTakes().catch(()=>{ /* The first gesture retries the download. */ });
}

export type BattleCue = Cue | Recording;
export function isRecording(cue:BattleCue): cue is Recording {
  return Object.prototype.hasOwnProperty.call(takes,cue);
}

/** Mic weights vary continuously with horizontal distance and zoom. At
 * close range the field mic supplies the outdoor return behind the crack. */
export function micMix(range:number, height:number) {
  const d=Math.hypot(range,height*.54);
  const x=Math.min(1,Math.max(0,(d-1.6)/17));
  const blend=x*x*(3-2*x);
  return {close:.94*(1-blend), field:.41+.59*blend};
}

export function fieldAudio(ctx:AudioContext) {
  let clip:AudioBuffer | undefined;
  let disposed=false;
  const counts=new Map<Recording,number>();
  // decodeAudioData consumes the supplied ArrayBuffer. Retain the original
  // compressed bytes for restarting a mission.
  const ready=fetchTakes().then(bytes=>ctx.decodeAudioData(bytes.slice(0)))
    .then(decoded=>{
      if (!disposed) clip=decoded;
      return true;
    }).catch(err=>{
      if (!disposed) console.warn('Field recordings unavailable',err);
      return false;
    });
  const play=(cue:Recording, output:AudioNode, at:number, range:number, height:number)=>{
    const selected=counts.get(cue) ?? 0;
    counts.set(cue,(selected+1)%takes[cue].length);
    // Keep the paired microphones at the same speed. Do not bend the pitch
    // of a long echo when game speed changes.
    const rate=.985+.03*Math.random();
    function start() {
      if (!clip || disposed || ctx.currentTime-at>.2) return;
      function mic(name:Recording,gain:number,offset=0) {
        if (gain<.01 || !clip) return;
        const [from,length]=takes[name][selected];
        const src=ctx.createBufferSource(), level=ctx.createGain();
        src.buffer=clip;
        src.playbackRate.value=rate;
        level.gain.value=gain;
        src.connect(level).connect(output);
        src.start(Math.max(at,ctx.currentTime)+offset,from,length);
      }
      if (cue==='light' || cue==='ak') {
        const {close,field}=micMix(range,height);
        mic(cue,close);
        mic(cue==='light'?'lightField':'akField',field,.014*close);
      } else mic(cue,1);
    }
    if (clip) start();
    else void ready.then(start);
  };
  return {play,ready,dispose(){ disposed=true;clip=undefined; }};
}
