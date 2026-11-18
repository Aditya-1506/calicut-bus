// Learned travel times. For every 500 m section of each route, in each direction, the server keeps the
// average time buses take (seconds per km), separately for each hour of the day on weekdays and on Sundays.
// Arrival times then use what buses really take on Mavoor Road at 9 am, not a fixed average speed.
var fs = require('fs');
var BIN = 0.5, SLOTS = 48, CAP = 300, MIN_N = 3;

function slotOf(ms) { var d = new Date(ms); return (d.getDay() == 0 ? 24 : 0) + d.getHours(); }   // server must run with TZ=Asia/Kolkata

function Learner(routes) { this.routes = {}; this.d = {}; var me = this;
  routes.forEach(function (r) { me.routes[r.id] = Math.ceil(r.len / BIN); }); }
Learner.prototype.cell = function (rid, dir, bin, slot, make) {
  var a = this.d[rid] || (make && (this.d[rid] = [{}, {}])); if (!a) return null;
  var b = a[dir][bin] || (make && (a[dir][bin] = {})); if (!b) return null;
  return b[slot] || (make && (b[slot] = [0, 0])) || null;            // [mean seconds per km, count]
};
// A bus moved from km p0 to km p1 between times t0 and t1 (ms) in direction dir.
Learner.prototype.observe = function (rid, dir, p0, p1, t0, t1) {
  var n = this.routes[rid]; if (!n) return false;
  var dist = Math.abs(p1 - p0), dt = (t1 - t0) / 1000; if (dist < 0.03 || dt < 3 || dt > 300) return false;
  var pace = dt / dist; if (pace < 40 || pace > 1800) return false;      // faster than 90 km/h or slower than 2 km/h: GPS noise or parked
  var lo = Math.min(p0, p1), hi = Math.max(p0, p1), slot = slotOf(t1);
  for (var i = Math.floor(lo / BIN); i < n && i * BIN < hi; i++) {
    var c = this.cell(rid, dir, i, slot, true); c[1] = Math.min(CAP, c[1] + 1); c[0] += (pace - c[0]) / c[1];
  }
  return true;
};
// Best estimate for one section: this hour, else the hours either side, else all hours of that day type, else any.
Learner.prototype.pace = function (rid, dir, bin, slot) {
  var c = this.cell(rid, dir, bin, slot); if (c && c[1] >= MIN_N) return c[0];
  var base = slot < 24 ? 0 : 24, h = slot - base, s = 0, w = 0, k, x;
  [h - 1, h + 1].forEach(function (hh) { if (hh < 0 || hh > 23) return; var y = this.cell(rid, dir, bin, base + hh); if (y && y[1] >= MIN_N) { s += y[0] * y[1]; w += y[1]; } }, this);
  if (w) return s / w;
  var a = this.d[rid] && this.d[rid][dir][bin]; if (!a) return null;
  for (k in a) { x = a[k]; if (x[1] && (+k < 24) == (slot < 24)) { s += x[0] * x[1]; w += x[1]; } }
  if (w >= MIN_N) return s / w;
  for (k in a) { x = a[k]; s += x[0] * x[1]; w += x[1]; }
  return w >= MIN_N ? s / w : null;
};
// Seconds per km for every section of every route at this hour: { routeId: [[dir 0...], [dir 1...]] }, 0 = not known yet.
Learner.prototype.profile = function (ms) {
  var o = {}, slot = slotOf(ms || Date.now()), any = false;
  for (var rid in this.routes) { var n = this.routes[rid], p = [[], []];
    for (var d = 0; d < 2; d++) for (var i = 0; i < n; i++) { var v = this.pace(rid, d, i, slot); p[d][i] = v ? Math.round(v) : 0; if (v) any = true; }
    o[rid] = p; }
  return any ? o : null;
};
Learner.prototype.save = function (file) { fs.writeFile(file, JSON.stringify(this.d), function () {}); };
Learner.prototype.load = function (file) { try { this.d = JSON.parse(fs.readFileSync(file, 'utf8')); return true; } catch (e) { return false; } };

// Seconds to travel along route r from km a to km b in direction d, using a profile (or a fallback speed).
function travel(prof, r, a, b, d, kmh) {
  var P = prof && prof[r.id] && prof[r.id][d], fb = 3600 / kmh, lo = Math.min(a, b), hi = Math.max(a, b), s = 0;
  for (var x = lo; x < hi - 1e-9;) { var i = Math.floor(x / BIN + 1e-9), e = Math.min(hi, (i + 1) * BIN); s += (e - x) * ((P && P[i]) || fb); x = e; }
  return s;
}
// Feeds a learner from a stream of positions of one bus: measures over at least 100 m, so crawling traffic
// (a few metres per 10 s update) still counts, and ignores layovers at the ends of the route.
function Tracker(learner) { this.L = learner; this.a = {}; }
Tracker.prototype.add = function (bus, rid, p, t, len) {
  var a = this.a[bus];
  if (!a || a.r != rid || t - a.t > 300000 || p < 0.15 || p > len - 0.15) { this.a[bus] = { r: rid, p: p, t: t }; return false; }
  if (Math.abs(p - a.p) < 0.1) return false;
  var ok = this.L.observe(rid, p > a.p ? 0 : 1, a.p, p, a.t, t); this.a[bus] = { r: rid, p: p, t: t }; return ok;
};
module.exports = { Tracker: Tracker, Learner: Learner, travel: travel, slotOf: slotOf, BIN: BIN };
