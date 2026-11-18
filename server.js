// Calicut Bus server. No dependencies.
//   KEY=device-secret ADMIN=first-admin-password TZ=Asia/Kolkata node server.js
// Passengers:  /  map app      /web  website (computers)      /lite  list app      /l  text-only (no JavaScript)      /sms?q=  SMS reply text
// Trackers:    /u?k=KEY&id=KL11A1234&la=11.25&lo=75.78&s=23[&r=1][&c=0-2 crowd][&v=volts][&ago=seconds]      /d  driver phone tracker
// Operators:   /admin  dashboard: each bus owner signs in and sees only their own buses; admins see and manage everything
// Data:        /api/b[?r=1]  JSON      /api/stream  live push (Server-Sent Events)
var http = require('http'), fs = require('fs'), path = require('path'), url = require('url'), crypto = require('crypto');
var DIR = __dirname, DATA = process.env.DATA || DIR, KEY = process.env.KEY || 'changeme', ADMIN = process.env.ADMIN || '',
  PORT = process.env.PORT || 8080, OVER = +process.env.OVERSPEED || 60, STALE = 180;
var D = JSON.parse(fs.readFileSync(path.join(DIR, 'routes.json'), 'utf8')), R = D.routes, AVG = D.avg, RJ = JSON.stringify(D);
// pages without a map get the routes without road geometry (smaller)
var LJ = null;   // set below, once route lengths are known
function page(f, j) { return fs.readFileSync(path.join(DIR, f), 'utf8').replace('/*ROUTES*/null', j); }


// state.json keeps what must survive a restart: per-bus keys and fixed routes, alerts
var SF = path.join(DATA, 'state.json'), st = { meta: {}, alerts: [], seq: 1, users: {} }, saveT = null;
try { st = JSON.parse(fs.readFileSync(SF, 'utf8')); } catch (e) {}
st.users = st.users || {}; st.reports = st.reports || [];
st.reports = st.reports.filter(function (x) { return Date.now() - x.t < 365 * 86400000; });     // keep reports for 12 months (privacy policy)
function pruneLogs() { fs.readdir(DATA, function (e, fl) { (fl || []).forEach(function (f) { var m = /^log-(\d{4}-\d\d-\d\d)\.csv$/.exec(f);
  if (m && Date.now() - Date.parse(m[1]) > 366 * 86400000) fs.unlink(path.join(DATA, f), function () {}); }); }); }
pruneLogs(); setInterval(pruneLogs, 86400000);
try { var old = JSON.parse(fs.readFileSync(path.join(DIR, 'buses.json'), 'utf8')); for (var k in old) if (!st.meta[k]) st.meta[k] = { route: old[k] }; } catch (e) {}
function save() { clearTimeout(saveT); saveT = setTimeout(function () { fs.writeFile(SF, JSON.stringify(st), function () {}); }, 500); }
var buses = {}, V = {}, clients = [], pushT = null, fbSeen = {};
var TT = require('./tt.js'), Push = require('./push.js');

function hav(a, b, c, d) { var p = Math.PI / 180, x = (d - b) * p * Math.cos((a + c) * p / 2), y = (c - a) * p; return Math.sqrt(x * x + y * y) * 6371; }
// r.g is the route's road line [lon, lat]; r.k is how far along it (km) each stop is
R.forEach(function (r) { r.cg = [0]; for (var i = 1; i < r.g.length; i++) r.cg[i] = r.cg[i - 1] + hav(r.g[i - 1][1], r.g[i - 1][0], r.g[i][1], r.g[i][0]);
  r.len = r.cg[r.cg.length - 1]; r.c = r.k.map(function (k) { return Math.min(k, r.len); }); });
LJ = JSON.stringify(Object.assign({}, D, { routes: R.map(function (r) { return { id: r.id, n: r.n, m: r.m, s: r.s, k: r.k, len: +r.len.toFixed(3) }; }) }));
var CT = D.contact || {}, CONTACT_HTML = (CT.email ? 'Email <a href="mailto:' + CT.email + '">' + CT.email + '</a>' : '') + (CT.email && CT.phone ? ' or call ' : '') + (CT.phone || '') || 'Contact the service operator listed on the website.';
var PAGES = { '/privacy': fs.readFileSync(path.join(DIR, 'privacy.html'), 'utf8').replace('{{CONTACT}}', CONTACT_HTML), '/': page('map.html', RJ), '/web': page('web.html', RJ), '/lite': page('index.html', LJ), '/d': page('driver.html', LJ), '/admin': page('admin.html', RJ) };
function route(id) { for (var i = 0; i < R.length; i++) if (R[i].id == id) return R[i]; }
// learned travel times by road section and hour (tt.js); saved every 5 minutes, current hour's profile sent to passengers
var LF = path.join(DATA, 'learned.json'), learner = new TT.Learner(R), tracker = new TT.Tracker(learner), learnDirty = false, PROF = null;
learner.load(LF); PROF = learner.profile();
setInterval(function () { if (learnDirty) { learner.save(LF); learnDirty = false; } }, 300000);
setInterval(function () { PROF = learner.profile(); }, 60000);
process.on('SIGTERM', function () { if (learnDirty) fs.writeFileSync(LF, JSON.stringify(learner.d)); process.exit(0); });
function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

// Snap a GPS point to the route's road line: km from the start, and distance off the line.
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

function update(q) {
  var la = +q.la, lo = +q.lo, id = String(q.id || '').replace(/[^\w-]/g, '').slice(0, 16), m = st.meta[id] || {};
  if (q.k !== (m.key || KEY)) return 403;
  if (!id || !(la > 10.9 && la < 11.7 && lo > 75.5 && lo < 76.2)) return 400;
  var now = Date.now(), ago = Math.max(0, +q.ago || 0), sp = Math.max(0, Math.min(120, +q.s || 0));
  fs.appendFile(path.join(DATA, 'log-' + today() + '.csv'), [now - ago * 1000, id, la, lo, sp].join(',') + '\n', function () {});
  if (ago > 45) return 200;                       // late point from the tracker's offline buffer: history only
  var b = buses[id] || (buses[id] = { id: id, d: 0 }), r = route(q.r || m.route), sn;
  if (r) sn = snap(r, la, lo);
  else {                                          // no route assigned: use the line the bus is actually on
    var cur = route(b.r); sn = cur && snap(cur, la, lo);
    if (!sn || sn.off > 0.4) R.forEach(function (x) { var s = snap(x, la, lo); if (!sn || s.off < sn.off - 0.15) { sn = s; r = x; } });
    r = r || cur;
  }
  if (b.day != today()) { b.day = today(); b.km = 0; b.over = 0; b.max = 0; }
  if (b.la) { var h = hav(b.la, b.lo, la, lo); if (h < 1.5) b.km += h; }
  if (sp > b.max) b.max = sp;
  if (sp > OVER) { if (!b.ov) { b.over++; b.ov = 1; } } else b.ov = 0;
  if (b.r != r.id) { b.r = r.id; b.lp = sn.p; b.t = 0; }
  var dt = (now - b.t) / 1000;                    // learn the real average speed of each route, stops included
  if (b.t && dt > 5 && dt < 120 && sn.p > 0.15 && sn.p < r.len - 0.15) { var inst = Math.abs(sn.p - b.p) / dt * 3600;
    if (inst < 70) V[r.id] = Math.max(8, Math.min(40, (V[r.id] || AVG) * 0.97 + inst * 0.03)); }
  if (sn.off < 0.3 && tracker.add(id, r.id, sn.p, now, r.len)) learnDirty = true;
  if (sn.p - b.lp > 0.03) { b.d = 0; b.lp = sn.p; } else if (b.lp - sn.p > 0.03) { b.d = 1; b.lp = sn.p; }
  b.p = sn.p; b.off = sn.off; b.s = sp; b.t = now; b.la = la; b.lo = lo;
  if (q.c !== undefined && q.c !== '') b.c = Math.max(0, Math.min(2, +q.c | 0));
  if (q.v) b.v = +q.v;
  if (!pushT) pushT = setTimeout(push, 1000);
  return 200;
}

function list(rid) {
  var now = Date.now(), o = [];
  for (var k in buses) { var b = buses[k], a = Math.round((now - b.t) / 1000);
    if ((!rid || b.r == rid) && a <= STALE && b.off < 0.3) { var x = { id: b.id, r: b.r, p: +b.p.toFixed(2), d: b.d, s: Math.round(b.s), a: a, la: b.la, lo: b.lo }; if (b.c != null) x.c = b.c; o.push(x); } }
  return o;
}
function alertsNow() { var now = Date.now(); return st.alerts.filter(function (a) { return !a.until || a.until > now; }); }
function pub(rid) { var v = {}; for (var k in V) v[k] = +V[k].toFixed(1); var o = { b: list(rid), v: v, al: alertsNow(), t: Date.now() }; if (PROF) { if (!rid) o.tt = PROF; else if (PROF[rid]) { o.tt = {}; o.tt[rid] = PROF[rid]; } } return JSON.stringify(o); }
function push() { pushT = null; if (!clients.length) return; var m = 'data: ' + pub() + '\n\n'; clients.forEach(function (c) { c.write(m); }); }
setInterval(function () { clients.forEach(function (c) { c.write(': ping\n\n'); }); }, 25000);

// minutes until bus u reaches stop i of route r travelling in direction dir
function etaBus(r, u, i, dir) {
  var kmh = PROF ? (V[r.id] || AVG) : Math.max(10, (u.s + (V[r.id] || AVG)) / 2), end = u.d ? 0 : r.len;
  if (u.d == dir) { if ((dir ? u.p - r.c[i] : r.c[i] - u.p) < -0.05) return null; return TT.travel(PROF, r, u.p, r.c[i], dir, kmh) / 60; }
  return (TT.travel(PROF, r, u.p, end, u.d, kmh) + 180 + TT.travel(PROF, r, end, r.c[i], dir, kmh)) / 60;   // turns round at the end, waits about 3 min
}
function eta(r, i, dir, bs) {
  var best = null;
  bs.forEach(function (u) { var e = etaBus(r, u, i, dir); if (e !== null && (best === null || e < best)) best = e; });
  return best;
}
function etaTxt(e) { return e === null ? '-' : e < 1 ? 'Now' : Math.round(e) + ' min'; }
function nextStop(r, u) { var n = r.s.length, j;
  if (u.d) { for (j = n - 1; j >= 0; j--) if (r.c[j] <= u.p + 0.05) return j; return 0; }
  for (j = 0; j < n; j++) if (r.c[j] >= u.p - 0.05) return j; return n - 1; }
function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

// ---------- arrival notifications that work with the app closed (Web Push) ----------
var VK = Push.keys(path.join(DATA, 'vapid.json')), PF = path.join(DATA, 'push.json'), watches = [], PUSH_SUBJECT = process.env.PUSH_SUBJECT || (D.contact && D.contact.email ? 'mailto:' + D.contact.email : 'mailto:admin@localhost');
try { watches = JSON.parse(fs.readFileSync(PF, 'utf8')); } catch (e) {}
function savePush() { fs.writeFile(PF, JSON.stringify(watches), function () {}); }
function slug(x) { return String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
function pushWatch(j) {
  var sub = j && j.sub, r = route(j && j.r), d = j && j.d == 1 ? 1 : 0, i = -1;
  if (!sub || typeof sub.endpoint != 'string' || sub.endpoint.length > 600 || !/^https:\/\//.test(sub.endpoint) && !/^http:\/\/localhost[:/]/.test(sub.endpoint) ||
      !sub.keys || typeof sub.keys.p256dh != 'string' || typeof sub.keys.auth != 'string' || !r) return 'bad request';
  r.s.forEach(function (x, n) { if (slug(x[0]) == j.k) i = n; }); if (i < 0) return 'unknown stop';
  watches = watches.filter(function (w) { return !(w.sub.endpoint == sub.endpoint && w.r == r.id && w.i == i && w.d == d); });
  if (watches.filter(function (w) { return w.sub.endpoint == sub.endpoint; }).length >= 3) return 'At most 3 alerts at a time';
  if (watches.length > 20000) return 'busy';
  watches.push({ sub: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh.slice(0, 100), auth: sub.keys.auth.slice(0, 40) } }, r: r.id, i: i, d: d, k: j.k, ml: j.ml ? 1 : 0, until: Date.now() + 2 * 3600000 });
  savePush(); return null;
}
setInterval(function () {                       // every 10 s: tell everyone whose bus is now 3 minutes away
  if (!watches.length) return;
  var now = Date.now(), keep = [], changed = false;
  watches.forEach(function (w) {
    var r = route(w.r); if (!r || w.until < now) { changed = true; return; }
    var e = eta(r, w.i, w.d, list(r.id));
    if (e === null || e > 3) return keep.push(w);
    changed = true; var st = r.s[w.i], to = r.s[w.d ? 0 : r.s.length - 1];
    var msg = w.ml ? { title: 'റൂട്ട് ' + r.id + ' ബസ് എത്താറായി', body: st[1] + ' — ' + to[1] + ' ബസ് ഏകദേശം ' + Math.max(1, Math.round(e)) + ' മിനിറ്റിൽ' }
                   : { title: 'Route ' + r.id + ' bus is ' + (e < 1 ? 'arriving' : Math.round(e) + ' min away'), body: 'At ' + st[0] + ', going to ' + to[0] };
    msg.url = '/#s-' + w.k; msg.tag = 'cb-' + w.r + '-' + w.i + '-' + w.d;
    Push.send(VK, PUSH_SUBJECT, w.sub, msg, function (err, code) { if (err || code >= 400) console.log('push failed', code || err.message); });
  });
  if (changed) { watches = keep; savePush(); }
}, 10000);

// Plain HTML for button phones: no script, no styles, tiny, auto refresh.
function lite(q) {
  var h = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">', r = route(q.r);
  if (!r) return h + '<title>Calicut Bus</title></head><body><b>Calicut Bus</b><br>' + alertsNow().map(function (a) { return '! ' + esc(a.t) + '<br>'; }).join('') +
    R.map(function (x) { return '<a href="/l?r=' + x.id + '">' + x.id + '. ' + x.n + '</a><br>'; }).join('') + '</body></html>';
  var dir = q.d == 1 ? 1 : 0, n = r.s.length, bs = list(r.id);
  h += '<meta http-equiv="refresh" content="30"><title>' + r.n + '</title></head><body><a href="/l">Back</a><br><b>' + r.id + '. To ' + r.s[dir ? 0 : n - 1][0] +
    '</b><br><a href="/l?r=' + r.id + '&d=' + (dir ? 0 : 1) + '">Other direction</a><br>';
  for (var x = 0; x < n; x++) { var i = dir ? n - 1 - x : x;
    bs.forEach(function (u) { if (u.d == dir && nextStop(r, u) == i) h += '<b>&gt;&gt; BUS ' + u.id + (u.c == 2 ? ' (full)' : '') + '</b><br>'; });
    h += r.s[i][0] + ': ' + etaTxt(eta(r, i, dir, bs)) + '<br>'; }
  return h + new Date().toTimeString().slice(0, 5) + '</body></html>';
}

// One short text answer, fits an SMS.
function sms(q) {
  q = String(q || '').trim().toLowerCase().replace(/^bus\s*/, '');
  var r = route(q), out = [];
  if (r) { var bs = list(r.id), n = r.s.length;
    if (!bs.length) return 'Route ' + r.id + ' ' + r.n + ': no bus tracked now.';
    return 'Route ' + r.id + ': ' + bs.map(function (u) { return u.id + ' near ' + r.s[nextStop(r, u)][0] + ' to ' + r.s[u.d ? 0 : n - 1][0]; }).join('; ');
  }
  if (q.length < 3) return 'Send route number (1-' + R.length + ') or stop name. Eg: THONDAYAD';
  R.forEach(function (r) { var n = r.s.length, bs = list(r.id);
    for (var i = 0; i < n; i++) if (r.s[i][0].toLowerCase().indexOf(q) == 0) {
      if (i < n - 1) out.push('R' + r.id + ' to ' + r.s[n - 1][0] + ' ' + etaTxt(eta(r, i, 0, bs)));
      if (i > 0) out.push('R' + r.id + ' to ' + r.s[0][0] + ' ' + etaTxt(eta(r, i, 1, bs)));
      break; } });
  return out.length ? q.toUpperCase() + ': ' + out.join(', ') : 'Stop not found. Send route number (1-' + R.length + ') or stop name.';
}

function body(req, cb) { var s = ''; req.on('data', function (c) { s += c; if (s.length > 10000) req.destroy(); }); req.on('end', function () { try { cb(JSON.parse(s || '{}')); } catch (e) { cb(null); } }); }
// visitor's address; behind a hosting proxy (Render, Caddy, nginx) set TRUST_PROXY=1 so limits apply per visitor, not per proxy
var TRUST_PROXY = !!process.env.TRUST_PROXY;
function ipOf(req) { var f = TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); return f || req.socket.remoteAddress; }
function cleanId(s) { return String(s || '').replace(/[^\w-]/g, '').slice(0, 16); }

// ---------- operator accounts ----------
// st.users[name] = { name, role: 'admin' | 'owner', full, phone, salt, hash, made }; a bus belongs to st.meta[id].owner
function hashPw(pw, salt) { return crypto.scryptSync(String(pw), salt, 32).toString('hex'); }
function setPw(u, pw) { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPw(pw, u.salt); }
function pwOk(u, pw) { var h = Buffer.from(hashPw(pw, u.salt), 'hex'), k = Buffer.from(u.hash, 'hex'); return h.length == k.length && crypto.timingSafeEqual(h, k); }
function goodPw(pw) { return typeof pw == 'string' && pw.length >= 8 && pw.length <= 200; }
function cleanUser(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32); }
if (!Object.keys(st.users).length && ADMIN) {            // first start: ADMIN password creates the first admin account, user name "admin"
  st.users.admin = { name: 'admin', role: 'admin', full: 'Administrator', made: Date.now() }; setPw(st.users.admin, ADMIN); save();
}
var sessions = {}, tries = {}, SESSION_H = 12;
function cookie(req, n) { var m = new RegExp('(?:^|;\\s*)' + n + '=([^;]+)').exec(req.headers.cookie || ''); return m && m[1]; }
function who(req) {
  var t = cookie(req, 'cbs'), s = t && sessions[t];
  if (!s || s.exp < Date.now() || !st.users[s.user]) { if (t) delete sessions[t]; return null; }
  s.exp = Date.now() + SESSION_H * 3600000; return st.users[s.user];
}
function audit(u, what) { fs.appendFile(path.join(DATA, 'audit.log'), new Date().toISOString() + ' ' + (u ? u.name : '-') + ' ' + what + '\n', function () {}); }
function mine(u, id) { return u.role == 'admin' || (st.meta[id] && st.meta[id].owner == u.name); }
function userList() { return Object.keys(st.users).sort().map(function (k) { var u = st.users[k], n = 0;
  for (var id in st.meta) if (st.meta[id].owner == k) n++; return { name: k, role: u.role, full: u.full || '', phone: u.phone || '', buses: n }; }); }

function admin(p, q, req, res, send) {
  var json = function (o) { send(200, 'application/json', JSON.stringify(o)); }, err = function (c, m) { send(c, 'text/plain', m); };
  var ip = ipOf(req), secure = (TRUST_PROXY && (req.headers['x-forwarded-proto'] || '') == 'https') || req.socket.encrypted;
  if (p == '/admin/api/login' && req.method == 'POST') return body(req, function (j) {
    var now = Date.now(), tr = tries[ip] = (tries[ip] || []).filter(function (t) { return now - t < 600000; });
    if (tr.length >= 8) return err(429, 'Too many attempts. Try again in 10 minutes.');
    var u = j && st.users[cleanUser(j.user)];
    if (!u || !pwOk(u, j.pass || '')) { tr.push(now); audit(null, 'failed sign-in "' + cleanUser(j && j.user) + '" from ' + ip); return err(401, 'Wrong user name or password.'); }
    var t = crypto.randomBytes(32).toString('hex'); sessions[t] = { user: u.name, exp: now + SESSION_H * 3600000 }; tries[ip] = [];
    res.setHeader('Set-Cookie', 'cbs=' + t + '; HttpOnly; SameSite=Strict; Path=/admin' + (secure ? '; Secure' : '') + '; Max-Age=' + SESSION_H * 3600);
    audit(u, 'signed in'); json({ name: u.name, role: u.role, full: u.full || '' });
  });
  var u = who(req);
  if (!u) return err(401, Object.keys(st.users).length ? 'Please sign in.' : 'No accounts yet: start the server with ADMIN=<password> to create the first admin.');
  if (req.method == 'POST' && req.headers['x-cb'] != '1') return err(403, 'bad request');     // blocks forms posted from other sites
  if (p == '/admin/api/me') return json({ name: u.name, role: u.role, full: u.full || '' });
  if (p == '/admin/api/logout') { delete sessions[cookie(req, 'cbs')]; res.setHeader('Set-Cookie', 'cbs=; Path=/admin; Max-Age=0'); audit(u, 'signed out'); return json({ ok: 1 }); }
  if (p == '/admin/api/state') { var now = Date.now(), all = {}, id;
    for (id in st.meta) if (mine(u, id)) all[id] = { id: id, never: true };
    for (id in buses) if (mine(u, id)) { var b = buses[id]; all[id] = { id: id, r: b.r, a: Math.round((now - b.t) / 1000), s: Math.round(b.s), off: +b.off.toFixed(2), km: +(b.km || 0).toFixed(1), over: b.over || 0, max: Math.round(b.max || 0), c: b.c, v: b.v, la: b.la, lo: b.lo, d: b.d }; }
    for (id in all) { var m = st.meta[id] || {}; all[id].fixed = m.route || ''; all[id].key = !!m.key; all[id].owner = m.owner || ''; }
    var o = { me: { name: u.name, role: u.role, full: u.full || '' }, buses: Object.keys(all).sort().map(function (k) { return all[k]; }), alerts: st.alerts, over: OVER, stale: STALE };
    if (u.role == 'admin') { o.viewers = clients.length; o.users = userList(); }
    o.sosOpen = st.reports.filter(function (x) { return x.type == 'sos' && !x.done && now - x.t < 86400000 && (u.role == 'admin' || x.owner == u.name); }).length;
    return json(o); }
  if (p == '/admin/api/history') { var want = cleanId(q.id); if (!mine(u, want)) return err(403, 'Not your bus.');
    var f = path.join(DATA, 'log-' + String(q.date).replace(/[^\d-]/g, '') + '.csv');
    return fs.readFile(f, 'utf8', function (e, d) { var o = []; if (!e) d.split('\n').forEach(function (l) { var c = l.split(','); if (c[1] == want) o.push([+c[0], +c[2], +c[3], +c[4]]); });
      o.sort(function (a, b) { return a[0] - b[0]; }); json(o.slice(-8000)); }); }
  if (p == '/admin/api/reports') return json(st.reports.filter(function (x) { return u.role == 'admin' || (x.owner && x.owner == u.name); }).slice(-100).reverse());
  if (p == '/admin/api/feedback') { if (u.role != 'admin') return err(403, 'Admins only.');
    return fs.readFile(path.join(DATA, 'feedback.log'), 'utf8', function (e, d) { json(e ? [] : d.trim().split('\n').slice(-50).reverse()); }); }
  if (p == '/admin/api/audit') { if (u.role != 'admin') return err(403, 'Admins only.');
    return fs.readFile(path.join(DATA, 'audit.log'), 'utf8', function (e, d) { json(e ? [] : d.trim().split('\n').slice(-100).reverse()); }); }
  if (req.method != 'POST') return err(404, 'not found');
  body(req, function (j) { if (!j) return err(400, 'bad request');
    var id = cleanId(j.id), m, x;
    if (p == '/admin/api/password') {                        // anyone: change own password
      if (!pwOk(u, j.old || '')) return err(400, 'Current password is wrong.');
      if (!goodPw(j.pass)) return err(400, 'Use at least 8 characters.');
      setPw(u, j.pass); save(); audit(u, 'changed own password');
      for (var t in sessions) if (sessions[t].user == u.name && t != cookie(req, 'cbs')) delete sessions[t];
      return json({ ok: 1 }); }
    if (p == '/admin/api/report/done') { var rp = st.reports.filter(function (x) { return x.id == j.id; })[0];
      if (!rp || !(u.role == 'admin' || rp.owner == u.name)) return err(404, 'No such report.');
      rp.done = u.name + ' ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + (j.note ? ': ' + String(j.note).slice(0, 200) : ''); save(); audit(u, 'closed report #' + rp.id); return json({ ok: 1 }); }
    if (p == '/admin/api/add' && id) {                       // register a bus: owners add to their own fleet, admins choose the owner
      if (st.meta[id]) return err(409, id + ' is already registered' + (mine(u, id) ? '.' : ' to another owner. Ask an admin.'));
      var own = u.role == 'admin' ? cleanUser(j.owner) : u.name;
      if (own && !st.users[own]) return err(400, 'No such owner.');
      m = st.meta[id] = { owner: own || undefined, key: crypto.randomBytes(8).toString('hex') }; save(); audit(u, 'added bus ' + id + (own ? ' for ' + own : ''));
      return json({ key: m.key }); }
    if (/^\/admin\/api\/(route|key|remove)$/.test(p) && id) {
      if (!mine(u, id)) return err(403, 'Not your bus.');
      m = st.meta[id] = st.meta[id] || {};
      if (p == '/admin/api/route') { if (route(j.r)) m.route = j.r; else delete m.route; save(); audit(u, 'set route of ' + id + ' to ' + (m.route || 'auto')); return json({ ok: 1 }); }
      if (p == '/admin/api/key') { m.key = crypto.randomBytes(8).toString('hex'); save(); audit(u, 'new device key for ' + id); return json({ key: m.key }); }
      if (p == '/admin/api/remove') { delete st.meta[id]; delete buses[id]; save(); audit(u, 'removed bus ' + id); return json({ ok: 1 }); }
    }
    if (u.role != 'admin') return err(403, 'Admins only.');
    // ---- admin only below ----
    if (p == '/admin/api/owner' && id) { x = cleanUser(j.owner); if (x && !st.users[x]) return err(400, 'No such owner.');
      m = st.meta[id] = st.meta[id] || {}; if (x) m.owner = x; else delete m.owner; save(); audit(u, 'gave bus ' + id + ' to ' + (x || 'nobody')); return json({ ok: 1 }); }
    if (p == '/admin/api/user') {                             // create an account
      x = cleanUser(j.name); if (x.length < 3) return err(400, 'User name: at least 3 letters or digits.');
      if (st.users[x]) return err(409, 'That user name is taken.');
      if (!goodPw(j.pass)) return err(400, 'Password: at least 8 characters.');
      st.users[x] = { name: x, role: j.role == 'admin' ? 'admin' : 'owner', full: String(j.full || '').slice(0, 80), phone: String(j.phone || '').replace(/[^\d+ ]/g, '').slice(0, 20), made: Date.now() };
      setPw(st.users[x], j.pass); save(); audit(u, 'created ' + st.users[x].role + ' ' + x); return json({ ok: 1 }); }
    if (p == '/admin/api/user/reset') { x = st.users[cleanUser(j.name)]; if (!x) return err(404, 'No such user.');
      if (!goodPw(j.pass)) return err(400, 'Password: at least 8 characters.');
      setPw(x, j.pass); for (var s2 in sessions) if (sessions[s2].user == x.name) delete sessions[s2]; save(); audit(u, 'reset password of ' + x.name); return json({ ok: 1 }); }
    if (p == '/admin/api/user/del') { x = cleanUser(j.name); if (!st.users[x]) return err(404, 'No such user.');
      if (x == u.name) return err(400, 'You cannot delete your own account.');
      delete st.users[x]; for (var b2 in st.meta) if (st.meta[b2].owner == x) delete st.meta[b2].owner;
      for (var s3 in sessions) if (sessions[s3].user == x) delete sessions[s3]; save(); audit(u, 'deleted user ' + x + ' (their buses are now unassigned)'); return json({ ok: 1 }); }
    if (p == '/admin/api/alert' && j.t) { st.alerts.push({ id: st.seq++, t: String(j.t).slice(0, 200), m: String(j.m || '').slice(0, 300), r: route(j.r) ? j.r : '', until: +j.hours ? Date.now() + j.hours * 3600000 : 0 }); save(); push(); audit(u, 'posted alert: ' + String(j.t).slice(0, 80)); return json({ ok: 1 }); }
    if (p == '/admin/api/alert/del') { st.alerts = st.alerts.filter(function (a) { return a.id != j.id; }); save(); push(); audit(u, 'removed alert ' + j.id); return json({ ok: 1 }); }
    err(404, 'not found'); });
}

var TYPES = { '.png': 'image/png', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.pbf': 'application/x-protobuf', '.pmtiles': 'application/octet-stream' };
var STATIC = { '/manifest.json': 1, '/sw.js': 1, '/icon.svg': 1, '/icon-192.png': 1, '/icon-512.png': 1, '/icon-maskable-512.png': 1 };
// map files (/map/...) with Range support: the map reads only the parts of kozhikode.pmtiles it needs
function mapFile(p, req, res) {
  var f = path.join(DIR, path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
  if (f.indexOf(path.join(DIR, 'map')) != 0) { res.writeHead(404); return res.end(); }
  fs.stat(f, function (e, st) {
    if (e || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    var h = { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=604800', 'Accept-Ranges': 'bytes' },
      m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) { var a = +m[1], b = m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      if (a > b) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      h['Content-Range'] = 'bytes ' + a + '-' + b + '/' + st.size; h['Content-Length'] = b - a + 1; res.writeHead(206, h);
      return fs.createReadStream(f, { start: a, end: b }).pipe(res); }
    h['Content-Length'] = st.size; res.writeHead(200, h); fs.createReadStream(f).pipe(res);
  });
}
http.createServer(function (req, res) {
  var u = url.parse(req.url, true), p = u.pathname, q = u.query;
  function send(code, type, b) { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' }); res.end(b); }
  if (p.indexOf('/map/') == 0) return mapFile(p, req, res);
  if (p == '/u') { var c = update(q); return send(c, 'text/plain', c == 200 ? 'ok' : c == 403 ? 'key' : 'bad'); }
  if (p == '/api/b') return send(200, 'application/json', pub(q.r));
  if (p == '/api/stream') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.write('data: ' + pub() + '\n\n');
    clients.push(res); return req.on('close', function () { clients = clients.filter(function (x) { return x != res; }); }); }
  if (p == '/api/feedback' && req.method == 'POST') { var ip = ipOf(req), now = Date.now();
    if (fbSeen[ip] && now - fbSeen[ip] < 10000) return send(429, 'text/plain', 'slow down'); fbSeen[ip] = now;
    return body(req, function (j) { if (!j || !j.text) return send(400, 'text/plain', 'bad');
      fs.appendFile(path.join(DATA, 'feedback.log'), new Date().toISOString() + ' ' + String(j.text).replace(/\s+/g, ' ').slice(0, 500) + '\n', function () {}); send(200, 'text/plain', 'ok'); }); }
  if (p == '/api/push/key') return send(200, 'text/plain', VK.pub);
  if (p == '/api/sos' && req.method == 'POST') {   // SOS or problem report from a passenger: goes to the bus owner and administrators
    var ipk = 'sos' + ipOf(req), nw = Date.now(); fbSeen[ipk] = (fbSeen[ipk] || []).filter(function (x) { return nw - x < 600000; });
    if (fbSeen[ipk].length >= 5) return send(429, 'text/plain', 'Too many reports from this phone. Call 112 in an emergency.');
    return body(req, function (j) {
      if (!j || (j.type != 'sos' && j.type != 'report')) return send(400, 'text/plain', 'bad request');
      var bid = cleanId(j.bus), la = +j.la, lo = +j.lo, ok = la > 10.9 && la < 11.7 && lo > 75.5 && lo < 76.2;
      var rp = { id: st.seq++, t: nw, type: j.type, bus: bid, owner: (st.meta[bid] || {}).owner || '', r: buses[bid] ? buses[bid].r : '', cat: String(j.cat || '').slice(0, 40),
        note: String(j.note || '').replace(/\s+/g, ' ').slice(0, 500), la: ok ? +la.toFixed(5) : null, lo: ok ? +lo.toFixed(5) : null, done: '' };
      fbSeen[ipk].push(nw); st.reports.push(rp); if (st.reports.length > 2000) st.reports.shift(); save();
      audit(null, (j.type == 'sos' ? 'SOS' : 'report') + ' #' + rp.id + ' bus ' + (bid || '-')); send(200, 'text/plain', 'ok');
    });
  }
  if ((p == '/api/push/watch' || p == '/api/push/cancel') && req.method == 'POST') return body(req, function (j) {
    if (p == '/api/push/cancel') { var n = watches.length; watches = watches.filter(function (w) { return !(j && j.endpoint && w.sub.endpoint == j.endpoint && (!j.r || (w.r == j.r && w.k == j.k && w.d == (j.d == 1 ? 1 : 0)))); }); if (n != watches.length) savePush(); return send(200, 'text/plain', 'ok'); }
    var e = pushWatch(j); send(e ? 400 : 200, 'text/plain', e || 'ok'); });
  if (p == '/l') return send(200, 'text/html; charset=utf-8', lite(q));
  if (p == '/sms') return send(200, 'text/plain; charset=utf-8', sms(q.q || q.text || q.message));
  if (p.indexOf('/admin/api/') == 0) return admin(p, q, req, res, send);
  if (PAGES[p]) return send(200, 'text/html; charset=utf-8', PAGES[p]);
  if (p == '/favicon.ico') p = '/icon.svg';
  if (p == '/healthz') return send(200, 'text/plain', 'ok');
  // Android app link: proves this site belongs to the Play Store app, so it opens full screen without a browser bar
  if (p == '/.well-known/assetlinks.json') { var fps = String(process.env.ANDROID_SHA256 || '').split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=3600' });
    return res.end(JSON.stringify(fps.length ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: process.env.ANDROID_PACKAGE || 'com.calicutbus.app', sha256_cert_fingerprints: fps } }] : [])); }
  if (STATIC[p]) return fs.readFile(path.join(DIR, p), function (e, d) { e ? send(404, 'text/plain', 'not found') : send(200, TYPES[path.extname(p)], d); });
  send(404, 'text/plain', 'not found');
}).listen(PORT, function () { console.log('Calicut Bus on :' + PORT + (Object.keys(st.users).length ? '' : '  (no operator accounts: start once with ADMIN=<password> to create the first admin)')); });
