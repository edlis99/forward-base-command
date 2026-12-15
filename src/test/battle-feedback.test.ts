import { describe, expect, it } from 'vitest';
import { CELL_SIZE } from '../game/constants';
import { createUnit } from '../game/units';
import { adjustSelectedCount, selectUnits } from '../game/selection';
import type { GameState } from '../game/types';
import { forcePanelHeight } from '../components/forceLayout';
import { createMarkerLayer } from '../scene3d/CommandMarkers';
import { spatialMix, synthCue } from '../scene3d/battleAudio';
import { FxDirector } from '../scene3d/combatFx';
import { makeBuffers } from '../scene3d/combatParticles';

const mock = (values: Partial<GameState>) => ({
  units: [], commandMarkers: [], commandPreview: null, previewSelected: new Set<string>(), selectionRoster: [],
  projectiles: [], explosions: [], wreckage: [], ...values,
}) as GameState;

describe('battle feedback', () => {
  it('keeps the original roster while filtering, then frees the view on deselection and death', () => {
    const unit = createUnit('tank', 'player', 40, 100);
    const state = mock({units: [unit]});
    expect(forcePanelHeight(state)).toBe(48);
    selectUnits(state, [unit.id]);
    adjustSelectedCount(state, 'tank', -1);
    expect(unit.selected).toBe(false);
    expect(forcePanelHeight(state)).toBe(182);
    selectUnits(state, []);
    expect(forcePanelHeight(state)).toBe(48);
    selectUnits(state, [unit.id]);
    unit.alive = false;
    expect(forcePanelHeight(state)).toBe(48);
  });

  it('uses the same marker objects for consecutive commands and ignores AI orders', () => {
    const layer = createMarkerLayer();
    const marker = { pos: {x: 400, y: 430}, timer: .6, max: .6, type: 'move', team: 'player' } as const;
    const state = mock({commandMarkers: [{...marker,team: 'enemy'}]});
    layer.update(state);
    expect(layer.group.children.some(c => c.visible)).toBe(false);
    state.commandMarkers.push(marker);
    layer.update(state);
    const children = [...layer.group.children];
    expect(children.filter(c => c.visible)).toHaveLength(2);
    for (let n = 0; n < 100; n++) {
      state.commandMarkers = [{...marker,timer: .6 - .005 * n}];
      layer.update(state);
      expect(layer.group.children.every((c, i) => c === children[i])).toBe(true);
    }
    state.commandMarkers = [];
    layer.update(state);
    expect(children.every(c => !c.visible)).toBe(true);
    layer.dispose();
  });

  it('pans with the camera, with quieter and softer distant sounds', () => {
    const near = spatialMix(12, 0, 1, 0), far = spatialMix(55, 0, 1, 0);
    expect(near.pan).toBeGreaterThan(0);
    expect(spatialMix(12, 0, -1, 0).pan).toBe(-near.pan);
    expect(spatialMix(12, 0, 0, 1).pan).toBe(0);
    expect(far.gain).toBeLessThan(near.gain);
    expect(far.cutoff).toBeLessThan(near.cutoff);
    expect(far.delay).toBeGreaterThan(near.delay);
  });

  it.each(['command', 'light', 'heavy', 'blast', 'motor'] as const)('builds a bounded, audible %s cue', cue => {
    const samples = synthCue(cue, 48000);
    expect(samples.every(v => Number.isFinite(v) && Math.abs(v) <= 1)).toBe(true);
    expect(samples.some(v => Math.abs(v) > .05)).toBe(true);
    expect(samples[0]).toBe(0);
    expect(Math.abs(samples[samples.length - 1])).toBeLessThan(.02);
  });

  it('shows a short flash even if the frame took longer than its lifetime', () => {
    const d = new FxDirector(() => 0);
    const state = mock({projectiles: [{team:'player', shooter:'infantry', hit:true, crit:false, timer:.15,
      from: {x:160, y:160}, to: {x:240, y:160}}]});
    d.sync(state, .15);
    const out = makeBuffers(12), eye = {x: 5, y: 5, z: 5};
    expect(d.fill('fire',out,eye)).toBeGreaterThan(0);
    expect(out.color[3]).toBeGreaterThan(.5);
    d.sync(state, .08);
    expect(d.fill('fire',out,eye)).toBe(0);
  });

  it('raises dust only after actual movement on dry ground in sight', () => {
    const d = new FxDirector(() => 0);
    const u = createUnit('tank','enemy',.11 * CELL_SIZE,.3 * CELL_SIZE);
    u.spottedByEnemy = false;
    const state = mock({units:[u], terrain:[[{type:'open'}]] as GameState['terrain']});
    const move = () => { u.pos.x += .12 * CELL_SIZE; d.sync(state,.05); };
    move(); move();
    u.spottedByEnemy = true;
    move();
    d.sync(state, 0);
    expect(d.pool.count).toBe(0);
    move();
    expect(d.pool.count).toBe(1);
    state.terrain[0][0].type = 'water';
    move();
    expect(d.pool.count).toBe(1);
    state.terrain[0][0].type = 'open';
    d.sync(state, .05, () => false);
    move();
    expect(d.pool.count).toBe(1);
  });
});
