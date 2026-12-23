import * as T from 'three';
import { reachFor } from './soldierRig';

/** Build a planted two-foot stance on the Ranger's own rest skeleton.
 * Keep the original breathing and shoulder rotation above the waist. */
export function plantRanger(root:T.Object3D, clips:T.AnimationClip[]) {
  const bone=(name:string)=>root.getObjectByName('mixamorig'+name)!;
  const pelvis=bone('Hips');
  root.updateMatrixWorld(true);
  const position=pelvis.getWorldPosition(new T.Vector3());
  position.y-=.034;
  pelvis.position.copy(pelvis.parent!.worldToLocal(position));
  pelvis.updateMatrixWorld(true);
  const stance=[pelvis];
  for(const [side,sign] of [['Left',1],['Right',-1]] as const) {
    const thigh=bone(side+'UpLeg'), knee=bone(side+'Leg'), boot=bone(side+'Foot');
    const toeOut=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),sign*.12);
    const level=toeOut.multiply(boot.getWorldQuaternion(new T.Quaternion()));
    const ankle=new T.Vector3(sign*.187,.126,sign*.121-.041);
    reachFor(thigh,knee,boot,ankle,new T.Vector3(sign*.23,0,1));
    boot.quaternion.copy(knee.getWorldQuaternion(new T.Quaternion()).invert().multiply(level));
    stance.push(thigh,knee,boot);
  }
  for(const clip of clips){
    if(!/(?:^|\|)(Idle_Gun|Idle_Gun_Pointing|Idle_Gun_Shoot|Gun_Shoot|HitRecieve|HitRecieve_2)$/.test(clip.name))continue;
    const hips=clip.tracks.find(t=>t.name===pelvis.name+'.quaternion')!;
    const spine=clip.tracks.find(t=>t.name===bone('Spine').name+'.quaternion')!;
    const rest=pelvis.quaternion.clone().invert();
    const local=new T.Quaternion(),delta=new T.Quaternion();
    for(let i=0;i<spine.values.length;i+=4){
      delta.set(hips.values[i],hips.values[i+1],hips.values[i+2],hips.values[i+3]).premultiply(rest);
      local.set(spine.values[i],spine.values[i+1],spine.values[i+2],spine.values[i+3]).premultiply(delta);
      spine.values.set(local.toArray(), i);
    }
    const names=new Set(stance.map(b=>b.name));
    clip.tracks=clip.tracks.filter(t=>!names.has(t.name.split('.')[0]));
    for(const b of stance)clip.tracks.push(new T.QuaternionKeyframeTrack(b.name+'.quaternion',[0],b.quaternion.toArray()));
    clip.tracks.push(new T.VectorKeyframeTrack(pelvis.name+'.position',[0],pelvis.position.toArray()));
  }
  return clips;
}
