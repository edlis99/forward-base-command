import { useSyncExternalStore } from 'react';

/**
 * How closely the view looks at the land, for the levels of detail that only matter at a distance.
 *
 * Zoomed far out a cell of ground is a few pixels across and a tree is a speck: the hundreds of triangles of a
 * tree's branches and leaf cards cannot be seen, only paid for (and drawn twice, for the sun's shadow), and the
 * fine leaf cutouts shimmer into noise. From `DIST_ENTER` pixels a cell down, the map's trees are drawn as light,
 * closed crowns by one layer for the whole map (DistForest.tsx), and the bushes drop to a few triangles.
 */
export const CAMERA_FOV = 50;
/** The camera's distance to the point it looks at, over its height above that point (fallback for the classic view). */
const DISTANCE_PER_HEIGHT = 1.19;
/** Pixels (across the view) one cell of ground measures at the point the camera looks at. */
export function pixelsPerCell(cameraHeight: number, viewportHeight: number, fovDeg = CAMERA_FOV,
  distance = Math.max(1, cameraHeight) * DISTANCE_PER_HEIGHT): number {
  return viewportHeight / (2 * Math.tan(fovDeg * Math.PI / 360) * distance);
}

/** The far levels start below this many pixels a cell, and end again above `DIST_LEAVE` (so the line is not flickered across). */
export const DIST_ENTER = 9;
export const DIST_LEAVE = 11;
export function nextDistMode(was: boolean, pixels: number): boolean {
  return was ? pixels < DIST_LEAVE : pixels < DIST_ENTER;
}

/** Hysteresis prevents rebuilding the rigs while hovering near the transition. */
export function nextCloseMode(current: boolean, pixels: number) {
  // Below 72 pixels per cell a soldier is still only eight pixels tall.
  return current ? pixels >= 50 : pixels > 72;
}

const state = { close: false, dist: false, pixels: 99, forestReady: false };
const listeners = new Set<() => void>();
/** `?dist=on` or `?dist=off` in the page's address holds the far levels on or off (for looking at them side by side). */
const forced = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('dist');

/** Called every frame with where the camera is; tells the layers that follow the far levels when the mode changes. */
export function updateViewLod(cameraHeight: number, viewportHeight: number, fov?: number, distance?: number) {
  state.pixels = pixelsPerCell(cameraHeight, viewportHeight, fov, distance);
  const next = forced === 'on' ? true : forced === 'off' ? false : nextDistMode(state.dist, state.pixels);
  const close = nextCloseMode(state.close, state.pixels);
  if (next === state.dist && close === state.close) return;
  state.close = close;
  state.dist = next;
  listeners.forEach(listener => listener());
}
export function resetViewLod() {
  state.close = false; state.dist = false; state.pixels = 99; state.forestReady = false;
  listeners.forEach(listener => listener());
}
/** The far forest says when it is laid out: the sections' own trees keep showing until it is. */
export function setDistForestReady(ready: boolean) {
  if (state.forestReady === ready) return;
  state.forestReady = ready;
  listeners.forEach(listener => listener());
}
const getCloseMode = () => state.close;
export function useCloseMode() {
  return useSyncExternalStore(subscribeViewLod, getCloseMode, getCloseMode);
}
export const getDistMode = () => state.dist;
export const getDistForest = () => state.dist && state.forestReady;
export const getPixelsPerCell = () => state.pixels;
export function subscribeViewLod(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Whether the view is far enough out for the far levels of detail. */
export function useDistMode(): boolean {
  return useSyncExternalStore(subscribeViewLod, getDistMode, getDistMode);
}
/** Whether the far forest is the one drawing the trees (the view is far out, and it is ready). */
export function useDistForest(): boolean {
  return useSyncExternalStore(subscribeViewLod, getDistForest, getDistForest);
}
