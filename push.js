// Web Push without extra packages: VAPID sign-in (RFC 8292) and message encryption (RFC 8291, aes128gcm).
// The phone's browser vendor (Google, Apple, Mozilla) delivers the message even when the app is closed.
var crypto = require('crypto'), https = require('https'), http = require('http'), fs = require('fs');

function b64u(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64u(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
function hkdf(salt, ikm, info, len) { return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len)); }

// Server identity keys, made once and kept in vapid.json
function keys(file) {
  try { var k = JSON.parse(fs.readFileSync(file, 'utf8')); if (k.pub && k.priv) return k; } catch (e) {}
  var e = crypto.createECDH('prime256v1'); e.generateKeys();
  var k2 = { pub: b64u(e.getPublicKey()), priv: b64u(e.getPrivateKey()) };
  fs.writeFileSync(file, JSON.stringify(k2), { mode: 0o600 }); return k2;
}
function privKeyObject(k) {
  var pub = unb64u(k.pub);
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: k.priv, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)) }, format: 'jwk' });
}
function vapidHeader(k, endpoint, subject) {
  var aud = new URL(endpoint).origin, now = Math.floor(Date.now() / 1000);
  var data = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64u(JSON.stringify({ aud: aud, exp: now + 12 * 3600, sub: subject }));
  var sig = crypto.sign('sha256', Buffer.from(data), { key: privKeyObject(k), dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + data + '.' + b64u(sig) + ', k=' + k.pub;
}
// Encrypt a message for one browser subscription (RFC 8291)
function encrypt(sub, text) {
  var uaPub = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  var as = crypto.createECDH('prime256v1'); as.generateKeys(); var asPub = as.getPublicKey(), shared = as.computeSecret(uaPub);
  var ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32);
  var salt = crypto.randomBytes(16), cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  var c = crypto.createCipheriv('aes-128-gcm', cek, nonce), body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  var head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = 65;
  return Buffer.concat([head, asPub, body]);
}
// Send; cb(err, statusCode). 404 or 410 means the subscription is gone and should be forgotten.
function send(k, subject, sub, payload, cb) {
  var body, u;
  try { body = encrypt(sub, JSON.stringify(payload)); u = new URL(sub.endpoint); } catch (e) { return cb(e); }
  var req = (u.protocol == 'http:' ? http : https).request(u, { method: 'POST', timeout: 10000, headers: {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': body.length,
    TTL: '300', Urgency: 'high', Authorization: vapidHeader(k, sub.endpoint, subject) } }, function (res) { res.resume(); cb(null, res.statusCode); });
  req.on('error', cb); req.on('timeout', function () { req.destroy(new Error('timeout')); }); req.end(body);
}
module.exports = { keys: keys, send: send, encrypt: encrypt, b64u: b64u, unb64u: unb64u, hkdf: hkdf };
