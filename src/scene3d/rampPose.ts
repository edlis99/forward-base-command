import * as THREE from 'three';
import { DEPTH, SILL } from '../game/rampGeometry';
import { reachFor } from './soldierRig';

/** Apply a short additive pose on top of the walk. The upper spine bends
 * under the lintel and the two feet meet different points on the incline.
 * Work in world cells so a turn of the vehicle rotates the whole solution. */
export function rampPose(model: THREE.Object3D) {
  const bone = (name: string) => model.getObjectByName('mixamorig' + name);
  const chest = bone('Spine');
  const legs = ['Left','Right'].map(side => ({
    hip: bone(side+'UpLeg'), knee: bone(side+'Leg'), foot: bone(side+'Foot'),
  }));
  const bones = [chest, ...legs.flatMap(l => [l.hip,l.knee,l.foot])]
    .filter((b): b is THREE.Object3D => !!b).map(b => ({ b, original: b.quaternion.clone() }));
  const forward = new THREE.Vector3(), right = new THREE.Vector3(), origin = new THREE.Vector3();
  const target = new THREE.Vector3(), local = new THREE.Vector3();
  const parent = new THREE.Quaternion(), turn = new THREE.Quaternion(), boot = new THREE.Quaternion();
  let active = false;
  const restY = model.position.y;
  return {
    restore() {
      if (!active) return;
      for (const {b,original} of bones) b.quaternion.copy(original);
      model.position.y = restY;
      active = false;
    },
    apply(lift: number, boarding: boolean, hit: number, scale: number, braced = 0) {
      if (!chest?.parent || !(lift > 0 || braced > 0) || scale <= 0) return;
      for (const {b,original} of bones) original.copy(b.quaternion);
      active = true;
      const weight = Math.max(braced, Math.min(1, lift / .018));
      const duck = Math.max(.48 * braced, Math.min(1, lift / SILL * 1.6));
      const sink = .012 * duck;
      model.position.y = restY - sink / scale;
      model.updateWorldMatrix(true,true);
      origin.setFromMatrixPosition(model.matrixWorld);
      forward.set(1,0,0).transformDirection(model.matrixWorld);
      right.set(0,0,1).transformDirection(model.matrixWorld);
      chest.parent.getWorldQuaternion(parent).invert();
      local.copy(right).applyQuaternion(parent);
      chest.quaternion.premultiply(turn.setFromAxisAngle(local, -.52 * duck + .38 * hit));
      const slope = (boarding ? 1 : -1) * SILL / DEPTH * Math.min(1, lift / .018);
      for (const {hip, knee, foot} of legs) {
        if (!hip || !knee || !foot) continue;
        target.setFromMatrixPosition(foot.matrixWorld);
        const offset = local.subVectors(target, origin).dot(forward) * slope;
        // Beyond either end, the deck and ground are flat. Keep the
        // animation's toe clearance as the free leg swings through.
        target.y += sink + Math.min(SILL-lift, Math.max(-lift, offset)) * weight;
        foot.getWorldQuaternion(boot);
        reachFor(hip, knee, foot, target, forward, weight);
        knee.getWorldQuaternion(parent).invert();
        turn.setFromAxisAngle(right, Math.atan(slope) * .55 * weight);
        foot.quaternion.copy(parent).multiply(turn).multiply(boot);
      }
    },
  };
}
