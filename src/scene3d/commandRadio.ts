import { voicesEnabled } from './audioPreference';
import { speech } from './commandVoices';

/** The short UI confirmation always works, including while the compressed
 * voice sprite is loading, offline, or if MP3 decoding is unavailable. */
export function commandRadio(ctx:AudioContext, master:GainNode) {
  const request = new AbortController();
  const channel=ctx.createGain();
  channel.connect(master);
  let clip:AudioBuffer | undefined;
  let playing:AudioBufferSourceNode | undefined;
  let busyUntil = -1, lastOrder = -1, lastSelect = -3;
  const counts = new Map<keyof typeof speech,number>();
  void fetch(import.meta.env.BASE_URL+'assets/audio/command-net.mp3',{signal:request.signal})
    .then(r=>r.ok ? r.arrayBuffer() : Promise.reject())
    .then(data=>ctx.decodeAudioData(data))
    .then(b=>{ if (!request.signal.aborted) clip=b; })
    .catch(()=>{ /* The procedural radio is still available. */ });
  return {
    volume() {
      channel.gain.setTargetAtTime(voicesEnabled()?1:0,ctx.currentTime,.009);
    },
    say(cue:keyof typeof speech) {
      if (!clip || !voicesEnabled()) return;
      const now=ctx.currentTime, selection=cue==='select'||cue==='group';
      // Selection never talks over orders. A new order can cut short a
      // selection, without stacking acknowledgements for repeated clicks.
      if (selection ? now<busyUntil || now-lastSelect<1.6 : now-lastOrder<.59) return;
      if (selection) lastSelect=now;
      else lastOrder=now;
      if (playing && now<busyUntil) playing.stop(now+.018);
      const list=speech[cue];
      const index=counts.get(cue) ?? 0;
      counts.set(cue,(index+1)%list.length);
      const [offset,length]=list[index];
      const src=ctx.createBufferSource(), gain=ctx.createGain();
      const start=now+.068;
      gain.gain.value=.56;
      gain.gain.setValueAtTime(.56,start+length-.023);
      gain.gain.linearRampToValueAtTime(0,start+length);
      src.buffer=clip;
      src.connect(gain).connect(channel);
      src.start(start,offset,length);
      busyUntil=start+length+.09;
      playing=src;
    },
    dispose() { request.abort(); channel.disconnect(); },
  };
}
