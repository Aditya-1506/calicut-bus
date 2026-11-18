#!/bin/sh
# Downloads the Kozhikode part of each open dataset used for the base map and the route lines into ./data.
# Needs: go-pmtiles (github.com/protomaps/go-pmtiles) as ./pmtiles, python3 with pmtiles, mapbox-vector-tile, shapely, requests.
# Then:  python3 tools/route_build.py data routes.json      (copy tools/routes.seed.json to routes.json first)
#        python3 tools/build_basemap.py data map/kozhikode.pmtiles
set -e; mkdir -p data; cd data
G=https://github.com/yashveeeeeeer/india-geodata/releases/download
BB=75.70,11.12,75.97,11.40
get() {  # name url [bbox]  -- reads the archive's highest zoom, which holds full detail
  mz=$(../pmtiles show "$2" | awk '/^max zoom/{print $3}')
  python3 -I ../tools/remote.py "$2" "$1.geojson" "$mz" "${3:-$BB}"
}
get nic     "$G/infra%2Fnic-roads/NIC_Roads.pmtiles"                  # roads with class and names, NIC Bharatmaps (CC0)
get amrut   "$G/infra%2Furban-roads/AMRUT_Road_CLines.pmtiles"        # Kozhikode corporation road centre-lines, AMRUT (CC0)
get bhuvan  "$G/infra%2Furban-roads/Bhuvan_NUIS_Urban_Roads.pmtiles"  # major city roads, Bhuvan NUIS (CC0)
get rivpoly "$G/water%2Frivers/WRIS_River_Polygons.pmtiles"           # rivers, India-WRIS (CC0)
get wbody   "$G/water%2Fwaterbodies/WRIS_Waterbodies.pmtiles"         # backwaters and ponds, India-WRIS (CC0)
get tanks   "$G/water%2Fwaterbodies/SOI_Tanks.pmtiles"                # tanks, Survey of India (CC0)
get rail    "$G/infra%2Frailways/IR_Tracks.pmtiles"                   # railway, Indian Railways (CC0)
get stn     "$G/infra%2Frailways/IR_Stations.pmtiles"
get bld https://github.com/ramSeraph/indian_buildings/releases/download/GOBI-2023/google-open-buildings-india-2023-part0003.pmtiles 75.74,11.15,75.94,11.36   # Google Open Buildings (CC BY 4.0)
# coastline: OpenStreetMap India outline (ODbL), clipped to the area
curl -sL https://github.com/yashveeeeeeer/india-geodata/raw/main/data/administrative/country/india-osm.geojson -o india-osm.geojson
python3 -I -c "
import json; from shapely.geometry import shape, box, mapping
d=json.load(open('india-osm.geojson')); g=shape(d['features'][0]['geometry'] if 'features' in d else d['geometry'])
json.dump({'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':mapping(g.intersection(box(75.6,11.05,76.05,11.5)))}]},open('land.geojson','w'))"
