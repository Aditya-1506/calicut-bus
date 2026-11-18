// Test without hardware: drives a pretend bus up and down a route along its road line.
// node fake-bus.js [routeId] [busId] [http://localhost:8080] [key]      env: SPEED (km/h, default 22), EVERY (ms, default 10000), START (km)
var http = require('http'), D = require('./routes.json');
var rid = process.argv[2] || '1', id = process.argv[3] || 'TEST1', base = process.argv[4] || 'http://localhost:8080', key = process.argv[5] || process.env.KEY || 'changeme';
var r = D.routes.filter(function (x) { return x.id == rid; })[0], g = r.g, cg = [0], SP = +process.env.SPEED || 22, EVERY = +process.env.EVERY || 10000;
function hav(a, b, c, d) { var p = Math.PI / 180, x = (d - b) * p * Math.cos((a + c) * p / 2), y = (c - a) * p; return Math.sqrt(x * x + y * y) * 6371; }
for (var i = 1; i < g.length; i++) cg[i] = cg[i - 1] + hav(g[i - 1][1], g[i - 1][0], g[i][1], g[i][0]);
var L = cg[cg.length - 1], p = +process.env.START || 0, dir = 1;
function at(p) { for (var i = 1; i < g.length; i++) if (cg[i] >= p) { var f = (p - cg[i - 1]) / (cg[i] - cg[i - 1] || 1); return [g[i - 1][1] + (g[i][1] - g[i - 1][1]) * f, g[i - 1][0] + (g[i][0] - g[i - 1][0]) * f]; } return [g[g.length - 1][1], g[g.length - 1][0]]; }
function tick() {
  var ll = at(p);
  http.get(base + '/u?k=' + key + '&id=' + id + '&r=' + rid + '&la=' + ll[0].toFixed(5) + '&lo=' + ll[1].toFixed(5) + '&s=' + SP + '&c=' + (Math.random() * 3 | 0), function (res) { console.log(res.statusCode, ll[0].toFixed(5), ll[1].toFixed(5)); res.resume(); })
    .on('error', function (e) { console.log(e.message); });
  p += dir * SP * EVERY / 3600000 * (process.env.FAST ? 30 : 1);
  if (p > L) { p = L; dir = -1; } if (p < 0) { p = 0; dir = 1; }
}
tick(); setInterval(tick, EVERY);
