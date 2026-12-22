import * as T from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { reachFor } from './soldierRig';
import { magazineMotion, ramp } from './infantryAction';

const v = (x=0,y=0,z=0) => new T.Vector3(x,y,z);
const pos = (b: T.Object3D) => b.getWorldPosition(v());
const rot = (b: T.Object3D) => b.getWorldQuaternion(new T.Quaternion());
const turn = (axis: T.Vector3, angle: number) => new T.Quaternion().setFromAxisAngle(axis,angle);
const forward = v(1), right = v(0,0,1);
function worldTurn(b: T.Object3D, q: T.Quaternion) {
  b.quaternion.copy(rot(b.parent!).invert().multiply(q));
  b.updateMatrixWorld(true);
}

// Bake the two low stances once per uniform. All positions are in the
// unscaled model frame (+X forward, +Y up, .27 from sole to helmet).
const poses = new WeakMap<T.Object3D, {kneel: T.AnimationClip; prone: T.AnimationClip}>();
export function lowStances(template: T.Object3D, aim: T.AnimationClip) {
  const known = poses.get(template);
  if (known) return known;
  const make = (flat: boolean) => {
    const model = clone(template), mixer = new T.AnimationMixer(model);
    const bone = (name: string) => model.getObjectByName('mixamorig'+name)!;
    const hips = bone('Hips');
    mixer.clipAction(aim).play();
    const frames = 9, duration = 3.2;
    const times = Array.from({length:frames},(_,i) => duration*i/(frames-1));
    const tracks = new Map<T.Object3D,number[]>(), translation: number[] = [];
    model.traverse(b => { if (b instanceof T.Bone && !b.name.includes('Hand')) tracks.set(b,[]); });
    for (const side of ['Left','Right']) tracks.set(bone(side+'Hand'),[]);
    for (const t of times) {
      // Reset the source on every sample. Carry the shoulder and the hand
      // together so a breath cannot slide the support palm along the rifle.
      mixer.stopAllAction();
      mixer.clipAction(aim).reset().play();
      mixer.setTime((t/duration) * (aim.duration-.0001));
      model.updateMatrixWorld(true);
      const sides = ['Left','Right'].map((side,i) => {
        const arm=bone(side+'Arm'), hand=bone(side+'Hand'), ankle=bone(side+'Foot');
        return { sign: i ? 1 : -1, arm, elbow:bone(side+'ForeArm'), hand, ankle,
          thigh: bone(side+'UpLeg'), knee: bone(side+'Leg'), boot: rot(ankle),
          wrist: rot(hand), offset: pos(hand).sub(pos(bone('RightArm'))) };
      });
      const breath = Math.sin(t*Math.PI*2/duration);
      hips.position.copy(hips.parent!.worldToLocal(flat ? v(.002,.025,.002) : v(-.036,.084,.004)));
      hips.updateMatrixWorld(true);
      if (flat) {
        worldTurn(hips,turn(right,-1.38).multiply(rot(hips)));
        // Extend the neck and look along the sights.
        for (const name of ['Neck','Head']) {
          const b = bone(name);
          worldTurn(b, turn(right,name==='Neck' ? .68 : .51).multiply(rot(b)));
        }
      }
      const chest = bone('Spine2');
      worldTurn(chest, turn(right,.013*breath).multiply(rot(chest)));
      const shoulder = pos(sides[1].arm);
      for (const l of sides) {
        const s=l.sign, rear = s>0;
        const foot = flat ? v(rear ? -.125 : -.12,.011,s*(rear ? .048 : .065)) :
          rear ? v(-.109,.029,.03) : v(.023,.016,-.025);
        const pole = flat ? v(.07,-.15,s) : rear ? v(.45,-1,.18) : v(1,.28,-.16);
        reachFor(l.thigh,l.knee,l.ankle,foot,pole);
        const pitch = flat ? -2.85 : rear ? -.91 : 0;
        const boot = turn(right,pitch).multiply(l.boot);
        if (flat) boot.premultiply(turn(forward,s*.38));
        worldTurn(l.ankle,boot);
        if (flat) {
          // Restore the shouldered rifle's orientation in world space with
          // both elbows braced low, instead of pointing into the soil.
          const hand = shoulder.clone().add(l.offset).add(v(.003,-.009,0));
          reachFor(l.arm,l.elbow,l.hand,hand,v(.15,-1,s*.29));
          worldTurn(l.hand,l.wrist);
        }
      }
      for (const [b,values] of tracks) values.push(...b.quaternion.toArray());
      translation.push(...hips.position.toArray());
    }
    const keys: T.KeyframeTrack[] = [new T.VectorKeyframeTrack(hips.name+'.position',times,translation)];
    for (const [b,values] of tracks) keys.push(new T.QuaternionKeyframeTrack(b.name+'.quaternion',times,values));
    for (const track of aim.tracks) if (track.name.match(/Hand[A-Z]/)) keys.push(track);
    mixer.stopAllAction(); mixer.uncacheRoot(model);
    return new T.AnimationClip(flat ? 'ProneAim' : 'KneelingAim',duration,keys);
  };
  const pair = {kneel:make(false),prone:make(true)};
  poses.set(template,pair);
  return pair;
}

interface BodyMotion {
  progress: number;
  kick: number;
  hit: number;
  side: number;
  brake: number;
  low: boolean;
  fall: number;
}

/** Add brief reactions and the two-hand reload over the live locomotion
 * mixer. Restore the exact input transforms even when a clip is paused. */
export function infantryPose(model: T.Object3D, mount: T.Object3D | null) {
  const bone = (name: string) => model.getObjectByName('mixamorig'+name)!;
  const spine = bone('Spine'), neck=bone('Neck'), hips=bone('Hips');
  const arms = ['Right','Left'].map(s => [bone(s+'Arm'),bone(s+'ForeArm'),bone(s+'Hand')]);
  const saved = [hips,spine,neck,...arms.flat()].filter(Boolean).map(b=>({b,q:b.quaternion.clone()}));
  let active = false;
  let magazine: T.Object3D | undefined;
  const base = new T.Quaternion(), axis = v(), angle = new T.Quaternion(), prior = new T.Quaternion();
  const temp = v(), pole = v();
  const armTo = (chain: T.Object3D[], target: T.Vector3, bend: T.Vector3, wrist: T.Quaternion, weight: number) => {
    const [arm,elbow,hand]=chain;
    hand.getWorldQuaternion(prior);
    reachFor(arm,elbow,hand,target,bend,weight);
    worldTurn(hand,prior.slerp(wrist,weight));
  };
  function reload(progress: number) {
    if (!mount) return;
    const movement = magazineMotion(progress);
    magazine ??= mount.getObjectByName('detachable-magazine');
    if (magazine) {
      magazine.position.set(movement.x,movement.y,movement.z);
      magazine.rotation.z = movement.x*9;
      magazine.visible = movement.visible;
    }
    if (!movement.lift) return;
    // Cant the weapon towards the free hand. The right wrist carries the
    // rifle, and both hands are solved against the moving chest.
    const [r,l] = arms;
    const wr = r[2], wl = l[2];
    const scale = model.getWorldScale(temp).x;
    const q = base.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(.42,.54,.24,'YXZ')));
    const target = pos(r[0]).add(v(.039,-.026,-.012).multiplyScalar(scale).applyQuaternion(base));
    const pull = ramp(.76,.815,progress) - ramp(.815,.87,progress);
    target.addScaledVector(v(-.008,.002,0).applyQuaternion(base),pull*scale);
    armTo(r,target,pole.set(-.35,-1,.55).applyQuaternion(base),q.multiply(mount.quaternion.clone().invert()),movement.lift);
    // Palm follows the magazine to the pouch and back. When the latch
    // catches, the hand returns to the underside of the handguard.
    const support = mount.localToWorld(v(.011,.005,-.004));
    const contact = mount.localToWorld(v(movement.x-.004,movement.y-.011,movement.z-.005));
    support.lerp(contact,movement.hand);
    const handRotation = rot(wl);
    const palm = pos(bone('LeftHandMiddle1')).lerp(pos(wl),.5).sub(pos(wl));
    const twist = turn(axis.set(1,0,0).applyQuaternion(base),-.92*movement.hand);
    support.sub(palm.applyQuaternion(twist));
    armTo(l,support,pole.set(.1,-1,-.38).applyQuaternion(base),handRotation.premultiply(twist),movement.lift);
    wr.updateMatrixWorld(true);
  }
  return {
    restore() {
      if (!active) return;
      for (const {b,q} of saved) b.quaternion.copy(q);
      if (magazine) { magazine.position.set(0,0,0); magazine.rotation.z=0; magazine.visible=true; }
      active=false;
    },
    apply(m: BodyMotion) {
      if (!spine || !neck || !hips || (m.progress<0 && !m.hit && !m.kick && !m.brake && !m.fall)) return;
      for (const {b,q} of saved) q.copy(b.quaternion);
      active=true;
      model.updateWorldMatrix(true,true);
      model.getWorldQuaternion(base);
      function tilt(b: T.Object3D, x: number, y: number, z: number, amount: number) {
        if (!amount) return;
        axis.set(x,y,z).applyQuaternion(base);
        angle.setFromAxisAngle(axis,amount);
        b.getWorldQuaternion(prior);
        b.parent!.getWorldQuaternion(b.quaternion).invert();
        b.quaternion.multiply(angle).multiply(prior);
        b.updateMatrixWorld(true);
      }
      tilt(hips,0,1,0,m.side*.54*m.fall);
      tilt(spine,0,0,1,(m.low ? .025 : .063)*m.kick + .17*m.hit - .24*m.brake);
      tilt(spine,1,0,0,m.side*(.21*m.hit+.14*m.fall));
      tilt(neck,0,0,1,.16*m.brake-.17*m.hit-.29*m.fall);
      if (m.progress>=0 && arms.every(a=>a.every(Boolean))) reload(m.progress);
    },
  };
}
