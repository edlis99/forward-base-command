import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { headgear, styles } from './personalKit';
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

// A single cloth map and shader per faction. All kit variants keep the
// same animation rig, so they can share the rifle clips and grip solution.
const materials = new Map<FactionId, THREE.MeshStandardMaterial>();
const uniforms = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

function skinnedParts(root: THREE.Object3D) {
  const parts: THREE.SkinnedMesh[] = [];
  root.traverse(o => { if (o instanceof THREE.SkinnedMesh) parts.push(o); });
  return parts;
}

/** Pass an undressed clone to build the template, or the original asset
 * as the last argument to outfit a clone of the normalized template. */
export function dressInfantry(model: THREE.Object3D, faction: FactionId, heads: THREE.Group, look = 0, source = model) {
  const parts = skinnedParts(source);
  const target = model === source ? parts : skinnedParts(model);
  const body = target[0];
  if (!body || !parts[0]?.skeleton.bones.some(b => b.name === 'mixamorigHead')) return;
  const raw = parts[0].geometry;
  let cache = uniforms.get(raw);
  if (!cache) { cache = new Map(); uniforms.set(raw, cache); }
  const key = [heads.uuid, faction, look].join('/');
  let geometry = cache.get(key);
  if (!geometry) {
    geometry = buildUniform(parts, faction, heads, look);
    cache.set(key, geometry);
  }
  for (const extra of target.slice(1)) extra.removeFromParent();
  body.geometry = geometry;
  body.material = uniformMaterial(faction);
  body.boundingBox = body.boundingSphere = null;
  return body;
}

/** All pieces are authored in the bundled BAMEN bind space, in which the
 * chest faces +Z. One shared skinned draw per body including the loadout. */
function buildUniform(parts: THREE.SkinnedMesh[], faction: FactionId, heads: THREE.Group, look: number) {
  const west = faction === 'aster';
  const style = styles[look];
  const body = parts[0];
  const face = heads.getObjectByName('Face' + style.face);
  if (!(face instanceof THREE.Mesh)) throw new Error('Missing infantry face ' + style.face);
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
    const index = body.skeleton.bones.findIndex(b => b.name === 'mixamorig'+joint);
    if (joint && index < 0) throw new Error('Missing loadout bone: ' + joint);
    const tint = finish === 'face' ? g.attributes.color : null;
    const c = new THREE.Color(finish === canvas || tint ? '#ffffff' : finish);
    const remap = new Int32Array(p.count);
    for (let i=0; i<p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // Remove the original integrated mask and helmet, keeping shoulder pads.
      if (!joint && y > 1.774 && Math.abs(x) < .189) { remap[i] = -1; continue; }
      remap[i] = position.length / 3;
      // Slight variation through the jacket and thigh cut, outside the rig.
      const fit = Math.max(0, 1 - Math.abs(y-1.25)*2.1);
      const width = Math.abs(x) < .24 && !joint ? 1 + fit * (1.17-style.tone) * .32 : 1;
      position.push(x*width,y,z);
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      // Small irregular folds near knees and ankles catch and break the light.
      const ripple = finish === canvas && y < 1.16 ? .08*Math.sin(88*y+13*x+6*z)*Math.cos(14*y) : 0;
      const shade = (.78 + .22 * Math.min(1, y/.43)) * (.9 + .1*n.getY(i) + ripple);
      if (tint) color.push(tint.getX(i),tint.getY(i),tint.getZ(i));
      else {
        const value = finish === canvas ? shade * style.tone : shade;
        color.push(c.r*value,c.g*value,c.b*value);
      }
      // Fabric coordinates are locked to the rest mesh, including on elbows.
      uv.push(finish === canvas ? 3 + x*1.72 + z*1.22 + .113*look : -1, y*1.92 + z*.58 + .173*look);
      if (joint) {
        joints.push(index,0,0,0); weights.push(1,0,0,0);
      } else {
        for (let k=0;k<4;k++) {
          joints.push(g.attributes.skinIndex.getComponent(i,k));
          weights.push(g.attributes.skinWeight.getComponent(i,k));
        }
      }
    }
    const at = (i: number) => remap[g.index?.getX(i) ?? i];
    for (let i=0; i<(g.index?.count ?? p.count); i+=3) {
      const a = at(i), b = at(i+1), c = at(i+2);
      if (a >= 0 && b >= 0 && c >= 0) indices.push(a,b,c);
    }
    if (joint && !tint) g.dispose();
  }
  for (const mesh of parts) {
    const key = (mesh.material as THREE.Material).name.replace('Soldier_', '');
    add(mesh.geometry, paint[key] ?? strap);
  }
  const head = 'Head', chest = 'Spine2', belt = 'Hips';
  function box(bone: string, at: Triple, size: Triple, shade: string, radius = 0, tilt = 0) {
    const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new THREE.BoxGeometry(...size);
    add(g.rotateZ(tilt).translate(...at), shade, bone);
  }
  add(face.geometry,'face',head);
  headgear(style, faction, (g, paint) => add(g, paint, head));
  for (const s of [-1,1]) {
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
  box(belt,[0,1.2,-.003],[.398,.073,.301],strap,.024);
  for (const x of [-.137,-.084,.084,.137]) {
    box(belt,[x,1.2,.15],[.027,.085,.011],web,.003);
    box(belt,[x,1.209,.156],[.021,.015,.003],faded);
  }
  box(belt,[0,1.2,.162],[.086,.059,.012],seam);
  box(belt,[0,1.2,.169],[.059,.034,.008],faded);
  // Plate carrier, webbing, magazines and radio.
  box(chest,[0,1.52,.124],[.331,.313,.094],web,.022);
  for (const x of [-.145,.145]) box(chest,[x,1.523,.17],[.012,.259,.009],strap);
  for (const k of [-1,0,1]) {
    box(chest,[k*.084,1.609,.184],[.01,.083,.006],web);
  }
  for (let k=0;k<4;k++) box(chest,[0,1.645-k*.043,.177],[.26,.019,.012],strap);
  for (const s of [-1,0,1]) {
    box(chest,[s*.105,1.445,.171],[.098,.177,.081],strap,.009);
    box(chest,[s*.105,1.493,.208],[.093,.082,.021],web,.009);
    box(chest,[s*.105,1.461,.221],[.023,.053,.005],web);
    box(chest,[s*.105,1.452,.225],[.016,.016,.005],seam);
    box(chest,[s*.105,1.5,.219],[.079,.009,.004],faded);
    box(chest,[s*.105,1.535,.192],[.073,.022,.021],rubber,.004);
  }
  box(chest,[-.164,1.58,.15],[.066,.146,.069],seam,.006);
  box(chest,[-.173,1.722,.146],[.009,.152,.009],rubber);
  if (style.pack === 'radio' || style.headset) {
    box(chest,[-.11,1.644,.182],[.059,.063,.029],seam,.006);
    for (let i=0;i<4;i++) box(chest,[-.11,1.626+i*.009,.197],[.039,.004,.003],web);
  }
  const light = style.pack === 'light';
  const depth = light ? .102 : west ? .152 : .197;
  const width = light ? .256 : .35, height = light ? .29 : .431;
  box(chest,[0,1.527,-.197],[width,height,depth],strap,.038);
  box(chest,[0,1.513,-.18-depth/2],[width-.038,height-.114,.113],canvas,.027);
  for (const y of [1.459,1.578]) box(chest,[0,y,-.239-depth/2],[width-.04,.026,.015],strap);
  if (style.pack === 'roll') {
    const roll = (r: number, w: number, x: number, paint: string) =>
      add(new THREE.CylinderGeometry(r,r,w,12).rotateZ(Math.PI/2).translate(x,1.776,-.231),paint,chest);
    roll(.063,.411,0,web);
    for (const x of [-.114,.114]) roll(.066,.028,x,seam);
  } else if (style.pack === 'radio') {
    box(chest,[.134,1.7,-.252],[.083,.177,.09],seam,.011);
    box(chest,[.137,1.91,-.251],[.009,.302,.009],rubber);
    box(chest,[.137,2.067,-.251],[.012,.025,.012],seam);
  }
  for (const x of [-.081,.081]) box(chest,[x,1.512,-.25-depth/2],[.027,height-.137,.012],web);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(color,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(joints,4));
  geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  geo.setIndex(indices);
  return geo;
}

function uniformMaterial(faction: FactionId) {
  const existing = materials.get(faction);
  if (existing) return existing;
  // A single white column outside the repeating print would bleed at low
  // mip levels. Instead, use negative U to identify unprinted equipment.
  const material = new THREE.MeshStandardMaterial({ map: fabric(faction === 'aster'), vertexColors: true, roughness: .86 });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 cloth = texture2D(map, vMapUv).rgb;
      if (vMapUv.x > 0.) diffuseColor.rgb *= cloth;
    `);
  };
  materials.set(faction, material);
  return material;
}
