#!/usr/bin/env python3
"""Extract the compact town plan from an OSM XML map. No network at build time.

python scripts/import-seirijai.py seirijai.osm 2026-12-19
Source: https://api.openstreetmap.org/api/0.6/map?bbox=23.793,54.221,23.829,54.246
The way list identifies the connected streets of the snapshot. Review it if
OSM splits a way. Keep shared vertices even when simplifying a straight road.
"""
import json
import math
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

source = ET.parse(sys.argv[1]).getroot()
# The market area west of Vytauto is the existing mission centre. Use a single
# metric scale for both axes so junction angles and the lake chain survive.
ORIGIN = (23.81395, 54.23054)
SCALE = 44
def project(node):
    x = 234 + (float(node.get('lon')) - ORIGIN[0]) * 65100 / SCALE
    y = 54 + (ORIGIN[1] - float(node.get('lat'))) * 111300 / SCALE
    return [round(x, 3), round(y, 3)]

nodes = {n.get('id'): project(n) for n in source.findall('node')}
ways = {int(w.get('id')): [n.get('ref') for n in w.findall('nd')] for w in source.findall('way')}
tags = {int(w.get('id')): {t.get('k'): t.get('v') for t in w.findall('tag')} for w in source.findall('way')}

def simplify(points, eps):
    if len(points) <= 2:
        return points
    ax, ay = points[0]
    dx, dy = points[-1][0] - ax, points[-1][1] - ay
    def error(p):
        x, y = p[0] - ax, p[1] - ay
        t = min(1, max(0, (x * dx + y * dy) / (dx * dx + dy * dy or 1)))
        return math.hypot(x - dx * t, y - dy * t)
    distance, i = max((error(p), i) for i, p in enumerate(points[1:-1], 1))
    if distance <= eps:
        return [points[0], points[-1]]
    return simplify(points[:i+1], eps)[:-1] + simplify(points[i:], eps)

# Traffic islands smaller than a cell collapse to a shared junction. A negative
# id traverses the way in reverse. The four southern legs meet at the roundabout.
streets = []
def street(name, ids, kind='residential', ref=''):
    vertices = []
    for key in ids:
        part = ways[abs(key)][::1 if key > 0 else -1]
        if vertices and vertices[-1] == part[0]:
            part = part[1:]
        vertices.extend(part)
    streets.append((name, kind, ref, abs(ids[0]), vertices))

street('Algirdo g.', [1164407947,290289502,122367442,1164407951,1164407950,
                      1356853083,1011468016,1164407982,290289501,258429706,258429705], 'primary', '132')
street('Leipalingio g.', [-1164407948,-1389004176,-528959135], 'primary', '180')
street('Leipalingio g.', [-828832702], 'primary', '180')
street('Metelių g.', [26461698,1164407983,528959131], 'primary', '181')
street('Metelių g.', [26805868], 'secondary')
street('Kęstučio g.', [122367443,1164407985,843403351,1164407986,257286875], 'secondary', '2507')
street('Vytauto g.', [-70004415,846056775,1164407975,1164407973,528959132], 'secondary')
street('A. Žmuidzinavičiaus g.', [122367439], 'secondary', '2507')
street('Laukų g.', [1389004193,333949917], 'secondary', '2507')
street('Dzūkų g.', [122367436], 'secondary', '2512')
street('Liepų g.', [403445999], 'secondary', '2515')
for key in [153019587,153019594,153019601,153026946,154492345,155654278,155654279,
            155654281,155704953,155704956,155704960,257504527,916612452,916740744]:
    street(tags[key]['name'], [key])
for key in (155704946,153019598,687519894,687519895):
    kind = 'track' if tags[key]['highway'] == 'track' else 'residential'
    street(tags[key].get('name', ''), [key], kind)

uses = Counter(n for *_, path in streets for n in set(path))
roads = []
for name, kind, ref, way, path in streets:
    start, points = 0, []
    for i, key in enumerate(path[1:], 1):
        if i == len(path)-1 or uses[key] > 1:
            segment = simplify([nodes[k] for k in path[start:i+1]], .095)
            points += segment if not points else segment[1:]
            start = i
    roads.append(dict(way=way, name=name, ref=ref, **{'class':kind}, paved=kind != 'track', points=points))

lakes = []
for key in (118265953,118265949,118265950):
    lakes.append(dict(name=tags[key]['name'], points=simplify([nodes[n] for n in ways[key]], .065)))
# Retain the main building on a plot. Service sheds do not take a second
# 16 m collision cell. Large footprints take precedence during placement.
homes = {}
for key, way in ways.items():
    if tags[key].get('building') in (None, 'ruins', 'roof') or len(way) < 4:
        continue
    pts = [nodes[n] for n in way]
    edges = list(zip(pts, pts[1:]))
    area = abs(sum(a[0]*b[1] - b[0]*a[1] for a,b in edges)) * SCALE**2 / 2
    if area < 48:
        continue
    x, y = [round(sum(p[i] for p in pts[:-1]) / (len(pts)-1), 3) for i in [0,1]]
    if ((x-234)/22)**2 + ((y-54)/21)**2 >= 1:
        continue
    a,b = max(edges, key=lambda pair: math.dist(*pair))
    angle = round(math.atan2(b[1]-a[1], b[0]-a[0]), 3)
    cell = (int(x),int(y))
    if cell not in homes or homes[cell][0] < area:
        homes[cell] = (area,[x,y,angle])
out = dict(source='© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
           date=sys.argv[2], origin=ORIGIN, metresPerCell=SCALE, roads=roads, lakes=lakes,
           buildings=[p for _,p in sorted(homes.values(), reverse=True)])
path = Path(__file__).with_name('seirijai-osm.json')
path.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':'))+'\n', encoding='utf8')
