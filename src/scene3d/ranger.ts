import * as THREE from 'three';
import type { FactionId } from '../game/factions';

import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type V = [number,number,number];
type Style = {head:'cover'|'cap'|'helmet'|'boonie'|'scrim'|'watch'; face:number; shades?:boolean};
const styles:Style[] = [
  {head:'cover',face:-1}, {head:'cap',face:1,shades:true},
  {head:'helmet',face:2}, {head:'boonie',face:4},
  {head:'watch',face:5}, {head:'cap',face:-1},
  {head:'scrim',face:0}, {head:'helmet',face:3,shades:true},
];
/** Consecutive recruits get distinct kits. Derive solely from stable unit
 * identity, never from selection order, squad index or simulation RNG. */
export function rangerLook(id?:string) {
  if (!id) return 0;
  const n=/^unit_(\d+)$/.exec(id);
  if (n && Number.isSafeInteger(Number(n[1]))) return Math.max(0,Number(n[1])-1)%styles.length;
  let hash=0;
  for (const c of id) hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
  return hash%styles.length;
}

function headgear(style:Style, faction:FactionId,
  draw:(geometry:THREE.BufferGeometry,paint:string)=>void) {
  const west=faction==='aster', {head}=style;
  const web=west?'#696648':'#82704f', strap=west?'#444833':'#544d36';
  const dark='#252921', rim='#383c31', tan=west?'#a19a75':'#b1996d';
  const cloth=west?'#51563b':'#786d4c';
  const box=(at:V,size:V,col:string,rx=0,ry=0,rz=0)=>{
    draw(new THREE.BoxGeometry(...size).rotateX(rx).rotateY(ry).rotateZ(rz).translate(...at),col);
  };
  const oval=(at:V,size:V,col:string)=>{
    draw(new THREE.SphereGeometry(1,14,9).scale(...size).translate(...at),col);
  };
  const line=(a:V,b:V,r:number,col:string)=>{
    const origin=new THREE.Vector3(...a),end=new THREE.Vector3(...b);
    const mid=origin.clone().lerp(end,.5), len=origin.distanceTo(end);
    const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),end.sub(origin).normalize());
    draw(new THREE.CylinderGeometry(r,r,len,5).applyQuaternion(q).translate(mid.x,mid.y,mid.z),col);
  };
  const band=(y:number,x:number,z:number,h:number,col:string)=>{
    draw(new THREE.CylinderGeometry(1,.995,h,22).scale(x,1,z).translate(0,y,-.002),col);
  };
  const top=(y:number,x:number,z:number,h:number,col:string)=>{
    draw(new THREE.SphereGeometry(1,22,9,0,Math.PI*2,0,Math.PI/2+.07)
      .scale(x,h,z).translate(0,y,-.002),col);
  };
  const helmet=head==='cover'||head==='scrim'||head==='helmet';

  if (helmet) {
    const paint=head==='helmet'?strap:cloth;
    // Curved edge above the ears, with a lowered lip at the back.
    const shell=new THREE.SphereGeometry(1,24,10,0,Math.PI*2,0,1.81);
    const p=shell.getAttribute('position');
    for (let i=0;i<p.count;i++) {
      const z=p.getZ(i),y=p.getY(i);
      p.setY(i,y+Math.min(0,z)*.32*(1-y));
    }
    shell.computeVertexNormals();
    draw(shell.scale(.127,.113,.144).translate(0,1.988,-.009),paint);
    band(1.969,.128,.145,.012,rim);
    box([0,2.011,.133],[.053,.066,.015],dark,.26);
    box([0,2.008,.144],[.031,.04,.012],web,.26);
    box([0,2.002,-.145],[.095,.06,.025],strap,-.3);
    for(const s of [-1,1]) {
      box([s*.123,1.992,0],[.013,.028,.12],rim,0,0,-s*.13);
      box([s*.131,1.992,.007],[.005,.014,.065],web);
      for(const z of [-.035,0,.035])box([s*.135,1.992,z],[.003,.009,.009],dark);
      line([s*.101,1.972,.04],[s*.085,1.866,.067],.007,strap);
      line([s*.103,1.963,-.052],[s*.085,1.866,.067],.007,strap);
      line([s*.085,1.866,.067],[s*.053,1.8,.079],.007,strap);
    }
    if(head==='scrim') {
      // Strips attached to the shell, following the crown contour.
      for(let n=0;n<40;n++) {
        const a=n*2.4, tilt=.36+(n%10)*.123;
        const x=Math.sin(tilt)*Math.sin(a),z=Math.sin(tilt)*Math.cos(a);
        box([x*.13,1.99+Math.cos(tilt)*.119,z*.15-.01],[.018,.052,.009],
          [strap,web,'#565635','#42472b',tan][n%5],Math.PI/2-tilt,a,n*.24);
      }
    }
  } else if (head==='boonie') {
    top(2.004,.117,.146,.07,cloth);
    band(1.986,.119,.149,.061,cloth);
    band(1.979,.12,.15,.024,strap);
    const brim=new THREE.CylinderGeometry(1,1,.009,30);
    const p=brim.getAttribute('position');
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i);
      p.setY(i,p.getY(i)+.026*x*x-.018*z*z+.008*Math.sin(6*x+2*z));
    }
    brim.computeVertexNormals();
    draw(brim.scale(.181,1,.199).translate(0,1.959,-.004),cloth);
    for (const s of [-1,1]) line([s*.1,1.95,-.005],[s*.043,1.769,.1],.0025,web);
  } else if (head==='watch') {
    top(1.964,.111,.134,.125,dark);
    band(1.977,.115,.137,.052,rim);
    for(let n=0;n<40;n++){
      const x=.115*Math.sin(n*Math.PI/20), z=.137*Math.cos(n*Math.PI/20)-.002;
      line([x,1.952,z],[x,2.001,z],.0018,dark);
    }
    box([0,1.974,.135],[.036,.022,.005],strap);
  }

  if(style.shades){
    const y = 1.929, z = .105;
    const lens = west ? '#233638' : '#453b2b';
    for(const s of [-1,1]){
      const x = s*(.043);
      const glass = (w:number,h:number,d:number,offset:number,paint:string) => {
        const g = new THREE.SphereGeometry(1,14,9);
        const p = g.getAttribute('position');
        for (let i=0;i<p.count;i++) {
          const u=p.getX(i),v=p.getY(i);
          const edge = (f:number) => Math.sign(f) * Math.pow(Math.abs(f),.62);
          p.setX(i,edge(u) * (1+.075*v));
          p.setY(i,edge(v)+s*u*.12);
        }
        g.computeVertexNormals();
        draw(g.scale(w,h,d).rotateY(.31*s).translate(x,y,z+offset),paint);
      };
      glass(.046,.023,.014,0,dark);
      glass(.041,.018,.011,.006,lens);
      box([x,y+.009,z+.017],[.028,.002,.001],west?'#8a9e99':'#b39969',0,s*.31,s*.07);
      line([s*.084,y,.092],[s*.102,y+.008,.002],.005,dark);
    }
    box([0,y+.004,z+.013],[.025,.009,.009],dark);
  }
  if (style.face < 0) return;
  // Shallow, overlapping folds hide the neck seam through head turns.
  const scarf = head==='boonie' ? cloth : strap;
  const collar = new THREE.CylinderGeometry(.097,.111,.088,21,6,true);
  const p = collar.getAttribute('position');
  for (let i=0;i<p.count;i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const fold = 1+.038*Math.cos(y*211);
    p.setXYZ(i,x*fold,y+.11*x-.008*Math.sin(29*x+13*z),z*fold*1.04);
  }
  collar.computeVertexNormals();
  draw(collar.translate(0,1.761,.002),scarf);
  oval([0,1.765,0],[.101,.039,.102],scarf);
}

/** Store the inverse rest transform before the template is posed by the mixer. */
export function prepareRanger(root:THREE.Object3D) {
  root.updateMatrixWorld(true);
  const head = root.getObjectByName('mixamorigHead')!;
  const mount = new THREE.Group();
  mount.name = 'ranger-kit';
  head.matrixWorld.clone().invert().decompose(mount.position,mount.quaternion,mount.scale);
  head.add(mount);
}

const clothMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.88});
const hats=new Map<string,THREE.BufferGeometry>();
const tints=new WeakMap<THREE.MeshStandardMaterial,Map<string,THREE.MeshStandardMaterial>>();
function tinted(base:THREE.MeshStandardMaterial,faction:FactionId,look:number) {
  let variants=tints.get(base);
  if(!variants) {variants=new Map();tints.set(base,variants);}
  const key=faction+look;
  if(!variants.has(key)){
    const m=base.clone();
    const tone=[1.05,.86,1.14,.94,.96,1.08,.88,1.02][look];
    if(faction==='vostran')m.color.setRGB(1.31,1.04,.76);
    m.color.multiplyScalar(tone);
    m.metalness*=.32;
    variants.set(key,m);
  }
  return variants.get(key)!;
}

export function fitRanger(root:THREE.Object3D,faction:FactionId,faces:THREE.Group,look:number){
  const style=styles[look];
  root.traverse(o=>{
    if(!(o instanceof THREE.Mesh))return;
    if(['RangerPart0','RangerPart1','RangerPart2'].includes(o.name))o.visible=style.face<0;
    if(o.name==='RangerPart7')o.visible=style.head==='cap';
    if(o.name==='RangerPart8')o.visible=style.head!=='boonie'&&style.head!=='scrim';
    if(o.material instanceof THREE.MeshStandardMaterial && !o.material.name.endsWith('Head'))
      o.material=tinted(o.material,faction,look);
  });
  const mount=root.getObjectByName('ranger-kit')!;
  const key=faction+look;
  if(!hats.has(key)){
    const pieces:THREE.BufferGeometry[]=[];
    headgear(style,faction,(g,colour)=>{
      const c=new THREE.Color(colour);
      const geo=g.index?g.toNonIndexed():g;
      geo.deleteAttribute('uv');
      const p=geo.getAttribute('position');
      const colors=new THREE.BufferAttribute(new Float32Array(p.count*3),3);
      for(let i=0;i<p.count;i++)colors.setXYZ(i,c.r,c.g,c.b);
      geo.setAttribute('color',colors);
      pieces.push(geo);
    });
    if(pieces.length) hats.set(key,mergeGeometries(pieces));
  }
  const add=(g:THREE.BufferGeometry)=>{
    const mesh=new THREE.Mesh(g,clothMaterial);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.scale.setScalar(.91);
    mesh.position.set(0,1.728-1.928*.91,.003);
    mount.add(mesh);
  };
  if(style.face>=0)add((faces.getObjectByName('Face'+style.face) as THREE.Mesh).geometry);
  const gear=hats.get(key);
  if(gear)add(gear);
}
