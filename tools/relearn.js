// Rebuild learned travel times from all position logs (log-YYYY-MM-DD.csv) into learned.json.
// Run it after changing routes.json, or nightly:   TZ=Asia/Kolkata node tools/relearn.js [data folder] [days, default 60]
var fs = require('fs'), path = require('path'), TT = require('../tt.js');
var DATA = process.argv[2] || process.env.DATA || path.join(__dirname, '..'), DAYS = +process.argv[3] || 60;
var D = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'routes.json'), 'utf8')), R = D.routes;
function hav(a, b, c, d) { var p = Math.PI / 180, x = (d - b) * p * Math.cos((a + c) * p / 2), y = (c - a) * p; return Math.sqrt(x * x + y * y) * 6371; }
R.forEach(function (r) { r.cg = [0]; for (var i = 1; i < r.g.length; i++) r.cg[i] = r.cg[i - 1] + hav(r.g[i - 1][1], r.g[i - 1][0], r.g[i][1], r.g[i][0]); r.len = r.cg[r.cg.length - 1]; });
function snap(r, la, lo) {
  var best = { off: 1e9, p: 0 }, kx = 111.32 * Math.cos(la * Math.PI / 180), ky = 110.57, g = r.g;
  for (var i = 0; i < g.length - 1; i++) {
    var ax = (g[i][0] - lo) * kx, ay = (g[i][1] - la) * ky, bx = (g[i + 1][0] - lo) * kx, by = (g[i + 1][1] - la) * ky;
    var dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    var off = Math.sqrt(Math.pow(ax + t * dx, 2) + Math.pow(ay + t * dy, 2));
    if (off < best.off) best = { off: off, p: r.cg[i] + t * (r.cg[i + 1] - r.cg[i]) };
  }
  return best;
}
var meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(DATA, 'state.json'), 'utf8')).meta || {}; } catch (e) {}
var cut = Date.now() - DAYS * 86400000, files = fs.readdirSync(DATA).filter(function (f) { return /^log-\d{4}-\d\d-\d\d\.csv$/.test(f) && Date.parse(f.slice(4, 14)) >= cut - 86400000; }).sort();
var L = new TT.Learner(R), T = new TT.Tracker(L), used = 0, pts = 0;
files.forEach(function (f) {
  var rows = fs.readFileSync(path.join(DATA, f), 'utf8').split('\n').map(function (l) { return l.split(','); }).filter(function (c) { return c.length >= 5; })
    .map(function (c) { return { t: +c[0], id: c[1], la: +c[2], lo: +c[3] }; }).sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : a.t - b.t; });
  rows.forEach(function (x) { pts++;
    var fixed = meta[x.id] && meta[x.id].route, best = null;
    R.forEach(function (r) { if (fixed && r.id != fixed) return; var s = snap(r, x.la, x.lo); if (s.off < 0.3 && (!best || s.off < best.s.off)) best = { r: r, s: s }; });
    if (!best) return;
    if (T.add(x.id, best.r.id, best.s.p, x.t, best.r.len)) used++;
  });
});
fs.writeFileSync(path.join(DATA, 'learned.json'), JSON.stringify(L.d));
console.log(files.length + ' days, ' + pts + ' positions, ' + used + ' moves learned -> ' + path.join(DATA, 'learned.json') + '  (restart the server to load it)');
