import { infantryPose, lowStances } from './infantryPose';
import { firingPose, muzzleSamples, ramp, reloadProgress } from './infantryAction';
import { rampPose } from './rampPose';
import { personalKitIndex, styles } from './personalKit';
import { dressInfantry } from './fieldKit';
import { HATCH, SILL } from '../game/rampGeometry';
import { MODEL_SIZE } from './worldScale';
import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, createPortal, useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { FACTIONS, FactionId } from '../game/factions';
import { FactionWeapon, TankDetails, TankTurretDetails, CarrierDetails, CarrierTurretDetails, HelicopterDetails } from './FactionEnhancements';
import { retargetClips, QUATERNIUS_TO_MIXAMO } from './retargetClips';
import { splitTurret } from './turretSplit';
import { animStep } from './animationClock';
import { bodyGeometry, bodyMaterial, smallMaterial } from './modelGeometry';
import { drawPose } from './battleFrame';
import { bakeRifleHold, SOLDIER_RIGS, strideSpeed } from './soldierRig';
import type { Position, Unit, UnitType } from '../game/types';
import { CELL_SIZE } from '../game/constants';

const asset = (name: string) => `${import.meta.env.BASE_URL}assets/factions/${name}.glb`;
const FACTION_MODEL_PATHS = {
  aster: { infantry: asset('aster-rifleman-detailed'), tank: asset('tank-hull') },
  vostran: { infantry: asset('aster-rifleman-detailed'), tank: asset('tank-hull') },
};
/** The Quaternius soldier's animation set also drives both Mixamo-rigged soldiers. */
const ANIMATION_SOURCE = asset('union-rifleman');

/** Where a unit's weapon should point (its live target), or null. */
export type AimResolver = (unit: Unit) => Position | null;


function phaseFor(id: string) {
  let phase = 0;
  for (let i = 0; i < id.length; i++) phase = (phase * 31 + id.charCodeAt(i)) | 0;
  return Math.abs((phase * .618033989) % 1);
}

const angleDelta = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** A failed optional asset keeps its local fallback; it never blanks the battlefield. */
class ModelBoundary extends React.Component<{ children: React.ReactNode; fallback: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.warn('Faction model unavailable; using fallback.', error.message); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function Block({ at, size, color, rotation }: { at: [number, number, number]; size: [number, number, number]; color: string; rotation?: [number, number, number] }) {
  return <mesh position={at} rotation={rotation} castShadow receiveShadow><boxGeometry args={size} /><meshStandardMaterial color={color} roughness={0.88} metalness={0.12} /></mesh>;
}

function Rifle({ eastern = false }: { eastern?: boolean }) {
  return <group>
    <Block at={[0, 0, 0]} size={[0.13, 0.018, 0.014]} color="#242927" />
    <Block at={[0.075, 0.001, 0]} size={[0.08, 0.008, 0.008]} color="#282b29" />
    <Block at={[-0.075, -0.002, 0]} size={[0.05, 0.018, 0.014]} color={eastern ? '#66513a' : '#313934'} />
    <Block at={[0.015, -0.024, 0]} size={[0.018, 0.04, 0.012]} rotation={[0, 0, eastern ? -0.35 : -0.12]} color="#30352f" />
    <Block at={[0.012, 0.012, 0]} size={[0.016, 0.008, 0.009]} color="#151c19" />
  </group>;
}

const templates = new WeakMap<THREE.Object3D, Map<string, THREE.Group>>();
/** Share immutable geometry/materials within a faction; skeletons remain per soldier. */
function templateFor(scene: THREE.Group, faction: FactionId, type: 'infantry' | 'tank', animations: THREE.AnimationClip[], heads?: THREE.Group) {
  let variants = templates.get(scene);
  if (!variants) { variants = new Map(); templates.set(scene, variants); }
  const key = `${faction}/${type}/${heads?.uuid ?? ""}`;
  if (variants.has(key)) return variants.get(key)!;
  const source = clone(scene) as THREE.Group;
  if (type === 'infantry' && heads) dressInfantry(source, faction, heads);
  source.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true; object.receiveShadow = true;
    if (type !== 'tank') return;
    const material = object.material.clone() as THREE.MeshStandardMaterial;
    if (/001|005/.test(material.name)) material.color.set(FACTIONS[faction].armor);
    material.roughness = .9;
    object.material = material;
  });
  if (type === 'tank') splitTurret(source);
  // Sample the gun-ready animation before measuring a skinned character.
  if (type === 'infantry' && animations.length) {
    const mixer = new THREE.AnimationMixer(source);
    const clip = animations.find(a => /Idle_Gun_Pointing$/.test(a.name)) ?? animations[0];
    mixer.clipAction(clip).play(); mixer.update(0);
  }
  const oriented = new THREE.Group();
  // Simulation yaw zero faces +X. Each source model has its own forward axis:
  // the tank's gun points along -X in its file (measured from the GLB), so it
  // turns half round; the riflemen face +-Z and turn a quarter.
  // The retargeted clips turn both soldiers to the source motion's axis.
  source.rotation.y += type === 'tank' ? Math.PI : !animations.length ? -Math.PI / 2 : Math.PI / 2;
  oriented.add(source); oriented.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(oriented, true);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = type === 'infantry' ? MODEL_SIZE.infantry / size.y : MODEL_SIZE.tank / Math.max(size.x, size.z);
  oriented.scale.setScalar(scale);
  oriented.position.set(-(bounds.min.x + bounds.max.x) * scale / 2, -bounds.min.y * scale, -(bounds.min.z + bounds.max.z) * scale / 2);
  const result = new THREE.Group(); result.add(oriented);
  result.updateMatrixWorld(true);
  const pivot = result.getObjectByName('turret-pivot');
  if (pivot) {
    // Turret ring centre in model space, where the turret-mounted details turn.
    const at = pivot.getWorldPosition(new THREE.Vector3());
    result.userData.turret = { x: at.x, y: at.y, z: at.z, scale };
  }
  variants.set(key, result);
  return result;
}

/** One clip set per loaded pair: the Quaternius clips baked onto the Mixamo skeleton. */
const retargeted = new WeakMap<THREE.Object3D, THREE.AnimationClip[]>();
function infantryClips(own: { scene: THREE.Group; animations: THREE.AnimationClip[] }, source: { scene: THREE.Group; animations: THREE.AnimationClip[] }) {
  if (own.animations.length) return own.animations;
  let clips = retargeted.get(own.scene);
  if (!clips) {
    clips = retargetClips(clone(own.scene), clone(source.scene), source.animations, QUATERNIUS_TO_MIXAMO);
    retargeted.set(own.scene, clips);
  }
  return clips;
}

/** GLTF strips ':' and '.' from bone names. */
const san = THREE.PropertyBinding.sanitizeNodeName;

/**
 * Both uniforms share the BAMEN skeleton and retargeted Quaternius clips.
 * The legs play the walk, run, strafe or back-pedal clip matching the direction of travel, at
 * the speed where the planted feet stay put (measured from each clip's
 * stride). The clips hold a pistol one-handed; their arms are re-baked once
 * at load to hold the rifle in both hands (at low ready, across the chest on
 * the run, shouldered when aiming, firing or strafing, along the ground when
 * prone). The right wrist carries the rifle while the left operates the
 * magazine. Kneeling and prone stances share the existing mixer.
 */
function ImportedInfantry({ faction, unit, scale = 1 }: { faction: FactionId; unit?: Unit; scale?: number }) {
  const loaded = useGLTF(FACTION_MODEL_PATHS[faction].infantry);
  const source = useGLTF(ANIMATION_SOURCE);
  const heads = useGLTF(asset('field-heads')).scene;
  const look = personalKitIndex(unit?.id);
  const height = styles[look].height;
  const raw = useMemo(() => infantryClips(loaded, source), [loaded, source]);
  const template = useMemo(() => templateFor(loaded.scene, faction, 'infantry', raw, heads), [loaded, faction, raw, heads]);
  const { clips, grip } = useMemo(() => bakeRifleHold(template, raw, SOLDIER_RIGS.aster), [template, raw]);
  const model = useMemo(() => {
    const instance = clone(template);
    if (look) dressInfantry(instance, faction, heads, look, loaded.scene);
    return instance;
  }, [template, faction, heads, look, loaded]);
  const poseRef = useRef<THREE.Group>(null);
  const incline = useMemo(() => rampPose(model), [model]);
  const braced = useRef(0);
  // The rifle in the right hand, as the baked arms hold it.
  const mount = useMemo(() => {
    const wrist = model.getObjectByName(san(SOLDIER_RIGS.aster.right[2]));
    if (!wrist) return null;
    const m = new THREE.Group();
    m.name = 'rifle-mount';
    m.position.copy(grip.position); m.quaternion.copy(grip.quaternion); m.scale.copy(grip.scale);
    wrist.add(m);
    return m;
  }, [model, grip]);
  useEffect(() => () => { mount?.removeFromParent(); }, [mount]);
  const actionPose = useMemo(() => infantryPose(model,mount), [model,mount]);
  const anim = useMemo(() => {
    const mixer = new THREE.AnimationMixer(model);
    const get = (name: string) => clips.find(c => c.name === name || c.name.endsWith('|' + name));
    const action = (name: string, once = false) => {
      const clip = get(name);
      if (!clip) return null;
      const a = mixer.clipAction(clip);
      if (once) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      return a;
    };
    const aim = get('Idle_Gun_Pointing');
    const low = aim && lowStances(template,aim);
    const prone = low ? mixer.clipAction(low.prone) : null;
    const kneel = low ? mixer.clipAction(low.kneel) : null;
    const idle = action('Idle_Gun') ?? action('Idle_Gun_Pointing') ?? (clips[0] ? mixer.clipAction(clips[0]) : null);
    if (idle) {
      idle.play();
      // Different breathing phases even for troops deployed in the same frame.
      idle.time = unit ? phaseFor(unit.id) * idle.getClip().duration : 0;
      mixer.update(0);
    }
    const feet = SOLDIER_RIGS.aster.feet;
    const stride = (a: THREE.AnimationAction | null, axis: 'x' | 'z') => a ? strideSpeed(model, a.getClip(), feet, axis) : .45;
    const walk = action('Walk'), run = action('Run'), runShoot = action('Run_Shoot');
    const back = action('Run_Back'), leftward = action('Run_Left'), rightward = action('Run_Right');
    return {
      mixer, idle, aim: action('Idle_Gun_Pointing'), walk, run, runShoot, back, leftward, rightward,
      shoot: action('Idle_Gun_Shoot', true) ?? action('Gun_Shoot', true), hit: action('HitRecieve', true), hitBack: action('HitRecieve_2',true), death: action('Death', true),
      prone, kneel, stopAt: -99, downAt: -99, diedProne: false, wasRunning: false, current: idle, lastFire: unit?.lastFireTime ?? 0, lastHit: unit?.lastDamageTime ?? 0, shotAt: -99, hitAt: -99, clock: 0,
      speeds: new Map<THREE.AnimationAction | null, number>([[walk, stride(walk, 'x')], [run, stride(run, 'x')], [runShoot, stride(runShoot, 'x')],
        [back, stride(back, 'x')], [leftward, stride(leftward, 'z')], [rightward, stride(rightward, 'z')]]),
      running: false, recoil: 0,
    };
    // unit is read for its starting fire/damage times only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, clips, template]);
  useEffect(() => () => { anim.mixer.stopAllAction(); anim.mixer.uncacheRoot(model); }, [anim, model]);
  useFrame((_, dt) => {
    const a = anim, step = animStep(dt);
    if (!a.idle || (unit && step === 0 && a.clock > 0)) return;
    a.clock += step;
    const now = a.clock;
    let shot = false;
    if (unit) {
      if (unit.lastFireTime !== a.lastFire) { a.lastFire = unit.lastFireTime; a.shotAt = now; shot = true; }
      if (unit.lastDamageTime !== a.lastHit) { a.lastHit = unit.lastDamageTime; a.hitAt = now; }
    }
    // Ground speed in model units per second (the unit group scales the 0.27-tall model by `scale`).
    const speed = unit?.alive && (unit.targetPos || unit.transfer) && !unit.waiting && !unit.engaging && !unit.prone
      ? Math.hypot(unit.vel.x, unit.vel.y) : 0;
    const v = speed / CELL_SIZE / Math.max(.01, scale * height);
    const moving = speed > 1;
    // Direction of travel relative to where the soldier faces (he keeps facing a target while moving).
    const rel = unit && moving ? angleDelta(Math.atan2(unit.vel.y, unit.vel.x) - drawPose(unit).facing) : 0;
    const stance = unit ? firingPose(unit,moving) : 'stand';
    const progress = unit ? reloadProgress(unit) : -1;
    const side = unit?.impactSide ?? 1;
    if (a.wasRunning && !moving && unit?.alive && !unit.transfer) a.stopAt = now;
    if (unit && !unit.alive && a.downAt < 0) {
      a.downAt = now;
      a.diedProne = a.current === a.prone;
    }
    if (a.running ? v < .27 : v > .3) a.running = !a.running;
    a.wasRunning = a.running && moving;
    let want = a.idle, restart = false;
    if (unit && !unit.alive && a.death) want = a.diedProne ? a.prone : a.death;
    else if (unit?.transfer && moving) want = (unit.transfer.lift > 0 ? a.walk : a.run) ?? a.walk ?? a.idle;
    else if (stance === 'prone' && a.prone) want = a.prone;
    else if (stance === 'kneel' && a.kneel) want = a.kneel;
    else if (!moving && progress < 0 && now - a.hitAt < .39 && a.hit) want = side < 0 ? (a.hitBack ?? a.hit) : a.hit;
    else if (moving) {
      const firing = now - a.shotAt < 1.2;
      if (Math.abs(rel) > 2.2) want = (a.running ? a.back : a.walk) ?? a.walk ?? a.idle;
      else if (Math.abs(rel) > .96) want = (rel > 0 ? a.rightward : a.leftward) ?? a.walk ?? a.idle;
      else want = (a.running ? (firing && a.runShoot ? a.runShoot : a.run) : a.walk) ?? a.walk ?? a.run ?? a.idle;
    }
    else if (progress > .04 && a.aim) want = a.aim;
    else if (now - a.shotAt < .5 && a.shoot) { want = a.shoot; restart = shot; }
    else if (unit && (unit.aiming || unit.engaging || unit.attackTarget) && a.aim) want = a.aim;
    if (want !== a.current || restart) {
      // Keep the planted foot in phase across walk/run/strafe blends.
      const last = a.current;
      const phase = last && a.speeds.has(last) && a.speeds.has(want)
        ? last.time / last.getClip().duration : 0;
      const fade = want === a.prone || last === a.prone ? .42 : want === a.kneel || last === a.kneel ? .27 :
        shot || restart ? .05 : now - a.stopAt < .1 ? .23 : .14;
      const blend = a.clock <= step ? 0 : fade;
      if (want !== last && last) {
        if (blend) last.fadeOut(blend);
        else last.stop();
      }
      want.reset().setEffectiveWeight(1).play();
      if (blend && want !== last) want.fadeIn(blend);
      if (phase) want.time = phase * want.getClip().duration;
      a.current = want;
    }
    // Leg cadence from ground speed, so the planted feet do not slide (the
    // walk played backwards when stepping back slowly). Above the clip range
    // the stride is capped: quicker than that only looks frantic.
    const natural = a.speeds.get(want);
    if (natural) {
      const backwards = want === a.walk && Math.abs(rel) > 2.2;
      const ts = Math.min(want === a.walk ? (unit?.transfer ? 2.25 : 1.7) : 3.2, Math.max(want === a.walk ? .45 : .6, v / natural));
      want.timeScale = backwards ? -ts : ts;
    }
    actionPose.restore();
    incline.restore();
    a.mixer.update(step);
    const pose = poseRef.current;
    if (pose) {
      const dead = a.downAt >= 0;
      const fall = dead ? ramp(0, .68, now - a.downAt) : 0;
      if (dead && a.diedProne) {
        pose.position.y = -.012*fall;
        a.prone!.paused = true;
      }
      if (dead && !a.diedProne && a.death) a.death.timeScale = side < 0 ? 1.13 : .94;
      const lean = unit?.transfer?.threat && moving ? 1 : 0;
      braced.current += (lean - braced.current) * (1 - Math.exp(-step * 15));
      if (unit?.alive && (unit.transfer || braced.current > .01)) {
        const recoil = Math.max(0, 1 - (now - a.hitAt) / .24);
        incline.apply(drawPose(unit).lift ?? unit.transfer?.lift ?? 0, unit.transfer?.direction === 'in', recoil, scale * height, braced.current);
      }
      const braking = !moving && !dead && stance==='stand' && now-a.stopAt < .4
        ? Math.sin(Math.PI * ramp(0,.40,now-a.stopAt)) : 0;
      const hit = !unit?.transfer ? 1-ramp(0,.32,now-a.hitAt) : 0;
      a.recoil = shot && unit?.alive ? 1 : a.recoil * Math.exp(-step * 18);
      if (a.recoil < .01) a.recoil = 0;
      if (mount) { mount.position.copy(grip.position); mount.quaternion.copy(grip.quaternion); }
      actionPose.apply({progress,kick:a.recoil,hit,side,brake:braking,low:stance==='prone',fall});
      if (shot && unit && mount) {
        const muzzle = mount.localToWorld(new THREE.Vector3(.068,0,0));
        const port = mount.localToWorld(new THREE.Vector3(-.007,.004,.004));
        muzzleSamples.set(unit,{at:unit.lastFireTime,muzzle,port});
      }
      if (!mount || !a.recoil) return;
      KICK.set(-.007 * a.recoil, 0, 0).multiply(grip.scale).applyQuaternion(grip.quaternion);
      mount.position.add(KICK);
      mount.quaternion.multiply(CLIMB.setFromAxisAngle(Z_AXIS, .12 * a.recoil));
    }
  }, -.2);
  return <group name={`faction-model-${faction}-infantry`} userData={{ faction, unitType: 'infantry', imported: true }} dispose={null}>
    <group ref={poseRef} scale={height}><primitive object={model} /></group>
    {mount && createPortal(<FactionWeapon faction={faction} />, mount)}
  </group>;
}
const KICK = new THREE.Vector3(), CLIMB = new THREE.Quaternion(), Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * Tank: the turret turns towards the target at a realistic traverse rate and
 * returns forward when there is none; each shot kicks the turret back and
 * rocks the hull. Turret-mounted details turn with it.
 */
function ImportedTank({ faction, unit, aimAt, wrecked }: { faction: FactionId; unit?: Unit; aimAt?: AimResolver; wrecked?: boolean }) {
  const loaded = useGLTF(FACTION_MODEL_PATHS[faction].tank);
  const model = useMemo(() => clone(templateFor(loaded.scene, faction, 'tank', loaded.animations)), [loaded, faction]);
  const parts = useMemo(() => {
    const pivot = model.getObjectByName('turret-pivot') ?? null;
    const turret = pivot?.getObjectByName('turret') ?? null;
    const info = model.userData.turret as { x: number; y: number; z: number; scale: number } | undefined;
    return { pivot, turret, base: turret?.position.clone() ?? new THREE.Vector3(), info };
  }, [model]);
  const detail = useRef<THREE.Group>(null), detailKick = useRef<THREE.Group>(null), rock = useRef<THREE.Group>(null);
  const state = useRef({ yaw: 0, recoil: 0, lastFire: unit?.lastFireTime ?? 0, wreckYaw: .6 + Math.random() * 1.6 });
  useFrame((_, dt) => {
    const s = state.current, step = animStep(dt);
    if (wrecked) { s.yaw = s.wreckYaw; s.recoil = 0; }
    else {
      const target = unit && aimAt?.(unit);
      const goal = target ? angleDelta(Math.atan2(target.y - unit!.pos.y, target.x - unit!.pos.x) - unit!.facing) : 0;
      const d = angleDelta(goal - s.yaw);
      s.yaw += Math.max(-1.3 * step, Math.min(1.3 * step, d));
      if (unit && unit.lastFireTime !== s.lastFire) { s.lastFire = unit.lastFireTime; s.recoil = 1; }
      s.recoil = Math.max(0, s.recoil - step * 3.2);
    }
    // Fast kick back, slower run-out.
    const kick = s.recoil > .8 ? (1 - s.recoil) / .2 : s.recoil / .8;
    if (parts.pivot) parts.pivot.rotation.y = -s.yaw;
    if (parts.turret) parts.turret.position.x = parts.base.x + kick * .32;
    if (detail.current) detail.current.rotation.y = -s.yaw;
    if (detailKick.current && parts.info) detailKick.current.position.x = -kick * .32 * parts.info.scale;
    if (rock.current) rock.current.rotation.z = kick * .03;
  });
  const t = parts.info;
  return <group name={`faction-model-${faction}-tank`} userData={{ faction, unitType: 'tank', imported: true }} dispose={null}>
    <group ref={rock}>
      <primitive object={model} />
      <TankDetails faction={faction} />
      <group ref={detail} position={t ? [t.x, 0, t.z] : [-.13, 0, 0]}>
        <group ref={detailKick}><group position={t ? [-t.x, 0, -t.z] : [.13, 0, 0]}>
          <TankTurretDetails faction={faction} />
        </group></group>
      </group>
    </group>
  </group>;
}

const signalLamps = new THREE.MeshBasicMaterial({vertexColors:true, toneMapped:false});

/** Original faction-specific APC geometry: high western cabin vs low eastern boat hull. Wheels roll with speed; the weapon station tracks targets. */
function Carrier({ faction, unit, aimAt, scale = .6, wrecked }: { faction: FactionId; unit?: Unit; aimAt?: AimResolver; scale?: number; wrecked?: boolean }) {
  const f = FACTIONS[faction], eastern = faction === 'vostran';
  const hull = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.15, 0.10); shape.lineTo(0.27, 0.10); shape.lineTo(0.39, 0.18);
    shape.lineTo(0.26, eastern ? 0.25 : 0.32);
    shape.lineTo(-0.15, eastern ? 0.25 : 0.32); shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.31, bevelEnabled: false });
    g.translate(0, 0, -0.155); g.computeVertexNormals(); return g;
  }, [eastern]);
  useEffect(() => () => hull.dispose(), [hull]);
  const ramp = useRef<THREE.Mesh>(null);
  const hydraulics = useRef<THREE.Group>(null), rods = useRef<THREE.Mesh>(null);
  const lights = useRef<THREE.Mesh>(null);
  const wheels = useRef<(THREE.Mesh | null)[]>([]), station = useRef<THREE.Group>(null);
  const state = useRef({ roll: 0, yaw: 0 });
  useFrame((_, dt) => {
    if (wrecked || !unit) return;
    const s = state.current, step = animStep(dt);
    // Wheel radius .087 model units; unit speed px/s -> cells/s -> model units/s.
    const opening = drawPose(unit).rampAngle ?? unit.ramp?.angle ?? 0;
    if (ramp.current) ramp.current.rotation.z = opening;
    if (lights.current) lights.current.visible = !!unit.ramp;
    if (hydraulics.current && rods.current) {
      // The cylinder pivots at the jamb and its rod is pinned to the leaf.
      const dx = .372 - HATCH/.6 - .045*Math.sin(opening);
      const dy = SILL/.6 - .244 + .045*Math.cos(opening);
      hydraulics.current.rotation.z = Math.atan2(-dx,dy);
      rods.current.position.y = Math.hypot(dx,dy);
    }
    const forward = (unit.vel.x * Math.cos(unit.facing) + unit.vel.y * Math.sin(unit.facing)) / CELL_SIZE / scale;
    s.roll -= forward * step / .087;
    for (const w of wheels.current) if (w) w.rotation.z = s.roll;
    const target = aimAt?.(unit);
    const goal = target ? angleDelta(Math.atan2(target.y - unit.pos.y, target.x - unit.pos.x) - unit.facing) : 0;
    s.yaw += Math.max(-2 * step, Math.min(2 * step, angleDelta(goal - s.yaw)));
    if (station.current) station.current.rotation.y = -s.yaw;
  });
  const cx = .085;
  return <group name={`faction-model-${faction}-apc`} userData={{ faction, unitType: 'apc' }}>
    <mesh geometry={hull} castShadow receiveShadow><meshStandardMaterial color={f.armor} roughness={0.9} /></mesh>
    {[-.25, -.09, .09, .25].flatMap((x, i) => [-1, 1].map(side =>
      <mesh key={i + '/' + side} position={[x, .09, side * .17]} scale={[1, 1, side]}
        geometry={bodyGeometry(faction, 'hub')} material={bodyMaterial} dispose={null} castShadow receiveShadow
        ref={el => { wheels.current[i * 2 + (side + 1) / 2] = el; }} />))}
    <CarrierDetails faction={faction} />
    <group ref={hydraulics} position={[-.372,.244,0]} dispose={null}>
      <mesh geometry={bodyGeometry(faction,'ramSleeves')} material={bodyMaterial} castShadow receiveShadow />
      <mesh ref={rods} position-y={.096} geometry={bodyGeometry(faction,'ramRods')} material={bodyMaterial} castShadow receiveShadow />
    </group>
    <mesh ref={lights} visible={false} geometry={bodyGeometry(faction,'rampLamps')} material={signalLamps} dispose={null} />
    <mesh name="rear-ramp" ref={ramp} geometry={bodyGeometry(faction, 'ramp')} material={bodyMaterial}
      position={[-HATCH / .6, SILL / .6, 0]} castShadow receiveShadow dispose={null} />
    <group ref={station} position={[cx, 0, 0]}><group position={[-cx, 0, 0]}><CarrierTurretDetails faction={faction} /></group></group>
  </group>;
}

/** Helicopter: rotors spin, the nose dips into forward flight, it banks into turns and bobs in the hover. */
function Helicopter({ faction, unit, wrecked }: { faction: FactionId; unit?: Unit; wrecked?: boolean }) {
  const f = FACTIONS[faction], eastern = faction === 'vostran';
  const rotor = useRef<THREE.Group>(null), tail = useRef<THREE.Group>(null), body = useRef<THREE.Group>(null);
  const state = useRef({ pitch: 0, bank: 0, facing: unit?.facing ?? 0, t: Math.random() * 10 });
  useFrame((_, dt) => {
    const s = state.current, step = animStep(dt);
    if (wrecked) {
      if (body.current) { body.current.position.y = .05; body.current.rotation.set(.35, 0, .5); }
      return;
    }
    if (rotor.current) rotor.current.rotation.y += step * 30;
    if (tail.current) tail.current.rotation.z += step * 40;
    s.t += step;
    const forward = unit ? (unit.vel.x * Math.cos(unit.facing) + unit.vel.y * Math.sin(unit.facing)) / Math.max(1, unit.speed) : 0;
    const turnRate = unit ? angleDelta(unit.facing - s.facing) / Math.max(step, 1e-3) : 0;
    if (unit) s.facing = unit.facing;
    s.pitch += (-Math.max(-.2, Math.min(.25, forward * .22)) - s.pitch) * Math.min(1, step * 2.5);
    s.bank += (Math.max(-.35, Math.min(.35, turnRate * .25)) - s.bank) * Math.min(1, step * 2.5);
    if (body.current) {
      body.current.position.y = 1.5 + Math.sin(s.t * 1.7) * .03;
      body.current.rotation.order = 'YZX';
      body.current.rotation.set(s.bank, 0, s.pitch);
    }
  });
  return <group name={`faction-model-${faction}-helicopter`} userData={{ faction, unitType: 'helicopter' }}>
    <group ref={body} position={[0, 1.5, 0]}>
      <mesh scale={[eastern ? 0.31 : 0.27, eastern ? 0.11 : 0.09, 0.10]} castShadow><sphereGeometry args={[1, 12, 8]} /><meshStandardMaterial color={f.armor} roughness={0.85} /></mesh>
      <mesh position={[0.18, 0.015, 0]} scale={[0.13, 0.08, 0.083]} castShadow><sphereGeometry args={[1, 10, 7]} /><meshStandardMaterial color="#283e3e" roughness={0.4} /></mesh>
      <Block at={[-0.34, 0.015, 0]} size={[0.42, 0.035, 0.035]} color={f.armor} />
      <Block at={[-0.53, 0.07, 0]} size={[0.045, 0.15, 0.02]} color={f.armor} />
      <group ref={rotor} position={[0, 0.15, 0]}>
        {[0, Math.PI / 2].map(angle => <Block key={angle} at={[0, 0, 0]} rotation={[0, angle, 0]} size={[0.94, 0.009, 0.025]} color="#30372f" />)}
      </group>
      <group ref={tail} position={[-0.54, 0.08, 0.025]}><Block at={[0, 0, 0]} size={[0.025, 0.18, 0.008]} color="#242d26" /></group>
      {eastern ? [-1, 1].map(side => <group key={side}>
        <Block at={[-0.04, -0.015, side * 0.15]} size={[0.14, 0.015, 0.19]} color={f.armor} />
        <mesh position={[-0.1, -0.12, side * 0.10]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.035, 0.035, 0.025, 8]} /><meshStandardMaterial color="#232b25" /></mesh>
      </group>) : [-1, 1].map(side => <Block key={side} at={[0, -0.12, side * 0.09]} size={[0.42, 0.015, 0.018]} color="#30382f" />)}
      <HelicopterDetails faction={faction} />
    </group>
  </group>;
}

function Fallback({ faction, type }: { faction: FactionId; type: UnitType }) {
  const f = FACTIONS[faction];
  if (type === 'infantry') return <group>
    <Block at={[0, 0.14, 0]} size={[0.07, 0.14, 0.07]} color={f.uniform} />
    <mesh position={[0, 0.24, 0]}><sphereGeometry args={[0.04, 8, 6]} /><meshStandardMaterial color={f.kit} /></mesh>
    <group position={[0.06, 0.17, 0]}><Rifle eastern={faction === 'vostran'} /></group>
  </group>;
  return <group><Block at={[0, 0.12, 0]} size={[0.65, 0.17, 0.38]} color={f.armor} /><Block at={[0.03, 0.24, 0]} size={[0.26, 0.12, 0.25]} color={f.kit} /><Block at={[0.28, 0.25, 0]} size={[0.4, 0.02, 0.02]} color="#29332b" /></group>;
}

/**
 * A destroyed vehicle: its own model burnt black (materials replaced on this
 * copy only). Its smoke column and flames are the combat effects' (CombatFx),
 * which follow the simulation's wreckage.
 */
function Wreck({ children }: { children: React.ReactNode }) {
  const group = useRef<THREE.Group>(null);
  const burnt = useMemo(() => new Map<THREE.Material, THREE.Material>(), []);
  useFrame(() => {
    // Models load asynchronously: burn any newly appeared mesh.
    group.current?.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.burnt) return;
      const swap = (m: THREE.Material) => {
        let b = burnt.get(m);
        if (!b) {
          b = new THREE.MeshStandardMaterial({ color: '#1f1c19', roughness: 1, metalness: .05 });
          burnt.set(m, b);
        }
        return b;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
      mesh.userData.burnt = true;
    });
  });
  useEffect(() => () => burnt.forEach(m => m.dispose()), [burnt]);
  return <group ref={group}>{children}</group>;
}

export function FactionUnitModel({ faction, type, unit, aimAt, scale, wrecked }: {
  faction: FactionId; type: UnitType; unit?: Unit; aimAt?: AimResolver; scale?: number; wrecked?: boolean;
}) {
  let model: React.ReactNode;
  if (type === 'apc') model = <Carrier faction={faction} unit={unit} aimAt={aimAt} scale={scale} wrecked={wrecked} />;
  else if (type === 'helicopter') model = <Helicopter faction={faction} unit={unit} wrecked={wrecked} />;
  else {
    const fallback = <Fallback faction={faction} type={type} />;
    model = <ModelBoundary fallback={fallback}><Suspense fallback={fallback}>
      {type === 'infantry' ? <ImportedInfantry faction={faction} unit={unit} scale={scale} /> : <ImportedTank faction={faction} unit={unit} aimAt={aimAt} wrecked={wrecked} />}
    </Suspense></ModelBoundary>;
  }
  return wrecked && type !== 'infantry' ? <Wreck>{model}</Wreck> : <>{model}</>;
}

/** Shared low-cost 3D silhouettes for figures too small to resolve individual moving parts. */
export function TacticalModel({ faction, unit }: { faction: FactionId; unit: Unit }) {
  const part = unit.type === 'infantry' ? 'infantry' : unit.type === 'tank' ? 'tankSmall' : 'apcSmall';
  const ref = useRef<THREE.Mesh>(null);
  const phase = useMemo(() => phaseFor(unit.id) * Math.PI * 2, [unit.id]);
  const stride = useRef(phase);
  useFrame((_, dt) => {
    const model = ref.current;
    if (!model || part !== 'infantry') return;
    const speed = (unit.targetPos || unit.transfer) && !unit.waiting && !unit.engaging ? Math.hypot(unit.vel.x, unit.vel.y) : 0;
    const step = animStep(dt);
    stride.current += step * speed * .74;
    const prone = unit.prone || (unit.inCover && !unit.targetPos);
    const lean = prone ? -1.42 : speed > 1 ? -.16 + .045 * Math.sin(stride.current) : 0;
    model.rotation.z += (lean - model.rotation.z) * (1 - Math.exp(-step * 15));
    model.position.y = prone ? .044 : speed > 1 ? Math.abs(Math.sin(stride.current)) * .014 : 0;
  });
  return <mesh ref={ref} geometry={bodyGeometry(faction, part)} material={smallMaterial}
    castShadow receiveShadow dispose={null} />;
}

export function FactionPreview({ faction }: { faction: FactionId }) {
  return <Canvas orthographic frameloop="demand" dpr={[1, 1.5]} camera={{ position: [1.1, .82, 2.4], zoom: 177, near: 0.1, far: 50 }} gl={{ alpha: true, antialias: true }}>
    <ambientLight intensity={1.4} /><directionalLight position={[2, 4, 3]} intensity={3} />
    <group position={[-.45, -.14, .02]} rotation={[0, -.16, 0]}><FactionUnitModel faction={faction} type="tank" /></group>
    <group position={[.47, -.16, -.18]} rotation={[0, -.13, 0]} scale={.86}><FactionUnitModel faction={faction} type="apc" /></group>
    <group position={[.22, -.15, .31]} scale={2.2} rotation={[0, -.6, 0]}><FactionUnitModel faction={faction} type="infantry" /></group>
  </Canvas>;
}
