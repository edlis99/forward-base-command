import { HATCH } from '../game/rampGeometry';
import { CELL_SIZE } from '../game/constants';
import type { GameState, Projectile, TerrainCell } from '../game/types';
import type { GroundAt } from './combatParticles';
import type { Muzzle } from './infantryAction';
import { dimensions } from './streetBuildings';
import { brickPlan, cottagePlan, crossHouse, METRE, utilityPlan } from './villagePlans';

const S = CELL_SIZE;
type Face = { x:number; z:number; nx:number; nz:number; distance:number };

// Intersect the actual segment with the near face in a rotated local frame.
// A shot originating inside a box must not leave a mark on the far wall.
function entry(p: Projectile, x:number, z:number, yaw:number, halfX:number, halfZ:number): Face | null {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const ax = p.from.x/S - x, az = p.from.y/S - z;
  const dx = (p.to.x-p.from.x)/S, dz = (p.to.y-p.from.y)/S;
  let near = 0, far = 1, nx = 0, nz = 0;
  function slab(a:number, d:number, radius:number, u:number, v:number) {
    if (Math.abs(d)<1e-8) return Math.abs(a)<=radius;
    const sign = -Math.sign(d), start = (sign*radius-a)/d;
    if (start>near) { near=start; nx=sign*u; nz=sign*v; }
    far=Math.min(far,(-sign*radius-a)/d);
    return near<=far;
  }
  if (!slab(c*ax+s*az,c*dx+s*dz,halfX,c,s) ||
      !slab(-s*ax+c*az,-s*dx+c*dz,halfZ,-s,c) || !near) return null;
  return {x:p.from.x/S + dx*near, z:p.from.y/S + dz*near, nx,nz,distance:near*Math.hypot(dx,dz)};
}

/** Visual hit on the near armour plate. Never launches a second damaging shot. */
export function armourContact(p:Projectile) {
  if (!p.hit || p.targetFacing == null || (p.targetType !== 'apc' && p.targetType !== 'tank')) return null;
  const tank = p.targetType === 'tank';
  // Use the same asymmetric hull extents as the dismount cover test.
  const rear = tank ? -.24 : -HATCH+.002, front = tank ? .12 : .234;
  const centre = (rear+front)/2;
  const face = entry(p,p.to.x/S+centre*Math.cos(p.targetFacing),p.to.y/S+centre*Math.sin(p.targetFacing),
    p.targetFacing,(front-rear)/2,tank ? .112 : .093);
  if (!face) return null;
  const dx=p.to.x-p.from.x, dz=p.to.y-p.from.y, len=Math.hypot(dx,dz);
  const dot = (dx*face.nx+dz*face.nz)/len;
  const bounce = !p.crit && p.shooter !== 'tank' && Math.abs(dot)<.86;
  return {...face, bounce, rx:dx/len-2*dot*face.nx, rz:dz/len-2*dot*face.nz};
}

function building(cell:TerrainCell, x:number, z:number) {
  if (cell.estate) {
    const {width:W,depth:D}=dimensions(cell.estate);
    return {W,D,zc:0};
  }
  const corner = crossHouse(cell,x,z);
  if (corner) return corner;
  switch (cell.buildingKind) {
    case 'brick': return brickPlan(x,z,!!cell.settlementId);
    case 'block': return {W:14.4,D:11.6,zc:-1.97};
    case 'civic': return {W:14.6,D:11.2,zc:-1.85};
    case 'church': return {W:9.2,D:13.6,zc:-2.6};
    case 'barn': case 'workshop': return utilityPlan(cell.buildingKind==='barn',x,z);
    default: return cottagePlan(x,z,!!cell.settlementId);
  }
}

/** Scatter near a missed ground target can hit the neighbouring facade.
 * Do not change visibility, cover, projectile state or hits resolved by combat. */
export function wallContact(terrain: GameState['terrain'],p:Projectile) {
  if (p.hit || !terrain || p.shooter !== 'infantry' || p.targetType==='helicopter') return null;
  const tx=Math.floor(p.to.x/S), tz=Math.floor(p.to.y/S);
  let nearest:Face|null=null;
  for (let z=tz-2;z<=tz+2;z++) for (let x=tx-2;x<=tx+2;x++) {
    const cell=terrain[z]?.[x];
    if (cell?.type!=='urban') continue;
    const yaw=cell.propAngle??0, {W,D,zc}=building(cell,x,z);
    const cx=cell.estate?.cx ?? x+.5+(cell.buildingOffset?.[0]??0);
    const cz=cell.estate?.cz ?? z+.5+(cell.buildingOffset?.[1]??0);
    const hit=entry(p,cx-Math.sin(yaw)*zc*METRE,cz+Math.cos(yaw)*zc*METRE,yaw,W*METRE/2,D*METRE/2);
    if (hit && (!nearest || hit.distance<nearest.distance)) nearest=hit;
  }
  return nearest;
}

export const MAX_BRASS = 80, MAX_MARKS = 192;
export type WallMark = Muzzle & { yaw:number; spin:number; size:number };
type Case = Muzzle & { vx:number; vy:number; vz:number; spin:number; angle:number; age:number; rest:boolean };
type Spark = Muzzle & { dx:number; dz:number; age:number };
export class ShotDebris {
  brass: Case[] = [];
  marks: WallMark[] = [];
  sparks: Spark[] = [];
  clear() { this.brass.length=this.marks.length=this.sparks.length=0; }

  eject(port:Muzzle, dx:number,dz:number,rand:()=>number) {
    const speed=.105+rand()*.07, forward=rand()*.08-.055;
    if (this.brass.length>=MAX_BRASS) this.brass.shift();
    this.brass.push({x:port.x,y:port.y,z:port.z,vx:dx*forward-dz*speed,vz:dz*forward+dx*speed,
      vy:.079+rand()*.067,spin:33+rand()*28,angle:0,age:0,rest:false});
  }
  mark(wall:Face,y:number,rand:()=>number) {
    if (this.marks.length>=MAX_MARKS) this.marks.shift();
    this.marks.push({x:wall.x+wall.nx*.001,z:wall.z+wall.nz*.001,y,
      yaw:Math.atan2(wall.nx,wall.nz),spin:rand()*Math.PI*2,size:.0028+rand()*.0018});
  }
  reflect(face:NonNullable<ReturnType<typeof armourContact>>,y:number) {
    if (this.sparks.length>=32) this.sparks.shift();
    this.sparks.push({x:face.x,y,z:face.z,dx:face.rx,dz:face.rz,age:0});
  }
  step(dt:number, ground:GroundAt) {
    if (!(dt>0)) return;
    let n=0;
    for (const b of this.brass) {
      b.age+=dt;
      if (b.age>7) continue;
      this.brass[n++]=b;
      // Small, bounded integrations keep the bounce close to the ground
      // when the game clock runs at accelerated speed.
      for (let remaining=dt;remaining>0 && !b.rest;remaining-=1/60) {
        const t=Math.min(remaining,1/60);
        b.angle+=b.spin*t;
        b.x+=b.vx*t; b.z+=b.vz*t;
        b.y+=t*(b.vy-.306*t); b.vy-=.612*t;
        const limit=ground(b.x,b.z)+.00082;
        if (b.y>limit) continue;
        b.y=limit; b.vy*=-.32; b.vx*=.52; b.vz*=.52; b.spin*=.48;
        if (b.vy<.025) { b.rest=true; b.angle=Math.PI/2; }
      }
    }
    this.brass.length=n;
    n=0;
    for (const spark of this.sparks) if ((spark.age+=dt)<.175) this.sparks[n++]=spark;
    this.sparks.length=n;
  }
}
