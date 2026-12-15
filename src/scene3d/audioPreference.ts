import { useSyncExternalStore } from 'react';

const key = 'combatZone.muted';
const listeners = new Set<() => void>();
let muted = false;
try { muted = localStorage.getItem(key) === '1'; } catch { /* Storage is optional. */ }

export function toggleMute() {
  muted = !muted;
  try { localStorage.setItem(key, muted ? '1' : '0'); } catch { /* Session only. */ }
  for (const listener of listeners) listener();
}
export const isMuted = () => muted;
export function subscribeAudio(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useMuted() {
  return useSyncExternalStore(subscribeAudio, isMuted, isMuted);
}
