"""Build the adult head meshes for the infantry skeleton using Blender 4.3.
Usage: blender -b --factory-startup -P scripts/field-heads.py -- INPUT
INPUT contains base.obj and the named MPFB .target.gz files. See the model credits.
"""
import gzip
import math
from pathlib import Path
import sys
import bpy
import numpy as np

raw = Path(sys.argv[-1])
output = Path(__file__).resolve().parents[1] / 'public/assets/factions/field-heads.glb'
verts = []
body = []
eye = []
group = ''
for line in (raw / 'base.obj').read_text().splitlines():
    if line.startswith('v '):
        verts.append([float(x) for x in line.split()[1:]])
    elif line.startswith('g '):
        group = line.split()[1]
    elif line.startswith('f ') and group in ('body', 'joint-l-eye'):
        f = [int(s.split('/')[0])-1 for s in line.split()[1:]]
        if group == 'body':
            body.append(f)
        else:
            eye.extend(f)

# Sculpt variations in jaw, cheek, nose, age and brow independently from kit.
def morph(stem):
    change = np.zeros_like(verts)
    with gzip.open(raw / (stem+'.target.gz'), 'rt') as stream:
        for line in stream:
            if not line.strip() or line.startswith('#'):
                continue
            index, *delta = line.split()
            change[int(index)] = list(map(float, delta))
    return change

young = np.array(verts)+morph('caucasian-male-young')
aged = np.array(verts)+morph('caucasian-male-old')
wide = morph('chin-width-incr')
nose = morph('nose-scale-horiz-incr')
chin = morph('mouth-scale-horiz-decr')
profiles = [
    (.83*young+.17*aged+.53*morph('head-square')+.35*wide,'bd8764','442d20',.45),
    (.63*young+.37*aged+.24*morph('head-rectangular')+.5*nose,'bd8661','3a2a1e',.94),
    (np.array(verts)+morph('african-male-young')+.21*morph('head-oval')+.4*wide,'805139','241e19',.58),
    (np.array(verts)+morph('asian-male-young')+.36*morph('head-round')+.4*chin,'b9815c','241c18',.06),
    (.32*young+.68*aged+.29*morph('head-oval')+.3*nose,'ca9572','706252',.82),
    (.94*young+.06*aged+.58*morph('head-diamond')+.27*chin,'c48e6c','765539',.11),
]

def rgb(x):
    return np.array([int(x[i:i+2],16)/255 for i in (0,2,4)])**2.2

def smooth(a,b,t):
    v=max(0,min(1,(t-a)/(b-a)))
    return v*v*(3-2*v)

def mix(a,b,t):
    return a+(b-a)*t

def build(index, data, tone, hair, beard):
    cx,cy,cz = data[eye].mean(axis=0)
    # +Y up, +Z forward. Keep eye level identical for the shared rifle poses.
    src = data-[0,cy,cz]
    raw_faces = [f for f in body if min(src[i][1] for i in f)>-1.54]
    ids = sorted(set(v for f in raw_faces for v in f))
    slots = {v:i for i,v in enumerate(ids)}
    faces = [tuple(slots[i] for i in f) for f in raw_faces]
    points = [src[i].copy() for i in ids]
    skin, brown = rgb(tone), rgb(hair)
    def shade(p):
        x,y,z = p
        x=abs(x)
        def spot(a,b,w,h):
            return math.exp(-((x-a)/w)**2-((y-b)/h)**2)
        shade = .81+.16*smooth(-1.3,-.25,y)
        front = smooth(-.42,.09,z)
        colour = skin*(shade-.53*spot(.31,.006,.225,.124)*front)
        colour = mix(colour,skin*[1.02,.58,.6],front*spot(.08,-.629,.222,.09))
        colour *= 1-front*(.57*spot(.11,-.649,.16,.022)+.19*spot(.15,-.434,.135,.06))
        if z>-.5:
            brow = spot(.348,.135-.26*abs(x-.36),.215,.055)
            colour=mix(colour,brown,min(1.0,1.35*brow))
        # Stubble stays below cheekbones, with a clear gap at the lips.
        boundary = -.57 + .39*smooth(.28,.65,x)
        grain = .92+.08*math.sin(163*x+53*y+74*z)
        lower = smooth(boundary+.078,boundary-.056,y)*smooth(-1.34,-1.08,y)
        upper = spot(.095,-.536,.206,.065)
        beard_mask = min(1.,lower+upper)*(1-spot(.0,-.644,.25,.079))*smooth(-1.09,-.34,z)
        colour=mix(colour,brown*grain,beard*beard_mask)
        line = .62-.59*smooth(.36,.7,x)-.76*smooth(-.57,-1.42,z)
        hairline = max(smooth(line-.045,line+.045,y),smooth(-.14,-.38,z)*smooth(-.46,-.11,y))
        return mix(colour,brown*grain,hairline)
    colors = [shade(v) for v in points]

    for side in (-1,1):
        # Eyeballs and irises on the same mesh. A short arc follows each brow.
        k=len(points)
        for i in range(10):
            a=i*math.pi/9
            for j in range(14):
                b=j*math.tau/14
                points.append([side*cx+.148*math.sin(a)*math.cos(b),.147*math.sin(a)*math.sin(b),.010+.147*math.cos(a)])
                colors.append(rgb('241e18' if i==0 else '534837' if i==1 else 'a69b8a'))
                if i:
                    p=k+i*14+j
                    q=k+i*14+(j+1)%14
                    faces.append((p-14,p,q,q-14))
    xyz = np.array(points)*[.121,.119,.122]+[0,1.928,.078]
    # Blender Z up, exported as glTF Y up.
    xyz = xyz[:,[0,2,1]]
    xyz[:,1] *= -1
    mesh=bpy.data.meshes.new('Face'+str(index))
    mesh.from_pydata(xyz.tolist(),[],faces)
    mesh.update()
    attr=mesh.color_attributes.new(name='COLOR_0',type='BYTE_COLOR',domain='POINT')
    for slot,col in zip(attr.data,colors):
        slot.color=(*col,1.)
    for face in mesh.polygons:
        face.use_smooth=True
    obj=bpy.data.objects.new(mesh.name,mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    # Decimate after morphing to preserve the cheek and jaw silhouettes.
    dec=obj.modifiers.new(name='Field distance',type='DECIMATE')
    dec.ratio=.42
    dec.use_collapse_triangulate=True
    bpy.ops.object.modifier_apply(modifier=dec.name)
    print(obj.name,len(obj.data.vertices),len(obj.data.polygons))

bpy.ops.wm.read_factory_settings(use_empty=True)
for idx,prof in enumerate(profiles):
    build(idx,*prof)
bpy.ops.export_scene.gltf(filepath=str(output),export_format='GLB',export_materials='NONE',
                          export_animations=False,export_all_vertex_colors=True)
