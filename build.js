// Static copies for hosting without the server: dist/map (smartphone app, with map files) and dist/lite (list app).
var fs = require('fs'), path = require('path'), d = __dirname, D = JSON.parse(fs.readFileSync(d + '/routes.json', 'utf8'));
function hav(a, b, c, e) { var p = Math.PI / 180, x = (e - b) * p * Math.cos((a + c) * p / 2), y = (c - a) * p; return Math.sqrt(x * x + y * y) * 6371; }
var lite = JSON.stringify(Object.assign({}, D, { routes: D.routes.map(function (r) { var L = 0; for (var i = 1; i < r.g.length; i++) L += hav(r.g[i - 1][1], r.g[i - 1][0], r.g[i][1], r.g[i][0]);
  return { id: r.id, n: r.n, m: r.m, s: r.s, k: r.k, len: +L.toFixed(3) }; }) }));
function cp(a, b) { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); }
fs.rmSync(d + '/dist', { recursive: true, force: true });
fs.mkdirSync(d + '/dist/map/map/glyphs', { recursive: true });
fs.writeFileSync(d + '/dist/map/web.html', fs.readFileSync(d + '/web.html', 'utf8').replace('/*ROUTES*/null', JSON.stringify(D))); fs.mkdirSync(d + '/dist/lite', { recursive: true });
fs.writeFileSync(d + '/dist/map/index.html', fs.readFileSync(d + '/map.html', 'utf8').replace('/*ROUTES*/null', JSON.stringify(D)));
['maplibre-gl.js', 'maplibre-gl.css', 'pmtiles.js', 'basemap.js', 'kozhikode.pmtiles', 'kozhikode-buildings.pmtiles'].forEach(function (f) { cp(d + '/map/' + f, d + '/dist/map/map/' + f); });
fs.readdirSync(d + '/map/glyphs/noto').forEach(function (f) { cp(d + '/map/glyphs/noto/' + f, d + '/dist/map/map/glyphs/noto/' + f); });
fs.writeFileSync(d + '/dist/lite/index.html', fs.readFileSync(d + '/index.html', 'utf8').replace('/*ROUTES*/null', lite));
// dist/preview: same app with the binary map files packed into .js files, for hosts that only serve text files
var P = d + '/dist/preview';
fs.mkdirSync(P + '/map', { recursive: true });
fs.writeFileSync(P + '/index.html', fs.readFileSync(d + '/dist/map/index.html', 'utf8').replace('<script src="map/maplibre-gl.js">', '<script>window.CB_EMBED=1;window.CBF={}</script><script src="map/maplibre-gl.js">'));
['maplibre-gl.js', 'maplibre-gl.css', 'pmtiles.js', 'basemap.js'].forEach(function (f) { cp(d + '/map/' + f, P + '/map/' + f); });
['kozhikode.pmtiles', 'kozhikode-buildings.pmtiles'].forEach(function (f) {
  fs.writeFileSync(P + '/map/' + f + '.js', 'CBF[' + JSON.stringify(f) + ']="' + fs.readFileSync(d + '/map/' + f).toString('base64') + '"');
});
var gl = {}; fs.readdirSync(d + '/map/glyphs/noto').forEach(function (f) { var r = f.replace('.pbf', ''); gl[r] = 1;
  fs.writeFileSync(P + '/map/g' + r + '.js', 'CBF["g' + r + '"]="' + fs.readFileSync(d + '/map/glyphs/noto/' + f).toString('base64') + '"'); });
fs.writeFileSync(P + '/map/glyphs.js', 'window.CBG=' + JSON.stringify(gl) + ';CBF.glyphs=""');
fs.writeFileSync(P + '/web.html', fs.readFileSync(d + '/dist/map/web.html', 'utf8').replace('<script src="map/maplibre-gl.js">', '<script>window.CB_EMBED=1;window.CBF={}</script><script src="map/maplibre-gl.js">'));
// dist/editor: the editor page with a live phone preview of the app (map data packed like dist/preview)
var E = d + '/dist/editor';
fs.mkdirSync(E + '/map', { recursive: true });
fs.copyFileSync(d + '/editor.html', E + '/index.html');
fs.writeFileSync(E + '/defaults.js', 'window.CB_DEFAULTS=' + JSON.stringify(D).replace(/</g, '\\u003c') + ';');
var tpl = fs.readFileSync(d + '/map.html', 'utf8').replace('<script src="map/maplibre-gl.js">', '<script>window.CB_EMBED=1;window.CBF={}</script><script src="map/maplibre-gl.js">');
fs.writeFileSync(E + '/app-template.js', 'window.APP_TEMPLATE=' + JSON.stringify(tpl).replace(/<\/script/gi, '<\\/script') + ';');
fs.readdirSync(P + '/map').forEach(function (f) { cp(P + '/map/' + f, E + '/map/' + f); });
