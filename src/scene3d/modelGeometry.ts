import { DEPTH, SILL } from '../game/rampGeometry';
import * as THREE from 'three';
import { FACTIONS, type FactionId } from '../game/factions';

type XYZ = [number, number, number];
type Part = 'tank' | 'tankTop' | 'apc' | 'ramp' | 'ramSleeves' | 'ramRods' | 'rampLamps' | 'apcTop' | 'hub' | 'helicopter' | 'infantry' | 'tankSmall' | 'apcSmall';

/**
 * Bake the rigid pieces of each model together once. Only parts that move
 * independently get separate draws. Colours are linear, with a little baked
 * dirt underneath and bright wear on upward-facing bevels.
 */
class Body {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  add(g: THREE.BufferGeometry, at: XYZ, color: string, rotation?: XYZ) {
    if (rotation) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation)));
    g.translate(...at);
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), base = this.positions.length / 3;
    const c = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      this.positions.push(p.getX(i), p.getY(i), p.getZ(i));
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i));
      const lift = .86 + Math.max(0, n.getY(i)) * .2 + Math.min(.09, p.getY(i) * .54);
      this.colors.push(c.r * lift, c.g * lift, c.b * lift);
    }
    for (let i = 0; i < (g.index?.count ?? p.count); i++) this.indices.push(base + (g.index?.getX(i) ?? i));
    g.dispose();
  }

  box(at: XYZ, size: XYZ, color: string, rotation?: XYZ) {
    this.add(new THREE.BoxGeometry(...size), at, color, rotation);
  }

  disc(at: XYZ, radius: number, height: number, color: string, rotation?: XYZ, sides = 12) {
    this.add(new THREE.CylinderGeometry(radius, radius, height, sides), at, color, rotation);
  }

  /** Bevelled outline in plan view. The lip slopes inwards towards the roof. */
  shell(at: XYZ, size: XYZ, color: string, cut: number, inset: number) {
    const [x, y, z] = size;
    const shape = new THREE.Shape();
    const outline = [[-x / 2 + cut, -z / 2], [x / 2 - cut, -z / 2], [x / 2, -z / 2 + cut], [x / 2, z / 2 - cut],
      [x / 2 - cut, z / 2], [-x / 2 + cut, z / 2], [-x / 2, z / 2 - cut], [-x / 2, -z / 2 + cut]];
    outline.forEach(([a, b], i) => { if (!i) shape.moveTo(a, b); else shape.lineTo(a, b); });
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: y, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) > 0 ? inset : 0;
      pos.setXYZ(i, pos.getX(i) * (1 - t), pos.getY(i) - y / 2, pos.getZ(i) * (1 - t));
    }
    g.computeVertexNormals();
    this.add(g, at, color);
  }

  finish() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}

const across: XYZ = [Math.PI / 2, 0, 0];
const rubber = '#202424', seam = '#303630', glass = '#26424b', lens = '#84acb4', dust = '#938269';
const sides = [-1, 1];
const cache = new Map<string, THREE.BufferGeometry>();

/** Model units before the scene's per-type scale. Tank bounds and ring centre are measured from tank-hull.glb. */
export function bodyGeometry(faction: FactionId, part: Part) {
  const key = faction + '/' + part;
  const cached = cache.get(key);
  if (cached) return cached;
  const b = new Body(), west = faction === 'aster', f = FACTIONS[faction];
  const base = f.armor, kit = f.kit, edge = west ? '#79816b' : '#908b6d', cloth = west ? '#69725b' : '#918462';
  const accent = west ? '#cbdfdb' : '#dbaa64';
  const roof = west ? .32 : .25;

  if (part === 'tank') {
    for (const s of sides) {
      // The old trim was wider and taller than the entire model.
      b.box([-.105,.092,s*.182], [.575,.058,.013], seam);
      for (let i = 0; i < 7; i++) {
        const x = -.349 + i * .081;
        b.box([x,.098,s*.19], [.077,.059,.009], i % 3 === 1 ? edge : base);
        b.box([x,.12,s*.196], [.052,.004,.004], kit);
      }
      for (let i = 0; i < 6; i++) {
        const x = -.309 + i * .084;
        b.disc([x,.042,s*.169], .03, .009, kit, across);
        b.disc([x,.042,s*.175], .017, .005, dust, across);
        b.disc([x,.042,s*.179], .009, .004, seam, across);
      }
      b.box([-.11,.138,s*.16], [.53,.007,.035], base);
      b.box([.149,.139,s*.124], [.041,.014,.047], kit);
      b.box([.171,.139,s*.124], [.004,.01,.031], '#e8d9b4');
      b.box([-.409,.111,s*.128], [.011,.014,.031], '#a7422e');
      b.box([-.315,.15,s*.112], [.093,.034,.057], cloth);
      for (const x of [-.339,-.294]) b.box([x,.151,s*.112], [.007,.036,.059], kit);
    }
    b.box([-.322,.14,0], [.111,.008,.137], seam);
    for (let i = 0; i < 8; i++) b.box([-.369 + i*.013,.146,0], [.007,.007,.132], edge);
    for (const s of sides) b.box([.095,.138,s*.06], [.104,.011,.078], base, [0,0,-.045]);
    b.box([.106,.145,0], [.067,.006,.02], accent);
  } else if (part === 'tankTop') {
    if (west) {
      b.shell([-.117,.168,0], [.294,.074,.248], base, .061, .12);
      b.shell([-.237,.175,0], [.109,.059,.223], kit, .021, .04);
    } else {
      b.disc([-.116,.165,0], .121,.059, base, undefined, 16);
      b.shell([-.21,.17,0], [.106,.045,.198], cloth, .025,.1);
    }
    for (const s of sides) {
      b.box([-.165,.169,s*.119], [.135,.049,.016], base);
      b.box([-.175,.17,s*.128], [.047,.017,.002], accent);
      for (let i = 0; i < 3; i++) b.box([-.222 + i*.041,.193,s*.11], [.031,.019,.027], i === 1 ? edge : kit);
      b.box([-.217,.245,s*.076], [.003,.113,.003], seam);
    }
    b.disc([-.169,.208,0], .049,.015, seam);
    b.disc([-.169,.218,0], .044,.009, base);
    b.box([-.17,.225,0], [.034,.007,.005], edge);
    b.shell([-.077,.211,-.061], [.047,.038,.049], kit,.007,.12);
    b.box([-.054,.218,-.061], [.004,.014,.032], glass);
    b.box([-.052,.222,-.061], [.003,.003,.031], lens);
    // Cloth, straps and the dark edge around the rear stowage shelf.
    b.box([-.265,.184,0], [.048,.038,.177], seam);
    b.disc([-.264,.205,0],.022,.151,cloth,across);
    for (const s of sides) b.disc([-.264,.205,s*.052],.023,.008,kit,across);
  } else if (part === 'apc') {
    b.shell([-.02,roof,0], [.537,.018,.294], base, .022,.03);
    for (const s of sides) {
      b.box([-.028,.193,s*.164], [.65,.033,.072], seam);
      b.box([-.03,.21,s*.175], [.65,.016,.063], base);
      for (let i=0; i<4; i++) {
        const x = -.251 + .153*i;
        b.box([x,.232,s*.161], [.142,.046,.023], i % 3 ? base : edge);
        b.box([x,.242,s*.174], [.086,.004,.005], kit);
      }
      b.box([-.238,.232,s*.174], [.048,.022,.003], accent);
      b.box([-.25,roof+.07,s*.117], [.004,.153,.004], seam);
      b.box([-.36,.164,s*.125], [.012,.029,.026], '#a84837');
      b.box([.358,.18,s*.095], [.041,.022,.041], '#e7d8ac');
      b.box([-.288,roof+.009,s*.068], [.086,.043,.081], cloth);
      for (const x of [-.308,-.266]) b.box([x,roof+.009,s*.068], [.009,.045,.083], kit);
    }
    // Recessed rear opening and rubber seals behind the hinged ramp.
    const lintel = .308;
    const centre = (lintel + .101) / 2;
    // A real recess from the hinge to the forward bulkhead. Side seats
    // leave the centre aisle clear for a soldier crossing the sill.
    const ceiling = lintel;
    b.box([-.252,.098,0], [.218,.011,.31], kit);
    b.box([-.249,ceiling,0], [.217,.013,.193], base);
    b.box([-.153,.2,0], [.01,.20,.187], '#272d27');
    b.box([-.16,.193,0], [.009,.159,.119], '#41473e');
    b.box([-.166,.216,0], [.006,.049,.066], '#131b1c');
    b.box([-.17,.178,.032], [.006,.006,.035], '#9b9d88');
    for (let i=0; i<10; i++) b.box([-.349+i*.02,.104,0],[.004,.003,.12], '#52564e');
    for (const s of sides) {
      b.box([-.251,centre,.125*s],[.211,lintel-.101,.06], base);
      b.box([-.249,(ceiling+.103)/2,s*.091],[.19,ceiling-.103,.009], '#474b42');
      b.box([-.309,.179,s*.118],[.082,.143,.056],base);
      for (const x of [-.208,-.292]) {
        b.box([x,.137,s*.07],[.073,.022,.038], '#393b2f');
        b.box([x,.19,s*.081],[.072,.081,.014], '#454738',[s*.08,0,0]);
        for (const dx of [-.018,.018]) b.box([x+dx,.194,s*.072],[.008,.076,.004],rubber);
        b.box([x,.129,s*.06],[.01,.047,.01],seam);
      }
      b.box([-.358,.165,s*.126],[.019,.043,.037],rubber);
      b.box([-.366,.164,s*.126],[.005,.028,.026],'#872d20');
      for (const y of [.119,.194,.242]) b.disc([-.369,y,s*.143],.003,.005,edge,[0,0,Math.PI/2],6);
      for (let i=0;i<4;i++) {
        const x=-.251+.153*i;
        for (const dx of [-.061,.061]) b.disc([x+dx,.228,s*.175],.0034,.006,kit,across,6);
      }
    }
    b.box([-.322,lintel,0], [.092,.013,.202], base);
    for (const s of sides) {
      b.box([-.321,centre,.096*s], [.09,lintel-.101,.011], base);
      b.box([-.366,centre,.096*s], [.013,lintel-.101,.011], seam);
      b.box([-.36,.222,.125*s], [.011,.014,.026], '#d49b44');
      b.disc([-.363,.103,.08*s],.011,.036,kit,across);
    }
    b.box([-.105,roof+.01,-.065], [.164,.006,.093], seam);
    for (let i = 0; i<9; i++) b.box([-.177+i*.018,roof+.015,-.065], [.008,.006,.089], edge);
    b.disc([-.115,roof+.012,.066],.054,.01,kit);
    b.disc([-.115,roof+.019,.066],.045,.007,base);
    const angle = -Math.atan2(roof-.18,.13);
    for (const z of [-.089,0,.089]) {
      b.box([.304,roof-(roof-.18)*.30,z], [.059,.016,.076], kit,[0,0,angle]);
      b.box([.305,roof-(roof-.18)*.30+.009,z], [.047,.013,.067], glass,[0,0,angle]);
      b.box([.3,roof-(roof-.18)*.30+.021,z], [.006,.004,.062], lens,[0,0,angle]);
    }
  } else if (part === 'ramSleeves') {
    for (const s of sides) {
      b.disc([0,0,s*.096],.009,.021,kit,across);
      b.disc([0,.048,s*.096],.0058,.087,'#46493c');
      b.disc([0,.089,s*.096],.0066,.009,rubber);
    }
  } else if (part === 'ramRods') {
    for (const s of sides) {
      b.disc([0,-.041,s*.096],.0035,.082,'#b3b6aa');
      b.disc([0,0,s*.096],.0065,.021,edge,across);
    }
  } else if (part === 'rampLamps') {
    b.box([-.328,.296,0],[.016,.005,.073],'#fff4c9');
    b.box([-.166,.269,0],[.005,.005,.024],'#ffb456');
    for (const s of sides) {
      b.box([-.369,.164,s*.126],[.003,.023,.022],'#fa3520');
      b.box([-.371,.167,s*.126],[.002,.007,.02],'#ff9473');
      for (const x of [-.204,-.29]) b.box([x,.161,s*.07],[.006,.005,.004],'#be8757');
    }
  } else if (part === 'ramp') {
    const length = Math.hypot(DEPTH, SILL) / .6;
    b.box([0,length/2,0],[.013,length,.177],base);
    b.box([.007,length/2,0],[.004,length-.012,.16],seam);
    for (let i=1;i<=8;i++) b.box([.011,i*length/9,0],[.004,.005,.154],edge);
    for (const s of sides) {
      b.box([-.009,length/2,s*.073],[.007,length-.018,.009],kit);
      b.box([-.012,length*.67,s*.056],[.012,.025,.01],seam);
    }
    b.box([-.012,.122,0],[.012,.009,.05],kit);
    for (let i=0;i<8;i++) {
      const z = -.07 + .02*i;
      b.box([.009,length-.007,z],[.005,.009,.019], i%2 ? rubber : '#cbb26f');
      b.disc([-.009,.021,z],.0025,.005,edge,[0,0,Math.PI/2],6);
    }
  } else if (part === 'apcTop') {
    b.disc([.085,roof+.019,0],.079,.024,seam);
    b.shell([.085,roof+.054,0], [.154,.064,.143],base,west ? .018:.043,.2);
    b.box([.195,roof+.055,0], [.195,.015,.018], rubber);
    b.box([.097,roof+.093,-.035], [.055,.023,.039],kit);
    b.box([.125,roof+.093,-.035], [.005,.013,.03],lens);
  } else if (part === 'hub') {
    b.disc([0,0,0],.087,.065,rubber,across,18);
    b.disc([0,0,.031],.063,.01,'#353733',across,16);
    b.disc([0,0,.037],.043,.008,base,across);
    b.disc([0,0,.042],.016,.005,kit,across);
    for (let i=0; i<8; i++) {
      const a = i * Math.PI / 4;
      b.box([Math.cos(a)*.03,Math.sin(a)*.03,.042], [.006,.006,.004],dust);
    }
    for (let i=0; i<20; i++) {
      const a=i*Math.PI/10;
      b.box([Math.cos(a)*.086,Math.sin(a)*.086,0], [.009,.016,.061],'#2d302f',[0,0,a]);
    }
  } else if (part === 'helicopter') {
    for (const s of sides) {
      b.box([.119,.024,s*.079], [.09,.047,.015],glass);
      b.box([-.08,.018,s*.092], [.106,.045,.012],glass);
      b.box([-.035,-.018,s*.137], [.245,.019,.09],base);
      b.disc([-.014,-.028,s*.175],.034,.168,kit,[0,0,Math.PI/2]);
      b.box([-.22,.052,s*.024], [.075,.019,.023],seam);
      b.box([-.36,.014,s*.022],[.044,.026,.004],accent);
    }
    b.box([-.28,.012,0],[.16,.038,.042],base);
    b.box([-.52,.052,0],[.11,.014,.23],base);
    b.disc([0,.118,0],.022,.074,seam);
    b.box([.105,-.054,0],[.062,.02,.052],'#d7c9aa');
  } else if (part === 'infantry') {
    // At tactical zoom the entire figure stands under ten pixels tall.
    for (const s of sides) b.box([-.01,.063,s*.022],[.041,.126,.032],kit);
    b.shell([0,.158,0],[.092,.1,.103],f.uniform,.019,.14);
    b.box([-.052,.163,0],[.04,.082,.08],kit);
    b.disc([.008,.231,0],.038,.063,edge,undefined,7);
    b.box([.073,.166,.032],[.141,.017,.02],rubber);
  } else {
    const tank = part === 'tankSmall', x = tank ? -.105 : 0;
    const h = tank ? .132 : roof;
    b.shell([x,h*.59,0],[tank ? .6:.73,h*.78,.337],base,.071,.12);
    for (const s of sides) {
      b.box([x,h*.35,.155*s], [tank ? .56:.65,h*.68,.066],rubber);
      b.box([x,h*.86,.155*s], [tank ? .59:.66,.043,.06],edge);
    }
    b.shell([x,h+.036,0],[tank ? .288:.148,.084,tank ? .232:.143],kit,.035,.15);
    b.box([tank ? .192:.163,h+.04,0],[tank ? .45:.246,.024,.026],rubber);
    b.box([x,h+.083,0],[.065,.01,.04],accent);
  }
  const geo = b.finish();
  cache.set(key, geo);
  return geo;
}

/** One shared paint shader. Pattern is locked to the model, so it travels with the unit. */
export const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8, metalness: .14 });
bodyMaterial.onBeforeCompile = shader => {
  shader.vertexShader = 'varying vec3 vPaint;\n' + shader.vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\n vPaint = position;');
  shader.fragmentShader = 'varying vec3 vPaint;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
    #include <color_fragment>
    vec3 p = vPaint * vec3(32.,43.,37.);
    float f = sin(p.x + sin(p.z * 1.6)) + cos(.6*p.z + p.y) + .42*sin(2.4*p.x + 1.7*p.z);
    float painted = smoothstep(.032,.086,diffuseColor.g) * (1.-smoothstep(.26,.41,diffuseColor.g));
    float mask = smoothstep(.32,.54,f) - .56 * smoothstep(.95,1.4,-f);
    diffuseColor.rgb *= 1. - painted * mask * vec3(.34,.30,.32);
    diffuseColor.rgb += painted * vec3(.018,.012,.007) * (1.-smoothstep(.02,.16,vPaint.y));
  `);
};
export const smallMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
