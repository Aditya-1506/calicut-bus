import sys, json, gzip, math, collections
from pmtiles.reader import Reader, MmapSource, all_tiles
import mapbox_vector_tile as mvt
src=sys.argv[1]; out=sys.argv[2]
f=open(src,'rb'); r=Reader(MmapSource(f)); feats=[]; cnt=collections.Counter(); props=collections.Counter()
for (z,x,y),data in all_tiles(r.get_bytes):
    if z!=int(sys.argv[3]): continue
    try: data=gzip.decompress(data)
    except: pass
    d=mvt.decode(data,default_options={'y_coord_down':True})
    for lname,layer in d.items():
        ext=layer['extent']
        for ft in layer['features']:
            g=ft['geometry']
            def conv(c):
                px=(x+c[0]/ext)/2**z; py=(y+c[1]/ext)/2**z
                lo=px*360-180; la=math.degrees(math.atan(math.sinh(math.pi*(1-2*py)))); return [round(lo,6),round(la,6)]
            def walk(a):
                return conv(a) if isinstance(a[0],(int,float)) else [walk(b) for b in a]
            g['coordinates']=walk(g['coordinates']); cnt[g['type']]+=1
            for k,v in ft['properties'].items(): props[(k, str(v)[:30])]+=1
            feats.append({'type':'Feature','geometry':g,'properties':ft['properties']})
json.dump({'type':'FeatureCollection','features':feats},open(out,'w'))
print(len(feats),cnt); 
keys=collections.Counter(k for k,_ in props.elements())
print(keys.most_common(20))
for k in list(keys)[:12]:
    print(k, [ (v,n) for (kk,v),n in props.most_common(400) if kk==k][:12])
