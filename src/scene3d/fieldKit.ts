import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FactionId } from '../game/factions';

type Triple = [number, number, number];

/** Seamless irregular woodland patches and a stepped olive print. Baked once
 * per uniform, mipmapped so the fabric becomes a quiet midtone at a distance. */
function fabric(west: boolean) {
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  const palette = (west ? ['#373c2b','#5f533e','#626944','#858761','#a6a17b']
    : ['#393a2d','#53563a','#77744e','#9a8b61','#afa278']).map(c => new THREE.Color(c));
  let seed = west ? 905 : 317;
  const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const noise = Array.from({ length: 256 * 256 }, rand);
  function layer(x: number, y: number, n: number) {
    const u = x*n/size, v = y*n/size, i = Math.floor(u), j = Math.floor(v);
    const a = u-i, b = v-j;
    const value = (p: number, q: number) => noise[(p%n) + (q%n)*256];
    return (value(i,j)*(1-a)+value(i+1,j)*a)*(1-b) + (value(i,j+1)*(1-a)+value(i+1,j+1)*a)*b;
  }
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const u = west ? x : x & ~3, v = west ? y : y & ~3;
    const f = .48*layer(u,v,5) + .27*layer(u,v,11) + .17*layer(u,v,27) + .08*layer(u,v,73);
    const c = palette[f < .36 ? 0 : f < .455 ? 1 : f < .55 ? 2 : f < .655 ? 3 : 4];
    const weave = .85 + rand()*.23 + ((x ^ y) & 1)*.075;
    const i = (y*size+x)*4;
    pixels[i] = c.r*255*weave; pixels[i+1] = c.g*255*weave; pixels[i+2] = c.b*255*weave; pixels[i+3] = 255;
  }
  const t = new THREE.DataTexture(pixels, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
  return t;
}

/** All pieces are authored in the bundled BAMEN bind space, in which the
 * chest faces +Z. One shared skinned draw per body including the loadout. */
export function dressInfantry(source: THREE.Group, faction: FactionId) {
  const west = faction === 'aster';
  const parts: THREE.SkinnedMesh[] = [];
  source.traverse(o => { if (o instanceof THREE.SkinnedMesh) parts.push(o); });
  const body = parts[0];
  if (!body || !body.skeleton.bones.some(b => b.name === 'mixamorigHead')) return;
  const position: number[] = [], normal: number[] = [], color: number[] = [], uv: number[] = [];
  const joints: number[] = [], weights: number[] = [], indices: number[] = [];
  const web = west ? '#666747' : '#887a56', strap = west ? '#464835' : '#58553c';
  const seam = '#31332a', rubber = '#282a25', faded = west ? '#888768' : '#a69468';
  const canvas = 'print';
  const paint: Record<string, string> = {
    Clothes: canvas, Fabric: canvas, Iron: '#47463b', Armor: strap, Elements: web,
    Flesh: strap, Skin: '#433f35', Metal: '#575749', Boots: '#4d473b', Shoes: rubber, Glass: rubber,
  };
  function add(g: THREE.BufferGeometry, finish: string, joint?: string) {
    const p = g.attributes.position, n = g.attributes.normal;
    const base = position.length/3, index = body.skeleton.bones.findIndex(b => b.name === 'mixamorig'+joint);
    if (joint && index < 0) throw new Error('Missing loadout bone: ' + joint);
    const c = new THREE.Color(finish === canvas ? '#ffffff' : finish);
    for (let i=0; i<p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      position.push(x,y,z);
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      // Small irregular folds near knees and ankles catch and break the light.
      const ripple = finish === canvas && y < 1.16 ? .08*Math.sin(88*y+13*x+6*z)*Math.cos(14*y) : 0;
      const shade = (.78 + .22 * Math.min(1, y/.43)) * (.9 + .1*n.getY(i) + ripple);
      color.push(c.r*shade,c.g*shade,c.b*shade);
      // Fabric coordinates are locked to the rest mesh, including on elbows.
      uv.push(finish === canvas ? 3 + x*1.72 + z*1.22 : -1, y*1.92 + z*.58);
      if (joint) {
        joints.push(index,0,0,0); weights.push(1,0,0,0);
      } else {
        for (let k=0;k<4;k++) {
          joints.push(g.attributes.skinIndex.getComponent(i,k));
          weights.push(g.attributes.skinWeight.getComponent(i,k));
        }
      }
    }
    for (let i=0; i<(g.index?.count ?? p.count); i++) indices.push(base+(g.index?.getX(i) ?? i));
    if (joint) g.dispose();
  }
  for (const mesh of parts) {
    const key = (mesh.material as THREE.Material).name.replace('Soldier_', '');
    add(mesh.geometry, paint[key] ?? strap);
    if (mesh !== body) mesh.removeFromParent();
  }
  const head = 'Head', chest = 'Spine2', belt = 'Hips';
  function box(bone: string, at: Triple, size: Triple, shade: string, radius = 0, tilt = 0) {
    const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new THREE.BoxGeometry(...size);
    add(g.rotateZ(tilt).translate(...at), shade, bone);
  }
  // Covered helmet shell, edging, two-piece goggles, ear protection and mount.
  const cap = new THREE.SphereGeometry(1, 16, 8, 0, 2*Math.PI, 0, 1.65);
  add(cap.scale(west ? .165 : .177, .157, west ? .177 : .184).translate(0,1.965,-.01), canvas, head);
  const rim = new THREE.CylinderGeometry(1,1,.016,16);
  add(rim.scale(west ? .166 : .178,1,west ? .178 : .185).translate(0,1.956,-.01), strap, head);
  box(head,[0,1.917,.115],[.217,.073,.049],rubber,.014);
  for (const s of [-1,1]) {
    box(head,[s*.051,1.918,.14],[.088,.047,.012],west ? '#35484a' : '#534b33',.006);
    box(head,[s*.051,1.933,.147],[.067,.006,.003],west ? '#899895' : '#a99a6b');
    box(head,[s*.132,1.893,-.022],[.044,.11,.09],strap,.02);
    box(head,[s*.156,1.893,-.022],[.012,.063,.056],rubber,.005);
    box(head,[s*.151,1.994,-.004],[.016,.031,.129],seam);
    if (west) box(head,[s*.162,1.994,-.021],[.005,.014,.056],faded);
    // Sleeves, insignia tabs and small utility pockets on the upper arms.
    const arm = s===1 ? 'LeftArm' : 'RightArm';
    box(arm,[s*.325,1.611,-.023],[.088,.142,.133],canvas,.017,s*.65);
    box(arm,[s*.367,1.628,-.023],[.01,.066,.088],strap,0,s*.65);
    box(arm,[s*.369,1.637,-.022],[.012,.014,.059],west ? '#b6c4ac' : '#cbb16e',0,s*.65);
    box(chest,[s*.129,1.634,.119],[.058,.237,.051],web,.009,-s*.13);
    box(chest,[s*.126,1.661,.147],[.061,.049,.014],seam);
    box(chest,[s*.126,1.661,.155],[.043,.025,.004],faded);
    box(belt,[s*.192,1.18,.017],[.095,.148,.157],web,.015);
    box(belt,[s*.241,1.203,.017],[.009,.061,.14],strap);
  }
  box(belt,[0,1.2,-.003],[.398,.083,.32],strap,.034);
  box(belt,[0,1.2,.162],[.086,.059,.012],seam);
  box(belt,[0,1.2,.169],[.059,.034,.008],faded);
  if (west) {
    box(head,[0,2.01,.161],[.068,.086,.029],seam,.007);
    box(head,[0,2.005,.18],[.039,.056,.018],web);
  } else {
    box(head,[0,1.974,.132],[.2,.026,.097],web,.009);
  }
  // Plate carrier, webbing, magazines and radio.
  box(chest,[0,1.52,.124],[.331,.313,.094],web,.022);
  for (let k=0;k<4;k++) box(chest,[0,1.645-k*.043,.177],[.26,.019,.012],strap);
  for (const s of [-1,0,1]) {
    box(chest,[s*.105,1.445,.171],[.098,.177,.081],strap,.009);
    box(chest,[s*.105,1.493,.208],[.093,.082,.021],web,.009);
    box(chest,[s*.105,1.461,.221],[.023,.053,.005],faded);
  }
  box(chest,[-.164,1.58,.15],[.066,.146,.069],seam,.006);
  box(chest,[-.173,1.722,.146],[.009,.152,.009],rubber);
  const depth = west ? .152 : .197;
  box(chest,[0,1.527,-.197],[.35,.431,depth],strap,.038);
  box(chest,[0,1.513,-.18-depth/2],[.312,.317,.113],canvas,.027);
  for (const y of [1.435,1.578]) box(chest,[0,y,-.239-depth/2],[.31,.026,.015],strap);
  if (!west) add(new THREE.CylinderGeometry(.062,.062,.395,10).rotateZ(Math.PI/2).translate(0,1.754,-.214),web,chest);
  for (const x of [-.099,.099]) box(chest,[x,1.512,-.25-depth/2],[.027,.294,.012],web);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(joints,4));
  geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  geo.setIndex(indices);
  // A single white column outside the repeating print would bleed at low
  // mip levels. Instead, use negative U to identify unprinted equipment.
  const material = new THREE.MeshStandardMaterial({ map: fabric(west), vertexColors: true, roughness: .86 });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 cloth = texture2D(map, vMapUv).rgb;
      if (vMapUv.x > 0.) diffuseColor.rgb *= cloth;
    `);
  };
  body.geometry = geo;
  body.material = material;
  body.boundingBox = body.boundingSphere = null;
}
