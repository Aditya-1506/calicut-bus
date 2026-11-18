# Read tiles in a bbox from a remote (unclustered) PMTiles via HTTP range requests, decode to GeoJSON.
import sys, json, gzip, math, requests, concurrent.futures as cf
from pmtiles.reader import Reader
import mapbox_vector_tile as mvt
url, out, z = sys.argv[1], sys.argv[2], int(sys.argv[3]); w,s,e,n = map(float, sys.argv[4].split(','))
S = requests.Session(); cache = {}
def get(off, ln):
    r = S.get(url, headers={'Range': f'bytes={off}-{off+ln-1}'}, timeout=60); r.raise_for_status(); return r.content
R = Reader(get)
def tx(lo): return int((lo+180)/360*2**z)
def ty(la): return int((1-math.log(math.tan(math.radians(la))+1/math.cos(math.radians(la)))/math.pi)/2*2**z)
tiles=[(x,y) for x in range(tx(w),tx(e)+1) for y in range(ty(n),ty(s)+1)]
print(len(tiles),'tiles', file=sys.stderr)
def one(t):
    x,y=t; d=R.get(z,x,y)
    if not d: return []
    try: d=gzip.decompress(d)
    except: pass
    o=[]
    for lname,layer in mvt.decode(d,default_options={'y_coord_down':True}).items():
        ext=layer['extent']
        def conv(c):
            px=(x+c[0]/ext)/2**z; py=(y+c[1]/ext)/2**z
            return [round(px*360-180,6), round(math.degrees(math.atan(math.sinh(math.pi*(1-2*py)))),6)]
        def walk(a): return conv(a) if isinstance(a[0],(int,float)) else [walk(b) for b in a]
        for ft in layer['features']:
            g=ft['geometry']; g['coordinates']=walk(g['coordinates'])
            o.append({'type':'Feature','geometry':g,'properties':ft['properties']})
    return o
feats=[]
with cf.ThreadPoolExecutor(8) as ex:
    for r in ex.map(one,tiles): feats+=r
json.dump({'type':'FeatureCollection','features':feats},open(out,'w'))
print(out,len(feats))
