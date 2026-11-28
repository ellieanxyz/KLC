// Starts the real KLC server on a random port with a throwaway database.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server/server');

async function startTestServer(opts) {
  opts = opts || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'klc-test-'));
  const dbPath = path.join(dir, 'db.json');
  if (opts.seedDb) fs.writeFileSync(dbPath, typeof opts.seedDb === 'string' ? opts.seedDb : JSON.stringify(opts.seedDb));
  const uploadsDir = path.join(dir, 'uploads');
  const photosDir = path.join(dir, 'photos'); fs.mkdirSync(photosDir, { recursive: true });
  const app = createApp({ dbPath, uploadsDir, photosDir, quiet: true, limits: opts.limits });
  await new Promise(function (r) { app.server.listen(0, '127.0.0.1', r); });
  const base = 'http://127.0.0.1:' + app.server.address().port;

  async function call(method, url, body, token, headers) {
    const h = Object.assign({}, headers || {});
    if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
    if (token) h['Authorization'] = 'Bearer ' + token;
    const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
    let data = null;
    try { data = await res.json(); } catch (e) { /* not json */ }
    return { status: res.status, data, headers: res.headers };
  }
  let n = 0;
  async function signup(label) {
    n++;
    const r = await call('POST', '/api/auth/signup', { name: label || 'Test User ' + n, email: 'user' + n + '_' + Date.now() + '@test.com', password: 'password123' });
    if (r.status !== 200) throw new Error('signup failed: ' + JSON.stringify(r.data));
    return { token: r.data.token, state: r.data.state, email: r.data.state.profile.email };
  }
  function futureDate(days) { return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10); }
  async function book(token, extra) {
    const routes = (await call('GET', '/api/routes?from=Seoul&to=Busan', undefined, token)).data.routes;
    const r = routes.find(function (x) { return x.mode === 'ktx'; });
    const body = Object.assign({ from: 'Seoul', to: 'Busan', travelDate: futureDate(10), routeMode: r.mode, depart: r.depart, adults: 1, children: 0 }, extra || {});
    return { route: r, res: await call('POST', '/api/trips', body, token) };
  }
  return {
    base, call, signup, book, futureDate, app, dbPath, uploadsDir, photosDir,
    close: function () { return new Promise(function (r) { app.close(r); }); }
  };
}

// Minimal valid PNG encoder (RGB gradient) so tests can upload a real image with no dependencies.
const zlib = require('zlib');
function crc32(buf) { let c, crc = 0xFFFFFFFF; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xFFFFFFFF) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function makePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 255 / w) | 0; raw[o + 1] = (y * 255 / h) | 0; raw[o + 2] = 140; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const dataUrl = function (buf, mime) { return 'data:' + (mime || 'image/png') + ';base64,' + buf.toString('base64'); };
module.exports = { startTestServer, makePng, dataUrl };
