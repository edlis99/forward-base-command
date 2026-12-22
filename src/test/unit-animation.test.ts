import { infantryPose, lowStances } from '../scene3d/infantryPose';
import { magazineFaces } from '../scene3d/magazine';
import { rampPose } from '../scene3d/rampPose';
import { personalKitIndex, styles } from '../scene3d/personalKit';
import { dressInfantry } from '../scene3d/fieldKit';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { retargetClips, QUATERNIUS_TO_MIXAMO } from '../scene3d/retargetClips';
import { splitTurret } from '../scene3d/turretSplit';
import { bakeRifleHold, reachFor, RIFLE, SOLDIER_RIGS, strideSpeed } from '../scene3d/soldierRig';

/** Parse a bundled GLB (the buffer is copied into this realm's ArrayBuffer, which GLTFLoader requires). */
async function load(name: string) {
  const file = readFileSync(join(process.cwd(), 'public/assets/factions', name));
  const data = new ArrayBuffer(file.byteLength);
  new Uint8Array(data).set(file);
  return new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>((resolve, reject) => new GLTFLoader().parse(data, '', resolve, reject));
}
const clean = THREE.PropertyBinding.sanitizeNodeName;
const direction = (bone: THREE.Object3D, child: THREE.Object3D) =>
  child.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3())).normalize();

describe('soldier animation transfer', () => {
  it('drives the Aster (Mixamo) skeleton with the Vostran clips: limbs point the same way', async () => {
    const source = await load('union-rifleman.glb'), target = await load('aster-rifleman-detailed.glb');
    expect(target.animations.length).toBe(0);
    const src = clone(source.scene), tgt = clone(target.scene);
    const clips = retargetClips(tgt, src, source.animations, QUATERNIUS_TO_MIXAMO);
    expect(clips.map(c => c.name)).toEqual(source.animations.map(c => c.name));
    // Chains checked: upper arms, forearms, thighs and shins on both sides.
    const chains: [string, string, string, string][] = [
      ['mixamorig:RightArm', 'mixamorig:RightForeArm', 'UpperArm.R', 'LowerArm.R'],
      ['mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'UpperArm.L', 'LowerArm.L'],
      ['mixamorig:RightForeArm', 'mixamorig:RightHand', 'LowerArm.R', 'Wrist.R'],
      ['mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'UpperLeg.L', 'LowerLeg.L'],
      ['mixamorig:RightLeg', 'mixamorig:RightFoot', 'LowerLeg.R', 'Foot.R'],
    ];
    const sm = new THREE.AnimationMixer(src), tm = new THREE.AnimationMixer(tgt);
    for (const name of ['Walk', 'Run', 'Idle_Gun_Pointing', 'Gun_Shoot', 'Death']) {
      const sc = source.animations.find(c => c.name.endsWith('|' + name))!, tc = clips.find(c => c.name === sc.name)!;
      sm.stopAllAction(); tm.stopAllAction();
      sm.clipAction(sc).play(); tm.clipAction(tc).play();
      for (const f of [.2, .5, .8]) {
        sm.setTime(sc.duration * f); tm.setTime(sc.duration * f);
        src.updateMatrixWorld(true); tgt.updateMatrixWorld(true);
        if (name === 'Idle_Gun_Pointing') {
          const chest = tgt.getObjectByName(clean('mixamorig:Spine2'))!;
          const neck = tgt.getObjectByName(clean('mixamorig:Neck'))!;
          expect(direction(chest,neck).y).toBeGreaterThan(.85);
        }
        for (const [tb, tc2, sb, sc2] of chains) {
          const t = direction(tgt.getObjectByName(clean(tb))!, tgt.getObjectByName(clean(tc2))!);
          const s = direction(src.getObjectByName(clean(sb))!, src.getObjectByName(clean(sc2))!);
          expect(t.dot(s), `${name} ${tb} at ${f}`).toBeGreaterThan(.97);
        }
      }
    }
  });
});

describe('individual infantry equipment', () => {
  it('keeps a stable look across reordering and varies faces within consecutive four-seat teams', () => {
    const ids = styles.map((_, i) => 'unit_' + (i+1));
    const looks = ids.map(personalKitIndex);
    expect(new Set(looks).size).toBe(styles.length);
    expect([...ids].reverse().map(personalKitIndex).reverse()).toEqual(looks);
    expect(new Set(styles.map(s => s.face)).size).toBe(6);
    for (let i=0; i<ids.length; i++) {
      const team = Array.from({length: 4}, (_, j) => styles[personalKitIndex('unit_' + (i+j+1))]);
      expect(new Set(team.map(s => s.face)).size).toBe(4);
    }
    expect(personalKitIndex()).toBe(0);
    expect(styles[personalKitIndex('campaign-recruit')]).toBeDefined();
  });

  it('shares each uniform across independent skeletons and keeps all head meshes attached to the head', async () => {
    const {scene: source} = await load('aster-rifleman-detailed.glb');
    const {scene: heads} = await load('field-heads.glb');
    const template = clone(source);
    const base = dressInfantry(template, 'aster', heads)!;
    const variants = new Set<THREE.BufferGeometry>();
    for (let k=0; k<styles.length; k++) {
      const model = clone(template);
      const body = dressInfantry(model, 'aster', heads, k, source)!;
      const next = dressInfantry(clone(template), 'aster', heads, k, source)!;
      const geo = body.geometry, attrs = geo.attributes;
      variants.add(geo);
      expect(next.geometry === geo).toBe(true);
      expect(next.skeleton.bones[0] === body.skeleton.bones[0]).toBe(false);
      expect(body.material === base.material).toBe(true);
      expect(geo.index!.array.every(i => i < attrs.position.count)).toBe(true);
      for (const attr of Object.values(attrs)) {
        expect(attr.count).toBe(attrs.position.count);
        expect(attr.array.every(Number.isFinite)).toBe(true);
      }
      const head = body.skeleton.bones.findIndex(b => b.name === 'mixamorigHead');
      // Rigid face vertices use the original vertex colours and a single bone.
      const face = heads.getObjectByName('Face' + styles[k].face) as THREE.Mesh;
      const p = face.geometry.attributes.position;
      let first = -1;
      for (let i=0; i<attrs.position.count; i++) {
        if (attrs.position.getX(i) === p.getX(0) && attrs.position.getY(i) === p.getY(0)
            && attrs.position.getZ(i) === p.getZ(0)) { first=i; break; }
      }
      expect(first).toBeGreaterThan(0);
      let bound = 0;
      for (let i=0; i<p.count; i++) {
        if (attrs.skinIndex.getX(first+i) === head && attrs.skinWeight.getX(first+i) === 1) bound++;
      }
      expect(bound).toBe(p.count);
    }
    expect(variants.size).toBe(styles.length);
    const other = dressInfantry(clone(template), 'vostran', heads, 0, source)!;
    expect(other.geometry === base.geometry).toBe(false);
    expect(other.material === base.material).toBe(false);
  });
});

describe('soldier gait and rifle hold', () => {
  /** A soldier as the game shows it: facing +X, 0.27 tall. */
  async function soldier(file: string, clipsFrom?: string) {
    const own = await load(file), source = clipsFrom ? await load(clipsFrom) : own;
    const scene = clone(own.scene);
    const clips = clipsFrom ? retargetClips(clone(own.scene), clone(source.scene), source.animations, QUATERNIUS_TO_MIXAMO) : own.animations;
    scene.rotation.y = Math.PI / 2;
    const root = new THREE.Group(); root.add(scene); root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root, true);
    root.scale.setScalar(.27 / (box.max.y - box.min.y)); root.updateMatrixWorld(true);
    return { root, clips };
  }
  it('fits both uniforms to the slope and restores the animation without accumulating rotations', async () => {
    const source = await load('aster-rifleman-detailed.glb');
    const heads = await load('field-heads.glb');
    for (const team of ['aster','vostran'] as const) {
      const body = clone(source.scene) as THREE.Group;
      dressInfantry(body,team,heads.scene);
      const parts: THREE.SkinnedMesh[] = [];
      body.traverse(o => { if (o instanceof THREE.SkinnedMesh) parts.push(o); });
      expect(parts).toHaveLength(1);
      const geometry = parts[0].geometry;
      expect(geometry.attributes.position.count).toBe(geometry.attributes.skinWeight.count);
      const model = new THREE.Group();
      body.rotation.y = Math.PI/2;
      body.scale.setScalar(.055);
      model.add(body);
      model.rotation.y = -.84;
      const chest = body.getObjectByName('mixamorigSpine')!;
      const leg = body.getObjectByName('mixamorigLeftLeg')!;
      const original = [chest.quaternion.clone(), leg.quaternion.clone()];
      const pose = rampPose(model);
      pose.apply(0,false,0,1,1);
      expect(chest.quaternion.angleTo(original[0])).toBeGreaterThan(.1);
      pose.restore();
      expect(chest.quaternion.equals(original[0])).toBe(true);
      expect(leg.quaternion.equals(original[1])).toBe(true);
      for (const boarding of [true,false]) {
        pose.apply(.043,boarding,0,1);
        expect(model.position.y).toBeLessThan(0);
        expect(chest.quaternion.angleTo(original[0])).toBeGreaterThan(.1);
        expect(leg.quaternion.angleTo(original[1])).toBeGreaterThan(.01);
        pose.restore();
        expect(chest.quaternion.equals(original[0])).toBe(true);
        expect(leg.quaternion.equals(original[1])).toBe(true);
        expect(model.position.y).toBe(0);
      }
    }
  });

  it('measures each clip\'s stride, so the legs can keep pace with the ground (no sliding feet)', async () => {
    const rigs = [
      { ...(await soldier('union-rifleman.glb')), feet: ['Foot.L', 'Foot.R'] },
      { ...(await soldier('aster-rifleman-detailed.glb', 'union-rifleman.glb')), feet: ['mixamorig:LeftFoot', 'mixamorig:RightFoot'] },
    ];
    for (const { root, clips, feet } of rigs) {
      const clip = (n: string) => clips.find(c => c.name.endsWith('|' + n))!;
      // Model units per second for a 0.27-tall soldier: walk ~1.3 m/s, run ~3 m/s.
      const walk = strideSpeed(root, clip('Walk'), feet, 'x'), run = strideSpeed(root, clip('Run'), feet, 'x');
      expect(walk).toBeGreaterThan(.15); expect(walk).toBeLessThan(.23);
      expect(run).toBeGreaterThan(.38); expect(run).toBeLessThan(.55);
      expect(strideSpeed(root, clip('Run_Left'), feet, 'z')).toBeGreaterThan(.38);
    }
  });
  it('reaches the arms to the rifle: two-bone IK puts the hand on the grip', async () => {
    const { root, clips } = await soldier('union-rifleman.glb');
    const mixer = new THREE.AnimationMixer(root.children[0]);
    mixer.clipAction(clips.find(c => c.name.endsWith('|Idle_Gun'))!).play(); mixer.update(0);
    root.updateMatrixWorld(true);
    const [a, b, w] = ['UpperArm.R', 'LowerArm.R', 'Wrist.R'].map(n => root.getObjectByName(clean(n))!);
    const shoulder = a.getWorldPosition(new THREE.Vector3());
    for (const offset of [new THREE.Vector3(.035, -.01, -.008), new THREE.Vector3(.03, -.035, -.01), new THREE.Vector3(.02, -.02, -.02)]) {
      const target = shoulder.clone().add(offset);
      reachFor(a, b, w, target, new THREE.Vector3(-.2, -.5, 1));
      root.updateMatrixWorld(true);
      expect(w.getWorldPosition(new THREE.Vector3()).distanceTo(target)).toBeLessThan(.001);
    }
  });
});

describe('baked two-handed rifle hold', () => {
  async function soldier(file: string, clipsFrom?: string) {
    const own = await load(file), source = clipsFrom ? await load(clipsFrom) : own;
    const clips = clipsFrom ? retargetClips(clone(own.scene), clone(source.scene), source.animations, QUATERNIUS_TO_MIXAMO) : own.animations;
    const scene = clone(own.scene);
    scene.rotation.y = Math.PI / 2;
    const root = new THREE.Group(); root.add(scene); root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root, true);
    root.scale.setScalar(.27 / (box.max.y - box.min.y)); root.updateMatrixWorld(true);
    return { root, clips };
  }
  it('keeps the sights up while kneeling and prone, and restores both arms after a magazine change', async () => {
    const {root,clips} = await soldier('aster-rifleman-detailed.glb','union-rifleman.glb');
    const template=new THREE.Group();
    template.add(root);
    const rig=SOLDIER_RIGS.aster;
    const {clips:baked,grip}=bakeRifleHold(template,clips,rig);
    const aim=baked.find(c=>c.name.endsWith('|Idle_Gun_Pointing'))!;
    const pair=lowStances(template,aim);
    expect(lowStances(template,aim)).toBe(pair);
    const model=clone(template);
    const mixer=new THREE.AnimationMixer(model);
    const bone=(s:string)=>model.getObjectByName('mixamorig'+s)!;
    const pos=(s:string)=>bone(s).getWorldPosition(new THREE.Vector3());
    const rifle=new THREE.Group(), mag=new THREE.Object3D();
    mag.name='detachable-magazine';
    rifle.add(mag);
    rifle.position.copy(grip.position); rifle.quaternion.copy(grip.quaternion); rifle.scale.copy(grip.scale);
    bone('RightHand').add(rifle);
    const pose=infantryPose(model,rifle);
    for (const clip of [aim,pair.kneel,pair.prone]) {
      mixer.stopAllAction(); mixer.clipAction(clip).play();
      for (const t of [.1,.45,.75]) {
        mixer.setTime(clip.duration*t); model.updateMatrixWorld(true);
        const barrel=new THREE.Vector3(1,0,0).transformDirection(rifle.matrixWorld);
        expect(barrel.x).toBeGreaterThan(.9);
        expect(Math.abs(barrel.y)).toBeLessThan(.16);
        if (clip===pair.kneel) {
          expect(pos('RightLeg').y).toBeLessThan(.04);
          expect(pos('LeftLeg').y).toBeGreaterThan(.06);
        }
        if (clip===pair.prone) {
          expect(pos('Head').y).toBeLessThan(.104);
          expect(pos('Head').x).toBeGreaterThan(pos('Hips').x+.06);
        }
        const start=pos('LeftHand'), wrist=pos('RightHand');
        const base={progress:.36,kick:0,hit:0,brake:0,side:1,fall:0,low:clip===pair.prone};
        pose.apply(base);
        expect(mag.position.y).toBeLessThan(-.024);
        expect(start.distanceTo(pos('LeftHand'))).toBeGreaterThan(.02);
        expect(pos('LeftHand').distanceTo(mag.getWorldPosition(new THREE.Vector3()))).toBeLessThan(.05);
        pose.restore();
        pose.apply({...base,progress:.49});
        expect(mag.visible).toBe(false);
        pose.restore();
        expect(mag.visible).toBe(true);
        expect(mag.position.length()).toBe(0);
        expect(pos('RightHand').distanceTo(wrist)).toBeLessThan(1e-6);
        expect(pos('LeftHand').distanceTo(start)).toBeLessThan(1e-6);
      }
    }
  });

  it.each(['ak74','scarl'])('splits the complete %s magazine without taking the receiver with it', async name=>{
    const {scene}=await load(name+'.glb');
    const bounds=new THREE.Box3().setFromObject(scene);
    const scale=.135/Math.max(...bounds.getSize(new THREE.Vector3()).toArray());
    const m=new THREE.Matrix4().makeScale(scale,scale,scale)
      .multiply(new THREE.Matrix4().setPosition(bounds.getCenter(new THREE.Vector3()).negate()));
    const mag=new THREE.Box3(), body=new THREE.Box3();
    scene.traverse(o=>{
      if (!(o instanceof THREE.Mesh)) return;
      const g=o.geometry.clone().applyMatrix4(m.clone().multiply(o.matrixWorld));
      const {fixed,magazine}=magazineFaces(g);
      expect(fixed.length+magazine.length).toBe(g.index?.count??g.attributes.position.count);
      for (const [indices,box] of [[fixed,body],[magazine,mag]] as const) {
        for (const i of indices) box.expandByPoint(new THREE.Vector3().fromBufferAttribute(g.attributes.position,i));
      }
    });
    expect(body.min.x).toBeLessThan(-.06);
    expect(body.max.x).toBeGreaterThan(.06);
    expect(mag.min.y).toBeLessThan(-.015);
    expect(mag.max.x-mag.min.x).toBeLessThan(.036);
    expect(mag.max.y).toBeGreaterThan(-.012);
  });

  it('keeps both hands on the rifle in every baked clip, frame by frame, for both soldiers', async () => {
    const soldiers = [
      { ...(await soldier('union-rifleman.glb')), rig: SOLDIER_RIGS.vostran },
      { ...(await soldier('aster-rifleman-detailed.glb', 'union-rifleman.glb')), rig: SOLDIER_RIGS.aster },
    ];
    for (const { root, clips, rig } of soldiers) {
      const { clips: baked, grip } = bakeRifleHold(root, clips, rig);
      expect(baked).toHaveLength(clips.length);
      // The game's soldier: a copy of the model, the rifle a child of the right wrist.
      const model = clone(root), bone = (n: string) => model.getObjectByName(clean(n))!;
      const rifle = new THREE.Object3D();
      rifle.position.copy(grip.position); rifle.quaternion.copy(grip.quaternion); rifle.scale.copy(grip.scale);
      bone(rig.right[2]).add(rifle);
      /** Middle of the palm: halfway from the wrist to the knuckles. */
      const palm = (side: 'right' | 'left') => {
        const knuckles = rig.fingers[side].slice(0, 4).map(c => bone(c[rig.knuckle]).getWorldPosition(new THREE.Vector3()));
        const k = knuckles.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(4);
        return bone(rig[side][2]).getWorldPosition(new THREE.Vector3()).lerp(k, .5);
      };
      const mixer = new THREE.AnimationMixer(model);
      for (const name of ['Idle_Gun', 'Walk', 'Run', 'Idle_Gun_Pointing', 'Gun_Shoot', 'Run_Left', 'Run_Back']) {
        const clip = baked.find(c => c.name.endsWith('|' + name))!;
        mixer.stopAllAction(); mixer.clipAction(clip).play();
        for (const f of [.1, .45, .8]) {
          mixer.setTime(clip.duration * f); model.updateMatrixWorld(true);
          // Both palms in the rifle's own frame (model units: the soldier is 0.27 tall).
          const toRifle = rifle.matrixWorld.clone().invert();
          const right = palm('right').applyMatrix4(toRifle), left = palm('left').applyMatrix4(toRifle);
          const at = `${rig.hips} ${name} at ${f}`;
          expect(right.distanceTo(RIFLE.grip), `${at}: right hand on the pistol grip`).toBeLessThan(.008);
          expect(left.x, `${at}: left hand ahead of the magazine`).toBeGreaterThan(RIFLE.guardFrom - .004);
          expect(left.x, `${at}: left hand on the handguard`).toBeLessThan(RIFLE.guardTo + .004);
          expect(Math.abs(left.y - RIFLE.guardY), `${at}: left hand under the handguard`).toBeLessThan(.008);
          expect(Math.abs(left.z), `${at}: left hand under the rifle`).toBeLessThan(.008);
        }
      }
      // Shouldered when aiming: the rifle points ahead (+X), level; at low ready, ahead and down.
      for (const [name, level] of [['Idle_Gun_Pointing', true], ['Walk', false]] as const) {
        const clip = baked.find(c => c.name.endsWith('|' + name))!;
        mixer.stopAllAction(); mixer.clipAction(clip).play(); mixer.setTime(clip.duration * .3); model.updateMatrixWorld(true);
        const barrel = new THREE.Vector3(1, 0, 0).transformDirection(rifle.matrixWorld);
        expect(barrel.x, `${rig.hips} ${name} points ahead`).toBeGreaterThan(level ? .9 : .6);
        if (level) expect(Math.abs(barrel.y)).toBeLessThan(.15);
        else expect(barrel.y).toBeLessThan(-.25);
      }
    }
  });
});

describe('tank turret split', () => {
  it('cuts the turret and gun out of the one-piece tank so they can turn', async () => {
    const tank = await load('tank-hull.glb');
    const root = clone(tank.scene);
    let before = 0;
    root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) before += (m.geometry.index?.count ?? 0) / 3; });
    const pivot = splitTurret(root);
    expect(pivot).not.toBeNull();
    let hull = 0, turret = 0;
    root.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const tris = (m.geometry.index?.count ?? 0) / 3;
      if (m.name === 'turret') turret += tris; else hull += tris;
    });
    // Every triangle kept, the turret a real share of them.
    expect(hull + turret).toBe(before);
    expect(turret).toBeGreaterThan(60);
    expect(hull).toBeGreaterThan(turret);
    // The gun (pointing -X in the file) belongs to the turret: it reaches far beyond the hull front.
    const turretMesh = pivot!.getObjectByName('turret') as THREE.Mesh;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(turretMesh), all = new THREE.Box3().setFromObject(root);
    expect(box.min.x).toBeCloseTo(all.min.x, 3);
    // Turning the turret moves the gun round the pivot, the hull stays put.
    pivot!.rotation.y = Math.PI / 2; root.updateMatrixWorld(true);
    const turned = new THREE.Box3().setFromObject(turretMesh);
    expect(turned.max.z - turned.min.z).toBeGreaterThan(box.max.z - box.min.z + 2);
  });
});
