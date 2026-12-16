const key = 'combatZone.graphics';

export function readGraphics() {
  try { return localStorage.getItem(key) !== 'standard'; }
  catch { return true; }
}
export function saveGraphics(high: boolean) {
  try { localStorage.setItem(key, high ? 'high' : 'standard'); }
  catch { /* The preset still works in this session when storage is disabled. */ }
}
