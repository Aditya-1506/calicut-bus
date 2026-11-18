"""Build the Kozhikode base map from open government data:
   <out>.pmtiles (land, water, roads, railway, labels; zoom 8-15) and <out>-buildings.pmtiles (footprints, zoom 15).
   python3 tools/build_basemap.py <data dir> <out.pmtiles>     needs: tippecanoe, shapely"""
import sys, json, os, re, subprocess, tempfile
from shapely.geometry import shape, mapping, box
sys.path.insert(0, os.path.dirname(__file__)); from roads import load
src, out = sys.argv[1], sys.argv[2]; tmp = tempfile.mkdtemp()
BB = box(75.70, 11.12, 75.97, 11.40)
def write(name, feats):
    with open(f'{tmp}/{name}.geojson', 'w') as f:
        for ft in feats: f.write(json.dumps(ft, separators=(',', ':')) + '\n')
def F(geom, props, minzoom=None):
    return {'type': 'Feature', 'geometry': mapping(geom) if not isinstance(geom, dict) else geom, 'properties': props}
def feats(name): return json.load(open(f'{src}/{name}.geojson'))['features']

# land: OpenStreetMap India outline, the sea is the map background
write('land', [F(shape(f['geometry']).intersection(BB), {}) for f in feats('land')])
# water: rivers, backwaters, tanks
water, names = [], {}
for n in ('rivpoly', 'wbody', 'tanks'):
    for f in feats(n):
        g = shape(f['geometry']).buffer(0)
        if g.is_empty: continue
        water.append(F(g, {}))
        nm = (f['properties'].get('rivname') or '').strip()
        if nm and len(nm) > 3: names.setdefault(nm, []).append(g)
write('water', water)
labels = []
for nm, gs in names.items():
    g = max(gs, key=lambda x: x.area)
    if g.area > 2e-5: labels.append(F(g.representative_point(), {'name': nm if 'puzha' in nm.lower() or 'todu' in nm.lower() else nm + ' River', 'kind': 'water'}, 12))
# roads
MZ = {'trunk': 8, 'primary': 10, 'secondary': 12, 'minor': 13, 'path': 15}
write('roads', [F(l, {'c': c, **({'name': n} if n else {})}, MZ[c]) for l, c, n, s in load(src)])
# railway and stations
write('rail', [F(shape(f['geometry']), {}) for f in feats('rail')])
seen = set()
for f in feats('stn'):
    p = f['properties']; nm = (p.get('sttnname') or '').strip().title()
    if not nm or nm in seen: continue
    seen.add(nm); labels.append(F(shape(f['geometry']), {'name': nm.replace('Kozhikkode', 'Kozhikode') + ' Railway Station' if nm == 'Kozhikkode' else nm + ' Station', 'kind': 'station'}, 12 if nm == 'Kozhikkode' else 13))
write('labels', labels)
# buildings (Google Open Buildings), only confident footprints larger than a car
b = []
for f in feats('bld'):
    if f['properties'].get('confidence', 0) < 0.72: continue
    g = shape(f['geometry'])
    if g.area < 2.5e-9: continue                                   # ~30 m2
    b.append(F(g, {}, 15))
write('buildings', b)
print({k: sum(1 for _ in open(f'{tmp}/{k}.geojson')) for k in ('land', 'water', 'roads', 'rail', 'labels', 'buildings')}, file=sys.stderr)
ATTR = 'Roads: NIC Bharatmaps, AMRUT, Bhuvan NUIS · Water: India-WRIS, Survey of India · Coast: © OpenStreetMap contributors · Rail: Indian Railways'
z = lambda n: ['>=', '$zoom', n]
cmd = ['tippecanoe', '-q', '-o', out, '--force', '-Z', '8', '-z', '15', '--no-tile-size-limit', '--no-feature-limit',
       '--simplification=4', '--detect-shared-borders', '--no-tile-stats', '-n', 'Kozhikode base map', '-A', ATTR,
       '-j', json.dumps({'roads': ['any', ['==', 'c', 'trunk'], ['all', ['==', 'c', 'primary'], z(10)], ['all', ['==', 'c', 'secondary'], z(12)],
                                   ['all', ['==', 'c', 'minor'], z(13)], ['all', ['==', 'c', 'path'], z(15)]], 'labels': z(11)})]
for k in ('land', 'water', 'roads', 'rail', 'labels'): cmd += ['-L', f'{k}:{tmp}/{k}.geojson']
subprocess.run(cmd, check=True)
bo = out.replace('.pmtiles', '-buildings.pmtiles')
subprocess.run(['tippecanoe', '-q', '-o', bo, '--force', '-Z', '15', '-z', '15', '--no-tile-size-limit', '--no-feature-limit', '--simplification=2',
                '--no-tile-stats', '-n', 'Kozhikode buildings', '-A', 'Buildings: Google Open Buildings (CC BY 4.0)', '-L', f'buildings:{tmp}/buildings.geojson'], check=True)
for f in (out, bo): print(f, os.path.getsize(f) // 1024, 'KB', file=sys.stderr)
