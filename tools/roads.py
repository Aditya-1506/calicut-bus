"""Merge the three road datasets into one classed road layer for Kozhikode."""
import json, re
from shapely.geometry import shape, mapping, LineString, MultiLineString
from shapely.strtree import STRtree
from shapely.ops import linemerge

def lines(g):
    g = shape(g)
    return list(g.geoms) if isinstance(g, MultiLineString) else [g]

def clean(n):
    n = (n or '').replace('_', ' ').strip()
    if len(n) < 4 or n.isupper() and len(n) < 6 or re.fullmatch(r'[\dA-Z\- ]+', n) and not re.match(r'(NH|SH)', n): return ''
    if n.lower() in ('otherpublicroad', 'other public road', 'village road', 'southern railway'): return ''
    return n.title() if n.isupper() else n

def load(src):
    out = []   # (LineString, class, name, source)
    NIC = {'National Highway': 'trunk', 'State Highway': 'primary', 'District Road': 'secondary', 'Village_Road': 'minor', 'Street': 'minor', 'Others': 'minor'}
    for f in json.load(open(src + '/nic.geojson'))['features']:
        p = f['properties']; c = NIC.get(p['CLASS'], 'minor'); ref = p.get('ROAD_CODE', '')
        name = clean(p.get('NAME')) or (ref if re.match(r'(NH|SH)\d', ref) else '')
        for l in lines(f['geometry']): out.append((l, c, name, 'nic'))
    for f in json.load(open(src + '/bhuvan.geojson'))['features']:
        n = f['properties'].get('Name', '')
        c = 'trunk' if n.startswith('NH') or n == 'By pass' else 'primary' if n.startswith('SH') or n == 'City Road - Major' else 'secondary' if n in ('City Road - Minor', 'District Road') else 'minor'
        name = n.replace(' ', '') if re.match(r'(NH|SH) ?\d', n) else 'Bypass' if n == 'By pass' else ''
        for l in lines(f['geometry']): out.append((l, c, name, 'bhuvan'))
    AM = {'Major District Road': 'secondary', 'Other Public Road': 'minor', 'Village road': 'minor', 'Minor Road': 'minor', 'Bridge across river': 'minor', 'Foot path': 'path'}
    for f in json.load(open(src + '/amrut.geojson'))['features']:
        p = f['properties']; c = AM.get(p.get('Sub_Class'))
        if not c: continue                                  # drains, railway
        for l in lines(f['geometry']): out.append((l, c, clean(p.get('Rd_Name')), 'amrut'))
    # NIC minor roads that duplicate an AMRUT road are dropped (AMRUT is more detailed inside the corporation)
    am = [l for l, c, n, s in out if s == 'amrut']; tree = STRtree(am); keep = []
    for r in out:
        if r[3] == 'nic' and r[1] == 'minor':
            mid = r[0].interpolate(0.5, normalized=True)
            if any(am[i].distance(mid) < 0.00015 for i in tree.query(mid.buffer(0.00015))): continue
        keep.append(r)
    return keep
