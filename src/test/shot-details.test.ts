import { describe, expect, it } from 'vitest';
import { CELL_SIZE, UNIT_STATS } from '../game/constants';
import type { GameState, Projectile } from '../game/types';
import { createUnit } from '../game/units';
import { FxDirector, makeTracerBuffers } from '../scene3d/combatFx';
import { firingPose, magazineMotion, muzzleSamples, reloadProgress } from '../scene3d/infantryAction';
import { armourContact, MAX_BRASS, MAX_MARKS, ShotDebris, wallContact } from '../scene3d/shotDetails';
import { speech } from '../scene3d/commandVoices';
import { lengths } from '../scene3d/soundBank';
import { isRecording, micMix } from '../scene3d/fieldAudio';
import { takes, type Recording } from '../scene3d/fieldTakes';
import { readFileSync } from 'node:fs';
import { toggleVoices, voicesEnabled } from '../scene3d/audioPreference';

const point=(x:number,y:number)=>({x:x*CELL_SIZE,y:y*CELL_SIZE});
const shot=(values: Partial<Projectile>={}):Projectile=>({
  shooter:'infantry',team:'player',targetType:'apc',targetFacing:0,
  from:point(1,2.5),to:point(3.5,2.5),life:.2,timer:.2,hit:true,crit:false,...values,
});
const battle=(p:Projectile) => ({
  projectiles:[p],units:[],explosions:[],wreckage:[],terrain:Array.from({length:6},()=>Array(6)),
}) as GameState;
const cam={x:1,y:.3,z:2.5};
const ground=()=>.025;

describe('close infantry details',()=>{
  it('respects moving, pinned and ramp priorities and uses combat time for the magazine',()=>{
    const u=createUnit('infantry','player',32,80);
    u.inCover=true;
    expect(firingPose(u,false)).toBe('kneel');
    u.prone=true;
    expect(firingPose(u,false)).toBe('prone');
    expect(firingPose(u,true)).toBe('stand');
    expect(reloadProgress(u)).toBe(-1);
    u.reloadTimer=UNIT_STATS.infantry.reloadTime*.51;
    expect(magazineMotion(reloadProgress(u)).visible).toBe(false);
    u.reloadTimer=UNIT_STATS.infantry.reloadTime*.25;
    expect(magazineMotion(reloadProgress(u)).y).toBeCloseTo(0);
    u.transfer={direction:'out'} as typeof u.transfer;
    expect(reloadProgress(u)).toBe(-1);
    expect(firingPose(u,false)).toBe('stand');
  });
  it('records the real barrel and ejection port once, including while paused',()=>{
    const unit=createUnit('infantry','player',32,80);
    const p=shot({shooterId:unit.id,firedAt:7});
    const state=battle(p), fx=new FxDirector(ground), out=makeTracerBuffers(8);
    state.units.push(unit);
    muzzleSamples.set(unit,{at:7,muzzle:{x:1.04,y:.11,z:2.51},port:{x:1.013,y:.11,z:2.5}});
    fx.sync(state,.05);
    const brass=fx.debris.brass;
    expect(brass).toHaveLength(1);
    expect(brass[0].x).toBeCloseTo(1.013);
    muzzleSamples.delete(unit);
    fx.sync(state,0);
    expect(brass[0].age).toBe(0);
    fx.tracers(state,out,cam);
    expect(out.tail[0]).toBeCloseTo(1.04);
    expect(out.tail[1]).toBeCloseTo(.11);
    state.projectiles=[];
    for (let i=0;i<60;i++) fx.sync(state,.05);
    expect(brass[0].rest).toBe(true);
    expect(brass[0].y).toBeCloseTo(.02582,5);
    fx.sync(state,5);
    expect(brass).toHaveLength(0);
  });
  it('does not disclose hidden shots or leave brass outside the view',()=>{
    const unit=createUnit('infantry','enemy',32,80);
    const state=battle(shot({team:'enemy',shooterId:unit.id}));
    state.units.push(unit);
    const fx=new FxDirector(ground);
    fx.sync(state,.04);
    expect(fx.tracers(state,makeTracerBuffers(8),cam)).toBe(0);
    expect(fx.debris.brass).toHaveLength(0);
    fx.sync(battle(shot()),.04,()=>false);
    expect(fx.debris.brass).toHaveLength(0);
  });
  it('reflects oblique glints away from the hull only once, without secondary projectiles',()=>{
    const p=shot({from:point(1,.5)}), snapshot=structuredClone(p);
    expect(armourContact(shot())?.bounce).toBe(false);
    expect(armourContact({...p,crit:true})?.bounce).toBe(false);
    expect(armourContact({...p,hit:false})).toBeNull();
    const face=armourContact(p)!;
    expect(face.bounce).toBe(true);
    expect(face.z).toBeCloseTo(2.5-.093,5);
    expect(face.rx*face.nx+face.rz*face.nz).toBeGreaterThan(0);
    const state=battle(p), fx=new FxDirector(ground);
    fx.sync(state,.05); state.projectiles=[]; fx.sync(state,.15); fx.sync(state,0);
    expect(fx.debris.sparks).toHaveLength(1);
    expect(fx.tracers(state,makeTracerBuffers(4),cam)).toBe(1);
    expect(state.projectiles).toHaveLength(0);
    expect(p).toEqual(snapshot);
    fx.sync(state,.18);
    expect(fx.debris.sparks).toHaveLength(0);
  });
  it('matches a rotated facade with a plot offset and skips hits, parallel misses and exits',()=>{
    const p=shot({hit:false}), state=battle(p);
    state.terrain[2][3]={type:'urban',propAngle:Math.PI/2,buildingKind:'block',buildingOffset:[.03,0]} as GameState['terrain'][number][number];
    const hit=wallContact(state.terrain,p)!;
    expect(hit.x).toBeCloseTo(3.53+(1.97-11.6/2)/16);
    expect(hit.nx).toBeCloseTo(-1);
    expect(wallContact(state.terrain,shot())).toBeNull();
    expect(wallContact(state.terrain,{...p,from:point(3.6,2.5),to:p.from})).toBeNull();
    expect(wallContact(state.terrain,{...p,from:point(1,3.2),to:point(3.5,3.2)})).toBeNull();
    const fx=new FxDirector(ground);
    fx.sync(state,.01);p.timer=.04;fx.sync(state,.16);fx.sync(state,0);
    expect(fx.debris.marks).toHaveLength(1);
    fx.sync(battle(shot()),0);
    expect(fx.debris.marks).toHaveLength(0);
    expect(fx.debris.brass).toHaveLength(1);
  });
  it('caps the number of retained details in a sustained firefight',()=>{
    const debris=new ShotDebris();
    for(let i=0;i<500;i++){
      debris.eject(cam,1,0,()=>.5);
      debris.mark({x:i,z:2,nx:-1,nz:0,distance:1},.08,()=>.5);
    }
    expect(debris.brass).toHaveLength(MAX_BRASS);
    expect(debris.marks).toHaveLength(MAX_MARKS);
    debris.clear();
    expect(debris.brass.length+debris.marks.length).toBe(0);
  });
  it.each(Object.keys(takes) as Recording[])('uses individual field takes for %s without a synth layer',cue=>{
    expect(isRecording(cue)).toBe(true);
    expect(cue in lengths).toBe(false);
    for(const [offset,duration] of takes[cue]){
      expect(offset).toBeGreaterThan(0);
      expect(duration).toBeGreaterThan(.15);
    }
  });
  it('ships a separated audio bank, with both mic perspectives for every rifle take',()=>{
    const bytes=readFileSync('public/assets/audio/field-recordings.mp3');
    expect(bytes.byteLength).toBeGreaterThan(100000);
    let end=0;
    for(const [offset,length] of Object.values(takes).flat()){
      expect(offset-end).toBeGreaterThan(.08);
      end=offset+length;
    }
    expect(takes.lightField.length).toBe(takes.light.length);
    expect(takes.akField.length).toBe(takes.ak.length);
    expect(micMix(.5,.4).close).toBeGreaterThan(micMix(9,5).close);
    expect(micMix(20,1).close).toBe(0);
    expect(micMix(8,12).field).toBeGreaterThan(micMix(8,.4).field);
  });
  it('keeps each spoken command in its own time slot',()=>{
    let end=0;
    for(const variants of Object.values(speech)){
      expect(variants.length).toBe(3);
      for(const [offset,duration] of variants){
        expect(offset).toBeGreaterThan(end+.06);
        expect(duration).toBeGreaterThan(.3);
        end=offset+duration;
      }
    }
    const before=voicesEnabled();
    toggleVoices(); expect(voicesEnabled()).toBe(!before);
    toggleVoices(); expect(voicesEnabled()).toBe(before);
  });
});
