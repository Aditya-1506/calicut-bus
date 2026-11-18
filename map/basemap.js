// Kozhikode base map: MapLibre GL with our own vector map file (no outside tile server needed).
// CBMap.create(containerId, {dark, buildings}) -> maplibregl.Map
(function () {
  var base = new URL('map/', document.baseURI).href;
  // Preview hosting that cannot serve binary files: map data comes packed in .js files (window.CB_EMBED).
  var EMB = !!window.CB_EMBED, packs = {};
  function pack(name) {
    return packs[name] || (packs[name] = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = base + name + '.js';
      s.onload = function () { var b = atob(window.CBF[name]), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); delete window.CBF[name]; ok(a.buffer); };
      s.onerror = no; document.head.appendChild(s);
    }));
  }

  // Reads byte ranges of a .pmtiles file. If the web server ignores Range requests,
  // the whole file is downloaded once and served from memory.
  function Src(url) { this.u = url; this.probe = null; }
  Src.prototype.getKey = function () { return this.u; };
  Src.prototype.getBytes = function (o, l, signal) {
    if (EMB) return pack(this.u.slice(base.length)).then(function (b) { return { data: b.slice(o, o + l) }; });
    var u = this.u, rng = 'bytes=' + o + '-' + (o + l - 1);
    if (!this.probe) this.probe = fetch(u, { headers: { Range: rng } }).then(function (r) {
      if (!r.ok) throw new Error('map file ' + r.status);
      return r.arrayBuffer().then(function (b) { return r.status == 206 ? { range: true, first: b, o: o, l: l } : { range: false, whole: b }; });
    });
    return this.probe.then(function (p) {
      if (!p.range) return { data: p.whole.slice(o, o + l) };
      if (p.first && p.o == o && p.l == l) { var d = p.first; p.first = null; return { data: d }; }
      return fetch(u, { headers: { Range: rng }, signal: signal }).then(function (r) { return r.arrayBuffer(); }).then(function (b) { return { data: b }; });
    });
  };

  var proto = new pmtiles.Protocol();
  maplibregl.addProtocol('pmtiles', proto.tile);
  if (EMB) maplibregl.addProtocol('cbg', function (p) {
    var r = p.url.split('/').pop();
    return pack('glyphs').then(function () { return window.CBG[r] ? pack('g' + r) : null; }).then(function (b) { return { data: b || new ArrayBuffer(0) }; });
  });
  function src(name) { var p = new pmtiles.PMTiles(new Src(base + name)); proto.add(p); return 'pmtiles://' + p.source.getKey(); }

  var PAL = {
    light: { sea: '#aadaff', land: '#f3f2ee', water: '#aadaff', bld: '#e6e3dc', bldo: '#d9d5cc', minor: '#ffffff', minorc: '#d6d8dc', sec: '#ffffff', secc: '#c9ccd1',
      pri: '#fde68f', pric: '#ecc552', trunk: '#f9c47e', trunkc: '#dfa04c', path: '#ffffff', rail: '#a3a8ae', text: '#3c4043', halo: '#ffffff', wtext: '#2b6cb0', stn: '#5f6368' },
    dark: { sea: '#14243a', land: '#1d2126', water: '#14243a', bld: '#272b31', bldo: '#2e333a', minor: '#363b43', minorc: '#24282e', sec: '#454b55', secc: '#24282e',
      pri: '#6a5b37', pric: '#3f3624', trunk: '#7b5730', trunkc: '#4b3820', path: '#363b43', rail: '#6b7178', text: '#c9ced3', halo: '#1d2126', wtext: '#80b3e8', stn: '#aab1b8' }
  };
  function W(stops) { return ['interpolate', ['exponential', 1.6], ['zoom']].concat(stops); }
  var ROAD = {      // width by zoom for each road class
    minor: [13, 0.8, 15, 3.5, 18, 16], secondary: [12, 1, 15, 6, 18, 22], primary: [10, 1, 13, 3, 15, 8, 18, 26], trunk: [8, 1, 12, 3, 15, 10, 18, 30]
  };
  function style(dark, buildings) {
    var c = PAL[dark ? 'dark' : 'light'], L = [], F = ['noto'];
    L.push({ id: 'sea', type: 'background', paint: { 'background-color': c.sea } });
    L.push({ id: 'land', type: 'fill', source: 'base', 'source-layer': 'land', paint: { 'fill-color': c.land } });
    L.push({ id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': c.water } });
    L.push({ id: 'path', type: 'line', source: 'base', 'source-layer': 'roads', minzoom: 15, filter: ['==', ['get', 'c'], 'path'],
      paint: { 'line-color': c.minorc, 'line-width': 1, 'line-dasharray': [2, 2] } });
    L.push({ id: 'rail', type: 'line', source: 'base', 'source-layer': 'rail', paint: { 'line-color': c.rail, 'line-width': W([10, 1, 16, 3]) } });
    L.push({ id: 'rail-ties', type: 'line', source: 'base', 'source-layer': 'rail', minzoom: 13,
      paint: { 'line-color': c.rail, 'line-width': W([13, 3, 16, 7]), 'line-dasharray': [0.15, 2.5] } });
    ['minor', 'secondary', 'primary', 'trunk'].forEach(function (k) {
      var w = ROAD[k], cw = w.map(function (v, i) { return i % 2 ? v + (k == 'minor' ? 1.2 : 2) : v; });
      L.push({ id: k + '-case', type: 'line', source: 'base', 'source-layer': 'roads', filter: ['==', ['get', 'c'], k], minzoom: k == 'minor' ? 14 : k == 'secondary' ? 12.5 : 9,
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c[k == 'minor' ? 'minorc' : k == 'secondary' ? 'secc' : k == 'primary' ? 'pric' : 'trunkc'], 'line-width': W(cw) } });
    });
    ['minor', 'secondary', 'primary', 'trunk'].forEach(function (k) {
      L.push({ id: k, type: 'line', source: 'base', 'source-layer': 'roads', filter: ['==', ['get', 'c'], k],
        layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c[k == 'minor' ? 'minor' : k == 'secondary' ? 'sec' : k == 'primary' ? 'pri' : 'trunk'], 'line-width': W(ROAD[k]) } });
    });
    L.push({ id: 'road-names', type: 'symbol', source: 'base', 'source-layer': 'roads', minzoom: 13.5, filter: ['has', 'name'],
      layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': F, 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 17, 13],
        'text-max-angle': 30, 'symbol-spacing': 320, 'text-padding': 4 },
      paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
    L.push({ id: 'water-names', type: 'symbol', source: 'base', 'source-layer': 'labels', filter: ['==', ['get', 'kind'], 'water'],
      layout: { 'text-field': ['get', 'name'], 'text-font': F, 'text-size': 12, 'text-letter-spacing': 0.05 },
      paint: { 'text-color': c.wtext, 'text-halo-color': c.water, 'text-halo-width': 1 } });
    L.push({ id: 'stations', type: 'symbol', source: 'base', 'source-layer': 'labels', filter: ['==', ['get', 'kind'], 'station'],
      layout: { 'text-field': ['get', 'name'], 'text-font': F, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.4] },
      paint: { 'text-color': c.stn, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
    var S = { base: { type: 'vector', url: src('kozhikode.pmtiles'), attribution: 'Roads © NIC Bharatmaps, AMRUT, Bhuvan · Water © India-WRIS, Survey of India · Coast © OpenStreetMap contributors · Rail © Indian Railways' } };
    return { version: 8, glyphs: EMB ? 'cbg://g/{fontstack}/{range}' : base + 'glyphs/{fontstack}/{range}.pbf', sources: S, layers: L };
  }
  function webgl() { try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } }
  window.CBMap = {
    ok: webgl(),
    create: function (el, o) {
      o = o || {};
      var m = new maplibregl.Map({ container: el, style: style(o.dark), center: o.center || [75.79, 11.255], zoom: o.zoom || 12.5,
        minZoom: 9, maxZoom: 18.5, maxBounds: [[75.55, 11.0], [76.1, 11.55]], attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, fadeDuration: 150 });
      // building footprints are a bigger file: fetched only the first time someone zooms in close
      if (o.buildings !== false) {
        var c = PAL[o.dark ? 'dark' : 'light'], added = false;
        var add = function () {
          if (added || m.getZoom() < 14.5 || !m.getLayer('minor-case')) return; added = true;
          m.addSource('bld', { type: 'vector', url: src('kozhikode-buildings.pmtiles'), attribution: 'Buildings © Google Open Buildings' });
          m.addLayer({ id: 'buildings', type: 'fill', source: 'bld', 'source-layer': 'buildings', minzoom: 15,
            paint: { 'fill-color': c.bld, 'fill-outline-color': c.bldo, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 15, 0, 15.6, 1] } }, 'path');
        };
        m.on('zoomend', add); m.on('style.load', add);
      }
      // keep the credits line folded into the (i) button on small screens
      m.on('load', function () { var a = m.getContainer().querySelector('.maplibregl-ctrl-attrib'); if (a && innerWidth < 700) a.classList.remove('maplibregl-compact-show'); });
      return m;
    }
  };
})();
