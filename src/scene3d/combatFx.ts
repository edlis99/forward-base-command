import { muzzleSamples } from './infantryAction';
import { armourContact, ShotDebris, wallContact } from './shotDetails';
import { CELL_SIZE } from '../game/constants';
import type { Unit, Explosion, GameState, Projectile, UnitType, Wreckage } from '../game/types';
import { ParticlePool, ParticleBuffers, GroundAt, Layer, WRECK_SMOKE, WreckFire, blast, burnWreck, impact, wallChips, muzzleFlash, vehicleDust, bootDust } from './combatParticles';

/**
 * Turns the game's battle state into effects. Each shot fired, each shell landing, each unit destroyed and each
 * burning wreck is noticed once as the scene draws, and spawns its particles into the pool (which carries them on
 * by itself, so smoke outlives the shot that made it). Tracers are drawn straight from the live projectiles.
 */
const S = CELL_SIZE;

/** Muzzle and aim-point heights above the ground (cells) by unit type. */
const MUZZLE_HEIGHT: Record<UnitType, number> = { infantry: 0.11, tank: 0.12, apc: 0.12, helicopter: 1.05 };
const AIM_HEIGHT: Record<UnitType, number> = { infantry: 0.08, tank: 0.09, apc: 0.08, helicopter: 1.05 };
const muzzleHeight = (type?: UnitType) => type ? MUZZLE_HEIGHT[type] : 0.12;
const aimHeight = (type?: UnitType) => type ? AIM_HEIGHT[type] : 0.08;
/** How far ahead of the shooter's centre the muzzle is (world units): a tank's long gun, a rifle held at the shoulder. */
const reachOf = (heavy: boolean, light: boolean) => heavy ? 18 : light ? 1.4 : 10;
/** How long a tracer round lives when the shot does not say (seconds). */
const defaultLife = (shooter?: UnitType) => shooter === 'tank' ? .4 : .2;

/** Fraction of its life at which a round reaches its target, and the bolt's tail catches up (it is gone just after). */
const TRAVEL = .7, TAIL_LAG = .2;

/** A tiny seeded generator, so a battle looks the same each time it is replayed (and tests can count on it). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface TracerBuffers {
  /** x, y, z of the tail and of the head of each bolt. */
  tail: Float32Array; head: Float32Array;
  /** Width in cells. */
  width: Float32Array;
  /** r, g, b, a. */
  color: Float32Array;
}
export const makeTracerBuffers = (capacity: number): TracerBuffers => ({
  tail: new Float32Array(capacity * 3), head: new Float32Array(capacity * 3), width: new Float32Array(capacity), color: new Float32Array(capacity * 4),
});

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const isHeavy = (p: Projectile, len: number) => p.shooter ? p.shooter === 'tank' : len > 135;

export class FxDirector {
  readonly pool: ParticlePool;
  readonly debris = new ShotDebris();
  private rnd: () => number;
  private state: GameState | null = null;
  private frame = 0;
  private tracks = new WeakMap<Unit, { x: number; z: number; side: number }>();
  private shots = new Map<Projectile, { arrived: boolean; stamp: number; path: ReturnType<FxDirector['path']> }>();
  private blasts = new WeakSet<Explosion>();
  private wrecks = new Map<Wreckage, WreckFire & { stamp: number }>();

  constructor(ground: GroundAt, readonly seed = 0x5eed, capacity = 900) {
    this.pool = new ParticlePool(capacity, ground);
    this.rnd = mulberry32(seed);
  }

  /** Sets the height sampler (the scene's terrain changes with the map). */
  setGround(ground: GroundAt) { this.pool.ground = ground; }

  /** Notices what is new in the battle this frame and moves the particles on by `step` game seconds (0 while paused). */
  sync(state: GameState, step: number, inView?: (x: number, z: number) => boolean) {
    if (state !== this.state) {
      // A new battle: nothing of the old one carries over.
      this.state = state; this.tracks = new WeakMap(); this.shots.clear(); this.debris.clear(); this.wrecks.clear(); this.blasts = new WeakSet(); this.pool.clear();
    }
    const frame = ++this.frame, pool = this.pool, rnd = this.rnd;
    // Age existing particles before spawning. A 60 ms flash must survive its first frame, even at 12 FPS.
    this.debris.step(step,pool.ground);
    pool.update(step);
    if (step > 0) this.dust(state, inView);

    for (const p of state.projectiles) {
      let rec = this.shots.get(p);
      if (!rec) {
        const path = this.path(state,p);
        rec = { arrived:false, stamp:frame, path };
        this.shots.set(p,rec);
        if (!path.hidden && (!inView || inView(path.fx,path.fz))) this.fire(p,path);
      }
      rec.stamp = frame;
      const life = p.life ?? defaultLife(p.shooter);
      if (!rec.arrived && 1 - p.timer / life >= TRAVEL) { rec.arrived = true; this.land(p,rec.path); }
    }
    // A round that left the list between two frames still lands.
    for (const [p, rec] of this.shots) {
      if (rec.stamp === frame) continue;
      if (!rec.arrived) this.land(p,rec.path);
      this.shots.delete(p);
    }

    for (const e of state.explosions) {
      if (this.blasts.has(e)) continue;
      this.blasts.add(e);
      blast(pool, rnd, { x: e.pos.x / S, z: e.pos.y / S, kind: e.kind ?? 'tank' });
    }

    for (const w of state.wreckage) {
      if (w.type === 'infantry') continue;
      let em = this.wrecks.get(w);
      if (!em) { em = { smoke: 0, fire: 0, stamp: frame }; this.wrecks.set(w, em); }
      em.stamp = frame;
      if (step > 0 && this.wreckShows(state, w)) burnWreck(pool, rnd, em, { x: w.pos.x / S, z: w.pos.y / S, age: Math.max(0, WRECK_SMOKE - w.timer), heli: w.type === 'helicopter' }, step);
    }
    for (const [w, em] of this.wrecks) if (em.stamp !== frame) this.wrecks.delete(w);

  }

  private dust(state: GameState, inView?: (x: number, z: number) => boolean) {
    for (const u of state.units) {
      const onFoot = u.type === 'infantry';
      if (onFoot) {
        if (!u.transfer || u.transfer.lift > 0) { this.tracks.delete(u); continue; }
      } else if (u.type !== 'tank' && u.type !== 'apc') continue;
      const x = u.pos.x / S, z = u.pos.y / S;
      if (!u.alive || u.insideOf || (u.team === 'enemy' && !u.spottedByEnemy) || (inView && !inView(x, z))) {
        this.tracks.delete(u);
        continue;
      }
      const last = this.tracks.get(u);
      if (!last) { this.tracks.set(u, {x, z, side: 1}); continue; }
      const dx = x - last.x, dz = z - last.z, d = Math.hypot(dx, dz);
      if (d < (onFoot ? .076 : .105)) continue;
      last.x = x; last.z = z;
      if (d > .7 || this.pool.count > this.pool.capacity * .67) continue;
      const cell = state.terrain?.[Math.floor(z)]?.[Math.floor(x)];
      if (!cell || cell.bridge || !['gravel', 'open', 'tall_grass', 'rubble'].includes(cell.type)) continue;
      last.side *= -1;
      if (onFoot) {
        if (cell.type === 'gravel' || cell.type === 'rubble') {
          bootDust(this.pool, this.rnd, x - (dx*.024 + dz*last.side*.009)/d, z - (dz*.024 - dx*last.side*.009)/d);
        }
        continue;
      }
      const px = x - (dx * .28 + dz * last.side * .1) / d;
      const pz = z - (dz * .28 - dx * last.side * .1) / d;
      vehicleDust(this.pool, this.rnd, px, pz, cell.type === 'gravel' || cell.type === 'rubble');
    }
  }

  /**
   * A wreck smokes only where its hulk is drawn: an enemy vehicle that was never spotted burns unseen, so its
   * smoke column does not give away what the fog hides (the model of a wreck follows the same rule).
   */
  private wreckShows(state: GameState, w: Wreckage) {
    if (w.team === 'player') return true;
    const dead = state.units.find(u => !u.alive && u.team === w.team && u.type === w.type && Math.abs(u.pos.x - w.pos.x) < 1 && Math.abs(u.pos.y - w.pos.y) < 1);
    return dead ? dead.spottedByEnemy : true;
  }

  // Snapshot endpoints once. Subsequent recoil or movement of the shooter
  // cannot bend a tracer already in flight.
  private path(state:GameState, p:Projectile) {
    const dx=p.to.x-p.from.x, dz=p.to.y-p.from.y, len=Math.hypot(dx,dz)||1;
    const heavy=isHeavy(p,len), light=p.shooter==='infantry', reach=reachOf(heavy,light);
    const unit = p.shooterId && state.units.find(u => u.id===p.shooterId);
    const sample = unit && light ? muzzleSamples.get(unit) : undefined;
    const gun = sample && sample.at===p.firedAt ? sample : null;
    const fx=gun?.muzzle.x ?? (p.from.x+dx/len*reach)/S;
    const fz=gun?.muzzle.z ?? (p.from.y+dz/len*reach)/S;
    const fy=gun?.muzzle.y ?? this.pool.ground(fx,fz)+(p.shooterHeight ?? muzzleHeight(p.shooter));
    const plate=armourContact(p), wall=wallContact(state.terrain,p);
    const tx=plate?.x ?? wall?.x ?? p.to.x/S, tz=plate?.z ?? wall?.z ?? p.to.y/S;
    const height=p.hit ? (p.targetHeight ?? aimHeight(p.targetType))+(p.targetLift??0)
      : wall ? Math.max(.028,(p.targetHeight??.08)+.022*Math.sin(dx*17+dz*3)) : .012;
    const ty=this.pool.ground(tx,tz)+(plate && p.targetType==='tank' ? .074 : height);
    const hidden=!!unit && unit.team==='enemy' && !unit.spottedByEnemy;
    return {fx,fy,fz,tx,ty,tz,hidden,plate,wall,heavy,light,dx:dx/len,dz:dz/len,port:gun?.port};
  }

  private fire(p:Projectile, path:ReturnType<FxDirector['path']>) {
    const {fx:x,fy:y,fz:z,dx,dz,heavy,light,port}=path;
    muzzleFlash(this.pool,this.rnd,{x,y,z,dx,dz,heavy,light,warm:p.team==='player'?0:1});
    if (light) this.debris.eject(port ?? {x:x-dx*.031,y,z:z-dz*.031},dx,dz,this.rnd);
  }

  private land(p:Projectile, path:ReturnType<FxDirector['path']>) {
    const {tx:x,ty:y,tz:z,heavy,light,wall,plate}=path;
    const armour = (p.targetType==='tank' || p.targetType==='apc' || p.targetType==='helicopter');
    if (wall) {
      this.debris.mark(wall,y,this.rnd);
      wallChips(this.pool,this.rnd,wall,y);
      return;
    }
    if (plate?.bounce) this.debris.reflect(plate,y);
    impact(this.pool,this.rnd,{x,y,z,hit:p.hit,crit:p.crit,heavy,light,armour});
  }

  /** Writes one batch of particles into the buffers (see ParticlePool.fill). */
  fill(layer: Layer, out: ParticleBuffers, cam: { x: number; y: number; z: number }) { return this.pool.fill(layer, out, cam); }

  /** Writes a bolt of light for every round in the air and returns how many. */
  tracers(state: GameState, out: TracerBuffers, cam: { x: number; y: number; z: number }): number {
    let count = 0;
    const capacity = out.width.length;
    for (const p of state.projectiles) {
      if (count >= capacity) break;
      const life = p.life ?? defaultLife(p.shooter), age = Math.max(0, Math.min(1, 1 - p.timer / life));
      const head = Math.min(1, age / TRAVEL), tail = Math.max(0, Math.min(1, (age - TAIL_LAG) / TRAVEL));
      if (tail >= 1) continue;
      const {fx,fy,fz,tx,ty,tz,heavy,light,hidden} = this.shots.get(p)?.path ?? this.path(state,p);
      if (hidden) continue;
      const j = count * 3, c = count * 4;
      out.tail[j] = fx + (tx - fx) * tail; out.tail[j + 1] = fy + (ty - fy) * tail; out.tail[j + 2] = fz + (tz - fz) * tail;
      out.head[j] = fx + (tx - fx) * head; out.head[j + 1] = fy + (ty - fy) * head; out.head[j + 2] = fz + (tz - fz) * head;
      // Wider with the camera's distance, so a bolt stays visible zoomed out; a shell is heavier than a bullet.
      const mid = Math.hypot((fx + tx) / 2 - cam.x, (fy + ty) / 2 - cam.y, (fz + tz) / 2 - cam.z);
      out.width[count] = (heavy ? .14 : light ? .07 : .1) * Math.min(1, (light ? .012 : .09) + mid / 10) * Math.max(1, Math.min(3.5, mid / 36));
      // Friendly rounds are cool white-blue, enemy rounds hot orange.
      const col = p.team === 'player' ? [.6, .9, 1.3] : [1.4, .6, .28];
      out.color[c] = col[0]; out.color[c + 1] = col[1]; out.color[c + 2] = col[2];
      out.color[c + 3] = smooth(0, .06, age) * (1 - smooth(.78, .9, age));
      count++;
    }
    for (const s of this.debris.sparks) {
      if (count>=capacity) break;
      const j=count*3, c=count*4, h=s.age+.015, t=Math.max(0,h-.049);
      out.tail[j]=s.x+s.dx*t*2.9; out.tail[j+1]=s.y+t*(.63-t*.76); out.tail[j+2]=s.z+s.dz*t*2.9;
      out.head[j]=s.x+s.dx*h*2.9; out.head[j+1]=s.y+h*(.63-h*.76); out.head[j+2]=s.z+s.dz*h*2.9;
      out.width[count++]=.009;
      out.color[c]=1.7; out.color[c+1]=1.1; out.color[c+2]=.34; out.color[c+3]=1-s.age/.175;
    }
    return count;
  }
}
