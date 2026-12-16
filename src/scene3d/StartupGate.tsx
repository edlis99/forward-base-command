import { useEffect, useRef } from 'react';
import { useFrame, useStore } from '@react-three/fiber';

/** The longest the first frame waits for the shaders to link, if the browser never says they are done. */
const LINK_WAIT_MS = 8000;
/** Frames drawn before the scene calls itself ready: the first ones are the slowest. */
const READY_AFTER_FRAMES = 3;

/**
 * Starts the scene in two steps. The canvas is made with its render loop off; once the scene has mounted, every
 * shader program is built in parallel (three's compileAsync, which uses KHR_parallel_shader_compile where the
 * browser has it) while the loading screen is still up, and only then does `onLinked` start the loop. Without this
 * each of the first frames stalls on the programs it meets for the first time: seconds in all, on a slow driver,
 * with the page frozen. `onReady` lifts the loading screen once a few frames are on the canvas.
 */
export default function StartupGate({ onLinked, onReady }: { onLinked: () => void; onReady?: () => void }) {
  const store = useStore();
  const frames = useRef(0);
  const linked = useRef(onLinked), ready = useRef(onReady);
  linked.current = onLinked; ready.current = onReady;
  useEffect(() => {
    let live = true;
    // A moment for the scene's first mount to settle, so that it is the whole scene that gets compiled.
    const wait = setTimeout(() => {
      const { gl, scene, camera } = store.getState();
      let built: Promise<unknown> = Promise.resolve();
      try { if (typeof gl.compileAsync === 'function') built = gl.compileAsync(scene, camera); }
      catch { /* the first frames build their own programs instead */ }
      const giveUp = new Promise(resolve => setTimeout(resolve, LINK_WAIT_MS));
      Promise.race([built, giveUp]).catch(() => undefined).then(() => { if (live) linked.current(); });
    }, 100);
    return () => { live = false; clearTimeout(wait); };
  }, [store]);
  useFrame(({ gl }) => {
    if (frames.current >= READY_AFTER_FRAMES || !(Number(gl.domElement.dataset.terrainSections) > 0)) return;
    if (++frames.current === READY_AFTER_FRAMES) ready.current?.();
  });
  return null;
}
