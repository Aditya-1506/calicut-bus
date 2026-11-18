"""Snap stops onto real roads and trace each bus route along the road network.
   python3 tools/route_build.py <data dir> routes.json  -> rewrites routes.json with road-following geometry"""
import sys, json, math, re, networkx as nx
from shapely.geometry import Point, LineString
from shapely.strtree import STRtree
sys.path.insert(0, __file__.rsplit('/', 1)[0]); from roads import load
src, rf = sys.argv[1], sys.argv[2]
KX, KY = 111.32 * math.cos(math.radians(11.25)), 110.57          # km per degree here
def km(a, b): return math.hypot((a[0]-b[0])*KX, (a[1]-b[1])*KY)
COST = {'trunk': 0.7, 'primary': 0.8, 'secondary': 0.95, 'minor': 2.5}   # buses prefer main roads
roads = [r for r in load(src) if r[1] != 'path']
G = nx.Graph(); key = lambda c: (round(c[0], 5), round(c[1], 5))
for l, c, n, s in roads:
    cs = [key(x) for x in l.coords]
    for a, b in zip(cs, cs[1:]):
        if a == b: continue
        d = km(a, b); w = d * COST[c]
        if not G.has_edge(a, b) or G[a][b]['w'] > w: G.add_edge(a, b, w=w, d=d, c=c, n=n)
# join loose ends: datasets don't share junction nodes, so connect each line end to the nearest vertex within 15 m
nodes = list(G.nodes); pts = [Point(n) for n in nodes]; tree = STRtree(pts)
ends = [n for n in nodes if G.degree(n) == 1]
for e in ends:
    best = None
    for i in tree.query(Point(e).buffer(0.00014)):
        n = nodes[i]
        if n == e or G.has_edge(e, n): continue
        d = km(e, n)
        if d < 0.015 and (best is None or d < best[0]): best = (d, n)
    if best: G.add_edge(e, best[1], w=best[0] * 1.6, d=best[0], c='link', n='')
comp = max(nx.connected_components(G), key=len); G = G.subgraph(comp).copy()
print('road graph', G.number_of_nodes(), 'nodes', G.number_of_edges(), 'edges', file=sys.stderr)
NT = list(G.nodes); TT = STRtree([Point(n) for n in NT])
NCLS = {n: min((G[n][m]['c'] for m in G[n]), key=lambda c: ['trunk', 'primary', 'secondary', 'minor', 'link'].index(c)) for n in NT}
FAC = {'trunk': 0.35, 'primary': 0.45, 'secondary': 0.6, 'minor': 1.0, 'link': 1.0}
def snap(lo, la, via=None):
    """Stops are on bus roads: pick the road node with the best distance x road-type score within 1.6 km
       (a highway 800 m away beats a lane 300 m away; a district road 200 m away beats a highway 700 m away).
       A route that names its road ("via") puts its stops on that road when it is within 1 km."""
    best = None; bestv = None
    for i in TT.query(Point(lo, la).buffer(0.0145)):
        n = NT[i]; d = km(n, (lo, la)); c = NCLS[n]
        if via and any(via.search(G[n][m]['n'] or '') for m in G[n]):
            if d <= 1.0 and (bestv is None or d < bestv[0]): bestv = (d, n)
        if c in ('minor', 'link') and d > 0.25: continue
        sc = d * FAC[c]
        if best is None or sc < best[0]: best = (sc, n)
    if bestv: return bestv[1]
    return best[1] if best else NT[TT.nearest(Point(lo, la))]
def unspur(path, tol=0.045, maxdet=1.5):
    """Erase out-and-back stubs and small detours: if the path comes back within 25 m of a point it passed
       after wandering off (less than 1.5 km), cut the detour. Catches stubs along duplicate parallel road lines."""
    out = list(path); i = 0
    while i < len(out):
        arc = 0.0; cut = None
        for j in range(i + 1, min(len(out), i + 400)):
            arc += km(out[j - 1], out[j])
            if arc > maxdet: break
            if arc > 0.06 and km(out[i], out[j]) < tol and arc > 4 * km(out[i], out[j]): cut = j
        if cut: del out[i + 1:cut]
        else: i += 1
    return out
D = json.load(open(rf)); report = []
for r in D['routes']:
    via = re.compile(r['via'], re.I) if r.get('via') else None
    S = [snap(s[3], s[2], via) for s in r['s']]
    wf = (lambda a, b, e: e['w'] * (0.7 if via.search(e['n'] or '') else 1)) if via else 'w'
    path = [S[0]]
    for a, b in zip(S, S[1:]):
        path += nx.shortest_path(G, a, b, weight=wf)[1:]
    path = unspur(path)
    # a stop whose node was cut off with a stub moves to the nearest point left on the line
    ln = LineString(path)
    for j, n in enumerate(S):
        if n not in path:
            q = ln.interpolate(ln.project(Point(n))); S[j] = min(path, key=lambda m: km(m, (q.x, q.y)))
    # km along the line for every vertex, then for each stop
    cum = [0.0]
    for a, b in zip(path, path[1:]): cum.append(cum[-1] + km(a, b))
    idx = 0; ks = []
    for n in S:
        while path[idx] != n: idx += 1
        ks.append(round(cum[idx], 3))
    for s, n in zip(r['s'], S):
        report.append((r['id'], s[0], round(km(n, (s[3], s[2])) * 1000)))
        s[2], s[3] = n[1], n[0]
    line = LineString(path).simplify(0.00002)            # ~2 m
    r['g'] = [[round(x, 5), round(y, 5)] for x, y in line.coords]
    r['k'] = ks
    straight = sum(km((a[3], a[2]), (b[3], b[2])) for a, b in zip(r['s'], r['s'][1:]))
    print(f"route {r['id']}: {ks[-1]:.1f} km by road, {straight:.1f} km stop to stop, {len(r['g'])} points", file=sys.stderr)
json.dump(D, open(rf, 'w'), ensure_ascii=False, separators=(',', ':'))
for x in report:
    if x[2] > 120: print('moved', x, file=sys.stderr)
