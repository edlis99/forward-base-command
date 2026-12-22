import * as THREE from 'three';
import type { FactionId } from '../game/factions';

type V = [number,number,number];
type Style = {
  head: 'cover' | 'cap' | 'helmet' | 'boonie' | 'watch' | 'scrim';
  lenses: 'raised' | 'shades' | 'clear' | 'none';
  pack: 'light' | 'field' | 'roll' | 'radio';
  face: number;
  tone: number;
  height: number;
  mask?: boolean;
  headset?: boolean;
};

// Cosmetic combinations only. Headgear never reserves a team position or
// implies a different weapon, ability, physical size or armour bonus.
export const styles: readonly Style[] = [
  {head:'cover', lenses:'raised', pack:'field', face:0, tone:1, height:1, headset:true},
  {head:'cap', lenses:'shades', pack:'light', face:1, tone:.83, height:.967, headset:true},
  {head:'helmet', lenses:'none', pack:'radio', face:2, tone:1.04, height:1.025, headset:true},
  {head:'boonie', lenses:'none', pack:'roll', face:4, tone:.92, height:.988},
  {head:'cover', lenses:'clear', pack:'light', face:3, tone:.8, height:1.014, mask:true},
  {head:'watch', lenses:'none', pack:'field', face:5, tone:1.07, height:.975, headset:true},
  {head:'scrim', lenses:'none', pack:'roll', face:1, tone:.94, height:1.018},
  {head:'helmet', lenses:'shades', pack:'field', face:0, tone:.89, height:.993, headset:true},
  {head:'cap', lenses:'none', pack:'radio', face:2, tone:.91, height:1.009, headset:true},
  {head:'scrim', lenses:'none', pack:'light', face:3, tone:.97, height:.98, headset:true},
  {head:'cover', lenses:'shades', pack:'field', face:4, tone:.86, height:1.012},
  {head:'watch', lenses:'none', pack:'roll', face:0, tone:1.02, height:1.024},
  {head:'helmet', lenses:'raised', pack:'light', face:5, tone:1.06, height:.986, headset:true},
  {head:'boonie', lenses:'shades', pack:'field', face:2, tone:.88, height:.969},
  {head:'helmet', lenses:'none', pack:'roll', face:3, tone:.99, height:1.017, headset:true},
  {head:'cover', lenses:'clear', pack:'radio', face:4, tone:.84, height:.996, headset:true},
];

/** Consecutive recruits get distinct kits. Derive solely from stable unit
 * identity, never from selection order, squad index or simulation RNG. */
export function personalKitIndex(id?:string) {
  if (!id) return 0;
  const n=/^unit_(\d+)$/.exec(id);
  if (n && Number.isSafeInteger(Number(n[1]))) return Math.max(0,Number(n[1])-1)%styles.length;
  let hash=0;
  for (const c of id) hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
  return hash%styles.length;
}

export function headgear(style:Style, faction:FactionId,
  draw:(geometry:THREE.BufferGeometry,paint:string)=>void) {
  const west=faction==='aster', {head,lenses}=style;
  const web=west?'#696648':'#82704f', strap=west?'#444833':'#544d36';
  const dark='#252921', rim='#383c31', tan=west?'#a19a75':'#b1996d';
  const cloth='print';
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
  } else if (head==='cap') {
    top(1.973,.109,.133,.103,strap);
    band(1.972,.111,.134,.026,strap);
    // Curved bill with rolled edge and stitched panel seams.
    const bill=new THREE.BoxGeometry(.196,.009,.117,14,1,4);
    const p=bill.getAttribute('position');
    for(let i=0;i<p.count;i++){
      const bend=(p.getX(i)/.098)**2;
      p.setXYZ(i,p.getX(i),p.getY(i)-.025*bend,p.getZ(i)-.037*bend);
    }
    bill.computeVertexNormals();
    draw(bill.rotateX(.103).translate(0,1.973,.157),strap);
    for(let s=0;s<6;s++){
      const a=s*Math.PI/3+.52;
      const seam=(t:number):V=>[.11*Math.sin(a)*Math.sin(t),1.973+.104*Math.cos(t),.134*Math.cos(a)*Math.sin(t)-.002];
      for(let j=0;j<6;j++)line(seam(j*.26),seam((j+1)*.26),.0014,web);
    }
    oval([0,2.078,0],[.011,.005,.011],web);
    box([0,2.008,.124],[.052,.029,.008],web,.37);
    box([0,2.008,.129],[.032,.006,.003],strap,.37);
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
  } else {
    top(1.964,.111,.134,.125,dark);
    band(1.977,.115,.137,.052,rim);
    for(let n=0;n<40;n++){
      const x=.115*Math.sin(n*Math.PI/20), z=.137*Math.cos(n*Math.PI/20)-.002;
      line([x,1.952,z],[x,2.001,z],.0018,dark);
    }
    box([0,1.974,.135],[.036,.022,.005],strap);
  }

  if(style.headset) {
    for(const s of [-1,1]){
      oval([s*.106,1.91,-.007],[.031,.057,.044],dark);
      oval([s*.122,1.911,-.007],[.021,.049,.038],web);
      box([s*.139,1.91,-.006],[.009,.041,.025],strap);
      line([s*.125,1.934,-.002],[s*.104,1.992,0],.006,dark);
    }
    line([.123,1.899,.022],[.093,1.862,.109],.004,dark);
    line([.093,1.862,.109],[.046,1.852,.134],.004,dark);
    oval([.038,1.852,.134],[.018,.01,.01],dark);
  }
  if(lenses!=='none'){
    const raised = lenses === 'raised';
    const y = raised ? 2.013 : 1.929, z = raised ? .135 : .105;
    const lens = lenses === 'clear' ? '#605d4b' : west ? '#233638' : '#453b2b';
    if(raised) band(y,.132,.146,.039,dark);
    for(const s of [-1,1]){
      const x = s*(raised ? .052 : .043);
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
      glass(raised ? .059 : .046,raised ? .035 : .023,.014,0,dark);
      glass(raised ? .051 : .041,raised ? .027 : .018,.011,.006,lens);
      box([x,y+.009,z+.017],[.028,.002,.001],west?'#8a9e99':'#b39969',0,s*.31,s*.07);
      if(!raised)line([s*.084,y,.092],[s*.102,y+.008,.002],.005,dark);
    }
    box([0,y+.004,z+.013],[.025,.009,.009],dark);
  }
  if(style.mask) {
    oval([0,1.852,.044],[.089,.075,.103],strap);
    for(let i=0;i<3;i++)box([0,1.84+i*.014,.146],[.057,.005,.003],rim);
  }
  // Shallow, overlapping folds hide the neck seam through head turns.
  const scarf = head==='boonie'||style.mask ? cloth : strap;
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
