const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { startTestServer, makePng, dataUrl } = require('./helpers');

let T;
test.before(async function () { T = await startTestServer({ limits: { signupPerIp: 10000 } }); });
test.after(async function () { await T.close(); });

/* ---------------- Static serving / exposure ---------------- */
test('db.json, server source, README and dotfiles are NOT downloadable', async function () {
  for (const p of ['/server/db.json', '/server/server.js', '/server/db.backup.json', '/README.md', '/package.json', '/.gitignore', '/tests/api.test.js']) {
    const r = await fetch(T.base + p);
    assert.equal(r.status, 404, p + ' should be 404');
  }
});
test('path traversal attempts are rejected', async function () {
  for (const p of ['/css/../server/db.json', '/css/%2e%2e/server/db.json', '/%2e%2e/%2e%2e/etc/passwd', '/css/..%2fserver%2fdb.json', '/js//..//server/db.json']) {
    const r = await fetch(T.base + p);
    assert.ok([400, 404].includes(r.status), p + ' got ' + r.status);
  }
});
test('malformed URL returns 400 and does not crash the server', async function () {
  const r = await fetch(T.base + '/%E0%A4%A');
  assert.equal(r.status, 400);
  assert.equal((await fetch(T.base + '/api/health')).status, 200);
});
test('pages and assets are served with security headers + CSP', async function () {
  for (const p of ['/', '/login.html', '/dashboard.html', '/css/style.css', '/js/main.js', '/vendor/bootstrap/js/bootstrap.bundle.min.js', '/vendor/bootstrap-icons/fonts/bootstrap-icons.woff2', '/images/favicon.svg']) {
    const r = await fetch(T.base + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  const h = await fetch(T.base + '/');
  assert.match(h.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(h.headers.get('x-frame-options'), 'DENY');
});
test('gzip and 304 caching work', async function () {
  const r = await fetch(T.base + '/css/style.css', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(r.headers.get('content-encoding'), 'gzip');
  const etag = r.headers.get('etag');
  const r2 = await fetch(T.base + '/css/style.css', { headers: { 'If-None-Match': etag } });
  assert.equal(r2.status, 304);
});
test('no page has an inline script or external script/CSS host', function () {
  const root = path.join(__dirname, '..');
  for (const f of fs.readdirSync(root).filter(function (x) { return x.endsWith('.html'); })) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!/<script>/i.test(s), f + ' has inline script');
    assert.ok(!/<script[^>]+src="https?:/i.test(s), f + ' loads external script');
    assert.ok(!/ on(click|change|submit|load|error)=/i.test(s), f + ' has inline handler');
  }
});

/* ---------------- Auth ---------------- */
test('signup validates input', async function () {
  const bad = [
    [{ name: '', email: 'a@b.co', password: 'password1' }, 400],
    [{ name: 'A', email: 'nope', password: 'password1' }, 400],
    [{ name: 'A', email: 'a@b.co', password: 'short' }, 400],
    [{ name: 'A', email: 'a@b.co', password: 'x'.repeat(129) }, 400],
    [{ name: 'A', email: 'a@b.co', password: 12345678 }, 400]
  ];
  for (const [body, code] of bad) assert.equal((await T.call('POST', '/api/auth/signup', body)).status, code, JSON.stringify(body).slice(0, 60));
});
test('duplicate email is rejected (case-insensitive) and simultaneous signups cannot both win', async function () {
  const email = 'dupe' + Date.now() + '@test.com';
  const mk = function (e) { return T.call('POST', '/api/auth/signup', { name: 'D', email: e, password: 'password123' }); };
  const rs = await Promise.all([mk(email), mk(email.toUpperCase()), mk(email)]);
  assert.equal(rs.filter(function (r) { return r.status === 200; }).length, 1);
  assert.equal(rs.filter(function (r) { return r.status === 409; }).length, 2);
});
test('signup flooding from one IP is rate limited', async function () {
  const L = await startTestServer({ limits: { signupPerIp: 2 } });
  await L.signup(); await L.signup();
  const r = await L.call('POST', '/api/auth/signup', { name: 'X', email: 'x' + Date.now() + '@t.com', password: 'password123' });
  assert.equal(r.status, 429);
  await L.close();
});
test('login errors do not reveal whether an email exists', async function () {
  const u = await T.signup();
  const a = await T.call('POST', '/api/auth/login', { email: u.email, password: 'wrongpassword' });
  const b = await T.call('POST', '/api/auth/login', { email: 'nobody@nowhere.com', password: 'wrongpassword' });
  assert.equal(a.status, 401); assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});
test('passwords are scrypt-hashed and session tokens are not stored raw', async function () {
  const u = await T.signup();
  const db = JSON.parse(fs.readFileSync(T.dbPath, 'utf8'));
  const rec = Object.values(db.users).find(function (x) { return x.email === u.email; });
  assert.equal(rec.hashAlgo, 'scrypt');
  assert.ok(!JSON.stringify(db).includes(u.token), 'raw token found in db.json');
  assert.ok(!JSON.stringify(db).includes('password123'));
});
test('protected routes need a valid token; logout invalidates it', async function () {
  assert.equal((await T.call('GET', '/api/me')).status, 401);
  assert.equal((await T.call('GET', '/api/me', undefined, 'garbage')).status, 401);
  const u = await T.signup();
  assert.equal((await T.call('GET', '/api/me', undefined, u.token)).status, 200);
  assert.equal((await T.call('POST', '/api/auth/logout', {}, u.token)).status, 200);
  assert.equal((await T.call('GET', '/api/me', undefined, u.token)).status, 401);
});
test('expired sessions are rejected', async function () {
  const u = await T.signup();
  for (const k of Object.keys(T.app.store.db.sessions)) T.app.store.db.sessions[k].expiresAt = Date.now() - 1000;
  assert.equal((await T.call('GET', '/api/me', undefined, u.token)).status, 401);
});
test('brute-force login is rate limited (429 + Retry-After)', async function () {
  const L = await startTestServer({ limits: { loginFailures: 3 } });
  const u = await L.signup();
  let last;
  for (let i = 0; i < 4; i++) last = await L.call('POST', '/api/auth/login', { email: u.email, password: 'wrongwrong' + i });
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
  // even the correct password is blocked while locked out
  assert.equal((await L.call('POST', '/api/auth/login', { email: u.email, password: 'password123' })).status, 429);
  await L.close();
});
test('profile update validates + keeps login email in sync + blocks duplicates', async function () {
  const a = await T.signup(), b = await T.signup();
  assert.equal((await T.call('PATCH', '/api/me', { email: b.email }, a.token)).status, 409);
  assert.equal((await T.call('PATCH', '/api/me', { email: 'not an email' }, a.token)).status, 400);
  assert.equal((await T.call('PATCH', '/api/me', { name: '   ' }, a.token)).status, 400);
  assert.equal((await T.call('PATCH', '/api/me', {}, a.token)).status, 400);
  const ne = 'new' + Date.now() + '@test.com';
  const ok = await T.call('PATCH', '/api/me', { name: 'Jane Q Doe', email: ne }, a.token);
  assert.equal(ok.status, 200); assert.equal(ok.data.state.profile.initials, 'JD');
  assert.equal((await T.call('POST', '/api/auth/login', { email: ne, password: 'password123' })).status, 200);
  assert.equal((await T.call('POST', '/api/auth/login', { email: a.email, password: 'password123' })).status, 401);
});

/* ---------------- Request hygiene ---------------- */
test('invalid JSON -> 400, wrong content-type -> 415, oversized -> 413, unknown route -> 404, wrong method -> 405', async function () {
  const u = await T.signup();
  assert.equal((await T.call('POST', '/api/auth/login', '{bad json')).status, 400);
  assert.equal((await T.call('POST', '/api/auth/login', '{"email":"a"}', null, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await T.call('POST', '/api/auth/login', JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(200000) }))).status, 413);
  assert.equal((await T.call('GET', '/api/nope', undefined, u.token)).status, 404);
  const m = await T.call('DELETE', '/api/me', undefined, u.token);
  assert.equal(m.status, 405); assert.ok(m.headers.get('allow'));
  assert.equal((await T.call('POST', '/api/auth/login', '[1,2]')).status, 400);
});

/* ---------------- Trips / pricing ---------------- */
test('booking prices come from the server, not the client', async function () {
  const u = await T.signup();
  const { route, res } = await T.book(u.token, { transportation: 1, serviceFee: 0, total: 1, price: 1, adults: 2, children: 1 });
  assert.equal(res.status, 200);
  const t = res.data.trip;
  assert.equal(t.transportation, route.price * 3);
  assert.equal(t.total, route.price * 3 + 2000);
  assert.equal(t.passengersLabel, '2 Adults, 1 Child');
  assert.equal(res.data.state.points, 500);
  assert.equal(res.data.itineraryDays.length, 3);
  assert.match(res.data.itineraryDays[0].date, /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  assert.ok(!res.data.itineraryDays.some(function (d) { return /Invalid/.test(d.date); }));
});
test('booking validation: bad date, past date, bad route, bad cities, passengers, duplicates', async function () {
  const u = await T.signup();
  const cases = [
    [{ travelDate: 'not-a-date' }, 400], [{ travelDate: '2026-02-30' }, 400], [{ travelDate: '2020-01-01' }, 400],
    [{ travelDate: T.futureDate(900) }, 400], [{ from: 'Atlantis' }, 400], [{ to: 'Seoul' }, 400],
    [{ depart: '03:33' }, 400], [{ routeMode: 'rocket' }, 400], [{ adults: 0 }, 400], [{ adults: 10 }, 400],
    [{ adults: 5, children: 5 }, 400], [{ adults: 'abc' }, 400]
  ];
  for (const [extra, code] of cases) assert.equal((await T.book(u.token, extra)).res.status, code, JSON.stringify(extra));
  assert.equal((await T.book(u.token, { travelDate: T.futureDate(20) })).res.status, 200);
  assert.equal((await T.book(u.token, { travelDate: T.futureDate(20) })).res.status, 409);
  const me = (await T.call('GET', '/api/me', undefined, u.token)).data.state;
  assert.equal(me.trips.length, 1); assert.equal(me.points, 500);
});
test('route search validates cities', async function () {
  const u = await T.signup();
  assert.equal((await T.call('GET', '/api/routes?from=Seoul&to=Seoul', undefined, u.token)).status, 400);
  assert.equal((await T.call('GET', '/api/routes?from=Seoul&to=Mars', undefined, u.token)).status, 400);
  assert.equal((await T.call('GET', '/api/routes?from=Seoul', undefined, u.token)).status, 400);
  assert.equal((await T.call('GET', '/api/routes?from=Seoul&to=Jeju', undefined, u.token)).data.routes.every(function (r) { return r.mode === 'flight'; }), true);
});
test('cancel trip: removes itinerary, revokes points, only when upcoming', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const id = res.data.trip.id;
  const c = await T.call('PATCH', '/api/trips/' + id + '/cancel', {}, u.token);
  assert.equal(c.status, 200);
  assert.equal(c.data.state.points, 0);
  assert.equal(c.data.state.itinerary.length, 0);
  assert.equal(c.data.state.trips[0].status, 'cancelled');
  assert.equal((await T.call('PATCH', '/api/trips/' + id + '/cancel', {}, u.token)).status, 409);
  assert.equal((await T.call('PATCH', '/api/trips/' + id + '/complete', {}, u.token)).status, 409);
  assert.equal((await T.call('POST', '/api/itinerary/days', { tripId: id }, u.token)).status, 409);
});
test('complete trip works and unknown trip is 404', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const c = await T.call('PATCH', '/api/trips/' + res.data.trip.id + '/complete', {}, u.token);
  assert.equal(c.data.state.trips[0].status, 'completed');
  assert.equal((await T.call('PATCH', '/api/trips/nope/complete', {}, u.token)).status, 404);
});

/* ---------------- Itinerary ---------------- */
test('itinerary CRUD, numbering, limits and validation', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const tripId = res.data.trip.id;
  const d4 = await T.call('POST', '/api/itinerary/days', { tripId, label: 'HACKED' }, u.token);
  assert.equal(d4.data.day.day, 'Busan \u2014 Day 4');
  assert.match(d4.data.day.date, /\d{4}$/);
  const dayId = d4.data.day.id;
  assert.equal((await T.call('POST', '/api/itinerary/days', { tripId: 'nope' }, u.token)).status, 404);
  assert.equal((await T.call('POST', '/api/itinerary/' + dayId + '/activities', { title: '   ' }, u.token)).status, 400);
  const add = await T.call('POST', '/api/itinerary/' + dayId + '/activities', { title: 'Coffee', time: '9:00 AM' }, u.token);
  assert.equal(add.status, 200); assert.equal(add.data.pointsEarned, 0);
  const item = add.data.state.itinerary.find(function (d) { return d.id === dayId; }).items[0];
  assert.equal((await T.call('DELETE', '/api/itinerary/' + dayId + '/activities/nope', undefined, u.token)).status, 404);
  assert.equal((await T.call('DELETE', '/api/itinerary/' + dayId + '/activities/' + item.id, undefined, u.token)).status, 200);
  // renumbering after deleting day 1
  const first = res.data.itineraryDays[0].id;
  const del = await T.call('DELETE', '/api/itinerary/days/' + first, undefined, u.token);
  assert.deepEqual(del.data.state.itinerary.map(function (d) { return d.day; }), ['Busan \u2014 Day 1', 'Busan \u2014 Day 2', 'Busan \u2014 Day 3']);
  assert.equal((await T.call('DELETE', '/api/itinerary/days/' + first, undefined, u.token)).status, 404);
  // day cap
  let last;
  for (let i = 0; i < 12; i++) last = await T.call('POST', '/api/itinerary/days', { tripId }, u.token);
  assert.equal(last.status, 400);
});
test('points: only real catalog places, once each; spoofing and farming fail', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const day = res.data.itineraryDays[0].id;
  const add = function (b) { return T.call('POST', '/api/itinerary/' + day + '/activities', b, u.token); };
  assert.equal((await add({ title: 'Hongdae', source: 'Explore' })).data.pointsEarned, 150);
  assert.equal((await add({ title: 'Hongdae', source: 'Explore' })).data.pointsEarned, 0, 'second add of same place');
  assert.equal((await add({ title: 'Korean BBQ House', source: 'Dining' })).data.pointsEarned, 100);
  assert.equal((await add({ title: 'Totally Made Up', source: 'Explore' })).data.pointsEarned, 0, 'fake place');
  assert.equal((await add({ title: 'Hongdae', desc: 'explore dining' })).data.pointsEarned, 0, 'spoofed desc');
  assert.equal((await add({ title: 'x', source: 'Hacker' })).data.pointsEarned, 0);
  const me = (await T.call('GET', '/api/me', undefined, u.token)).data.state;
  assert.equal(me.points, 750);
  assert.equal(me.earnedPlaceKeys, undefined, 'internal bookkeeping must not leak to the client');
});
test('every Add button in the HTML/data.js is a real catalog place (drift guard)', function () {
  const { pointsFor } = require('../server/places');
  const root = path.join(__dirname, '..');
  const found = [];
  for (const f of fs.readdirSync(root).filter(function (x) { return x.endsWith('.html'); })) {
    const re = /data-add-activity="([^"]+)" data-add-source="([^"]+)"/g; let m;
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    while ((m = re.exec(s))) found.push([m[2], m[1]]);
  }
  global.window = {}; require('../js/data.js');
  Object.values(global.window.KLC_DESTINATIONS).forEach(function (d) { d.places.forEach(function (p) { found.push(['Explore', p.name]); }); });
  assert.ok(found.length > 20);
  for (const [src, name] of found) assert.ok(pointsFor(src, name) > 0, src + ' / ' + name + ' missing from server/places.js');
});

/* ---------------- Packing ---------------- */
test('packing list: add/toggle/remove, validation, ownership', async function () {
  const a = await T.signup(), b = await T.signup();
  const { res } = await T.book(a.token);
  const tid = res.data.trip.id;
  assert.equal(res.data.trip.packing.length, 9);
  const add = await T.call('POST', '/api/trips/' + tid + '/packing', { text: 'Sunglasses' }, a.token);
  const item = add.data.state.trips[0].packing.at(-1);
  assert.equal(item.group, 'My Items');
  assert.equal((await T.call('POST', '/api/trips/' + tid + '/packing', { text: '' }, a.token)).status, 400);
  assert.equal((await T.call('PATCH', '/api/trips/' + tid + '/packing/' + item.id, { checked: 'yes' }, a.token)).status, 400);
  assert.equal((await T.call('PATCH', '/api/trips/' + tid + '/packing/' + item.id, { checked: true }, a.token)).data.state.trips[0].packing.at(-1).checked, true);
  // another user cannot touch it
  assert.equal((await T.call('POST', '/api/trips/' + tid + '/packing', { text: 'x' }, b.token)).status, 404);
  assert.equal((await T.call('DELETE', '/api/trips/' + tid + '/packing/' + item.id, undefined, b.token)).status, 404);
  assert.equal((await T.call('DELETE', '/api/trips/' + tid + '/packing/' + item.id, undefined, a.token)).status, 200);
  assert.equal((await T.call('DELETE', '/api/trips/' + tid + '/packing/' + item.id, undefined, a.token)).status, 404);
});

/* ---------------- Rewards ---------------- */
test('redeem: server-owned prices; negative/zero/forged costs cannot mint points or vouchers', async function () {
  const u = await T.signup();
  for (const body of [{ cost: -100000, label: 'x' }, { cost: 0, label: 'Seat Upgrade' }, { rewardId: 'free-money' }, { rewardId: '__proto__' }, { rewardId: 'constructor' }, {}]) {
    assert.equal((await T.call('POST', '/api/rewards/redeem', body, u.token)).status, 400, JSON.stringify(body));
  }
  assert.equal((await T.call('GET', '/api/me', undefined, u.token)).data.state.points, 0);
  const broke = await T.call('POST', '/api/rewards/redeem', { rewardId: 'travel-credit' }, u.token);
  assert.equal(broke.status, 400); assert.equal(broke.data.error, 'Not enough points.');
  await T.book(u.token); // +500
  const ok = await T.call('POST', '/api/rewards/redeem', { rewardId: 'travel-credit', cost: 1 }, u.token);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.redemption.cost, 500);
  assert.equal(ok.data.state.points, 0);
  assert.match(ok.data.redemption.code, /^KLC-RWD-[0-9A-F]{8}$/);
  assert.equal((await T.call('POST', '/api/rewards/redeem', { rewardId: 'travel-credit' }, u.token)).status, 400);
});

/* ---------------- XSS payloads are stored inert-as-text and capped ---------------- */
test('text is sanitized (control chars stripped, length capped); HTML is stored as text for the client to escape', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const day = res.data.itineraryDays[0].id;
  const payload = '<img src=x onerror=alert(1)>' + 'A'.repeat(500) + '\u0000\n';
  const r = await T.call('POST', '/api/itinerary/' + day + '/activities', { title: payload }, u.token);
  const t = r.data.state.itinerary[0].items.at(-1).title;
  assert.ok(t.length <= 100); assert.ok(!/[\u0000\n]/.test(t));
});

/* ---------------- Persistence, concurrency, migration ---------------- */
test('data persists to disk atomically and survives a restart', async function () {
  const P = await startTestServer();
  const u = await P.signup('Persist Person');
  await P.book(u.token);
  const dbPath = P.dbPath;
  await P.close();
  const app2 = require('../server/server').createApp({ dbPath, quiet: true });
  await new Promise(function (r) { app2.server.listen(0, '127.0.0.1', r); });
  const base = 'http://127.0.0.1:' + app2.server.address().port;
  const login = await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: 'password123' }) })).json();
  assert.equal(login.state.trips.length, 1); assert.equal(login.state.points, 500);
  assert.ok(!fs.readdirSync(path.dirname(dbPath)).some(function (f) { return f.includes('.tmp-'); }), 'no temp files left behind');
  await new Promise(function (r) { app2.close(r); });
});
test('concurrent requests do not lose updates', async function () {
  const u = await T.signup();
  const { res } = await T.book(u.token);
  const tid = res.data.trip.id;
  await Promise.all(Array.from({ length: 25 }, function (_, i) { return T.call('POST', '/api/trips/' + tid + '/packing', { text: 'Item ' + i }, u.token); }));
  const me = (await T.call('GET', '/api/me', undefined, u.token)).data.state;
  assert.equal(me.trips[0].packing.length, 9 + 25);
});
test('legacy (v1) database: accounts survive, SHA-256 passwords still work and upgrade to scrypt, old sessions dropped', async function () {
  const salt = 'abcd1234abcd1234';
  const legacyHash = crypto.createHash('sha256').update(salt + ':' + 'demo1234').digest('hex');
  const seed = { users: { u1: { id: 'u1', email: 'old@klc.com', salt, passwordHash: legacyHash, state: {
    profile: { name: 'Old User', email: 'old@klc.com', initials: 'OU', tier: 'Bronze' }, points: 500,
    trips: [{ id: 't1', status: 'upcoming', packing: [] }], itinerary: [] } } }, sessions: { rawtoken123: 'u1' } };
  const L = await startTestServer({ seedDb: seed });
  const bad = await L.call('GET', '/api/me', undefined, 'rawtoken123');
  assert.equal(bad.status, 401, 'legacy raw-token sessions must be invalidated');
  const ok = await L.call('POST', '/api/auth/login', { email: 'old@klc.com', password: 'demo1234' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.state.points, 500); assert.equal(ok.data.state.trips.length, 1);
  assert.equal(ok.data.state.redeemedRewards.length, 0);
  const db = JSON.parse(fs.readFileSync(L.dbPath, 'utf8'));
  assert.equal(db.users.u1.hashAlgo, 'scrypt');
  assert.equal((await L.call('POST', '/api/auth/login', { email: 'old@klc.com', password: 'demo1234' })).status, 200, 'works again after upgrade');
  assert.equal((await L.call('POST', '/api/auth/login', { email: 'old@klc.com', password: 'wrong-one' })).status, 401);
  await L.close();
});
test('a corrupt db.json is never silently wiped', async function () {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'klc-corrupt-'));
  const dbPath = path.join(dir, 'db.json');
  fs.writeFileSync(dbPath, '{"users": {"u1": {broken');
  assert.throws(function () { require('../server/server').createApp({ dbPath, quiet: true }); }, /not valid JSON/);
  assert.equal(fs.readFileSync(dbPath, 'utf8'), '{"users": {"u1": {broken', 'original untouched');
  assert.ok(fs.readdirSync(dir).some(function (f) { return f.includes('corrupt'); }), 'copy kept aside');
});

/* ---------------- Weather (against a local mock of Open-Meteo) ---------------- */
test('weather endpoint normalizes provider data, caches, validates city, degrades gracefully', async function () {
  let hits = 0, mode = 'ok';
  const mock = http.createServer(function (req, res) {
    hits++;
    if (mode === 'down') { res.writeHead(500); return res.end('x'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ current: { temperature_2m: 18.6, apparent_temperature: 17.2, relative_humidity_2m: 55, weather_code: 61 },
      daily: { time: ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'], temperature_2m_max: [19, 15.4, 12, 10], precipitation_probability_max: [80, 40, 10, 0] } }));
  });
  await new Promise(function (r) { mock.listen(0, '127.0.0.1', r); });
  process.env.OPEN_METEO_URL = 'http://127.0.0.1:' + mock.address().port + '/v1/forecast';
  const W = require('../server/weather'); W._clearCache();
  try {
  const u = await T.signup();
  const r1 = await T.call('GET', '/api/weather?city=Busan', undefined, u.token);
  assert.equal(r1.status, 200);
  const w = r1.data.weather;
  assert.equal(w.current.temp, 19); assert.equal(w.current.label, 'Rain'); assert.equal(w.daily[0].label, 'Today');
  assert.equal(w.daily[1].label, 'Tomorrow'); assert.equal(w.daily[0].rainChance, 80); assert.equal(w.daily.length, 4);
  await T.call('GET', '/api/weather?city=Busan', undefined, u.token);
  assert.equal(hits, 1, 'second call served from cache');
  assert.equal((await T.call('GET', '/api/weather?city=Gotham', undefined, u.token)).status, 400);
  assert.equal((await T.call('GET', '/api/weather?city=Busan')).status, 401);
  mode = 'down'; W._clearCache();
  const down = await T.call('GET', '/api/weather?city=Jeju', undefined, u.token);
  assert.equal(down.status, 503);
  } finally { delete process.env.OPEN_METEO_URL; mock.closeAllConnections(); mock.close(); }
});


/* ---------------- Themes ---------------- */
test('theme: valid ids save to the account and persist across logins; unknown ones are rejected', async function () {
  const u = await T.signup();
  for (const id of ['busan', 'gyeongju', 'sakura', 'midnight', 'auto', 'seoul']) {
    const r = await T.call('PATCH', '/api/me', { theme: id }, u.token);
    assert.equal(r.status, 200, id); assert.equal(r.data.state.profile.theme, id);
  }
  for (const bad of ['hacker', '', null, 5, '__proto__', '<script>']) assert.equal((await T.call('PATCH', '/api/me', { theme: bad }, u.token)).status, 400, String(bad));
  await T.call('PATCH', '/api/me', { theme: 'midnight' }, u.token);
  const login = await T.call('POST', '/api/auth/login', { email: u.email, password: 'password123' });
  assert.equal(login.data.state.profile.theme, 'midnight');
  // changing the theme must not disturb name/email
  assert.equal(login.data.state.profile.email, u.email);
});
test('theme ids stay in sync across server, theme.js and style.css (drift guard)', function () {
  const V = require('../server/validate');
  const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'theme.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  const ids = [...js.matchAll(/id: '([a-z]+)'/g)].map(function (m) { return m[1]; });
  assert.deepEqual(ids.slice().sort(), V.THEMES.slice().sort());
  for (const id of ids.filter(function (i) { return i !== 'seoul' && i !== 'auto'; })) assert.ok(css.includes('html[data-theme="' + id + '"]'), id + ' has no CSS block');
});

/* ---------------- Profile picture ---------------- */
test('avatar: upload, serve safely, replace (old file deleted), remove', async function () {
  const u = await T.signup();
  const up = await T.call('PUT', '/api/me/avatar', { image: dataUrl(makePng(64, 64)) }, u.token);
  assert.equal(up.status, 200);
  const url1 = up.data.state.profile.avatar;
  assert.match(url1, /^\/uploads\/avatars\/[a-f0-9]{32}\.png$/);
  const f = await fetch(T.base + url1);
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'image/png');
  assert.equal(f.headers.get('x-content-type-options'), 'nosniff');
  assert.match(f.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await f.arrayBuffer()).byteLength > 100, true);
  // appears on later reads
  assert.equal((await T.call('GET', '/api/me', undefined, u.token)).data.state.profile.avatar, url1);
  // replace -> new file, old one gone
  const up2 = await T.call('PUT', '/api/me/avatar', { image: dataUrl(makePng(40, 40)) }, u.token);
  const url2 = up2.data.state.profile.avatar;
  assert.notEqual(url1, url2);
  assert.equal((await fetch(T.base + url1)).status, 404, 'old picture must be deleted');
  assert.equal((await fetch(T.base + url2)).status, 200);
  assert.equal(fs.readdirSync(path.join(T.uploadsDir, 'avatars')).filter(function (n) { return n.endsWith('.tmp'); }).length, 0);
  // remove
  const del = await T.call('DELETE', '/api/me/avatar', undefined, u.token);
  assert.equal(del.status, 200); assert.equal(del.data.state.profile.avatar, undefined);
  assert.equal((await fetch(T.base + url2)).status, 404);
  assert.equal((await T.call('DELETE', '/api/me/avatar', undefined, u.token)).status, 200, 'removing twice is harmless');
});
test('avatar: bad uploads are rejected (wrong type, fake image, SVG, oversized, junk, no auth)', async function () {
  const u = await T.signup();
  const put = function (image, tok) { return T.call('PUT', '/api/me/avatar', { image }, tok === undefined ? u.token : tok); };
  const png = makePng(32, 32);
  const cases = {
    'svg data url': 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>').toString('base64'),
    'html claiming to be png': dataUrl(Buffer.from('<html><script>alert(1)</script></html>'.repeat(10)), 'image/png'),
    'gif': 'data:image/gif;base64,' + Buffer.from('GIF89a' + 'x'.repeat(200)).toString('base64'),
    'jpeg label, png bytes': dataUrl(png, 'image/jpeg'),
    'tiny': dataUrl(Buffer.from([0x89, 0x50]), 'image/png'),
    'not a data url': 'http://evil.example/x.png',
    'bad base64': 'data:image/png;base64,@@@@',
    'not a string': 12345,
    'missing': undefined
  };
  // "jpeg label, png bytes" is accepted ONLY because real PNG bytes are valid; the type comes from the bytes
  for (const [name, val] of Object.entries(cases)) {
    const r = await put(val);
    if (name === 'jpeg label, png bytes') { assert.equal(r.status, 200, name); assert.match(r.data.state.profile.avatar, /\.png$/, 'extension decided by real bytes'); }
    else assert.equal(r.status, 400, name);
  }
  const big = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(70 * 1024, 1)]);
  const r = await put(dataUrl(big, 'image/jpeg'));
  assert.ok([400, 413].includes(r.status), 'oversized got ' + r.status);
  assert.equal((await put(dataUrl(png), null)).status, 401);
  assert.equal((await put(dataUrl(png), 'bogus')).status, 401);
});
test('avatar: users cannot touch each other, and /uploads cannot be used to read other files', async function () {
  const a = await T.signup(), b = await T.signup();
  const ua = (await T.call('PUT', '/api/me/avatar', { image: dataUrl(makePng(30, 30)) }, a.token)).data.state.profile.avatar;
  await T.call('DELETE', '/api/me/avatar', undefined, b.token);          // b removes THEIR (nonexistent) avatar
  assert.equal((await fetch(T.base + ua)).status, 200, 'a\'s picture is unaffected');
  for (const p of ['/uploads/', '/uploads/avatars/', '/uploads/db.json', '/uploads/avatars/../../server/db.json', '/uploads/avatars/%2e%2e/%2e%2e/server/db.json',
    '/uploads/avatars/notahexname.png', '/uploads/avatars/' + 'a'.repeat(32) + '.html', '/uploads/avatars/' + 'a'.repeat(32) + '.svg', '/uploads/avatars/' + 'a'.repeat(32) + '.png']) {
    const r = await fetch(T.base + p);
    assert.ok([400, 404].includes(r.status), p + ' got ' + r.status);
  }
});
test('avatar: a tampered db.json path can never delete files outside uploads', async function () {
  const u = await T.signup();
  const victim = path.join(T.uploadsDir, 'victim.txt'); fs.writeFileSync(victim, 'keep me');
  const rec = Object.values(T.app.store.db.users).find(function (x) { return x.email === u.email; });
  rec.state.profile.avatar = '/uploads/avatars/../victim.txt';
  await T.call('DELETE', '/api/me/avatar', undefined, u.token);
  assert.ok(fs.existsSync(victim), 'file outside avatars/ must survive');
  rec.state.profile.avatar = '/etc/passwd';
  await T.call('PUT', '/api/me/avatar', { image: dataUrl(makePng(30, 30)) }, u.token);
  assert.ok(fs.existsSync('/etc/passwd'));
});


/* ---------------- Images ---------------- */
test('every picture the pages reference exists, is served, and none are hot-linked from other sites', async function () {
  const root = path.join(__dirname, '..');
  const sources = fs.readdirSync(root).filter(function (x) { return x.endsWith('.html'); }).map(function (x) { return path.join(root, x); }).concat([path.join(root, 'js', 'data.js'), path.join(root, 'css', 'style.css')]);
  const refs = new Set();
  for (const f of sources) {
    const s = fs.readFileSync(f, 'utf8');
    assert.ok(!/loremflickr|unsplash|pexels|https?:\/\/[^"' )]+\.(jpe?g|png|webp|gif|svg)/i.test(s), path.basename(f) + ' hot-links an external image');
    for (const m of s.matchAll(/images\/[A-Za-z0-9_\/.-]+\.(?:svg|png|jpe?g|webp)/g)) refs.add(m[0]);
  }
  assert.ok(refs.size >= 40, 'expected the place illustrations to be referenced, found ' + refs.size);
  for (const r of refs) {
    assert.ok(fs.existsSync(path.join(root, r)), r + ' is referenced but missing on disk');
    const res = await fetch(T.base + '/' + r);
    assert.equal(res.status, 200, r);
    assert.match(res.headers.get('content-type'), /^image\//, r);
  }
});

test('photos: a file in images/photos replaces the matching illustration; removing it restores it; no path tricks', async function () {
  const slot = '/images/places/biff-square-busan.svg';
  const first = await fetch(T.base + slot);
  assert.equal(first.status, 200); assert.match(first.headers.get('content-type'), /svg/);
  const photo = path.join(T.photosDir, 'biff-square-busan.png');
  fs.writeFileSync(photo, makePng(40, 30));
  const swapped = await fetch(T.base + slot);
  assert.equal(swapped.status, 200); assert.equal(swapped.headers.get('content-type'), 'image/png');
  assert.equal(swapped.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(swapped.headers.get('cache-control'), 'no-cache', 'new photos must show on refresh');
  fs.unlinkSync(photo);
  fs.writeFileSync(path.join(T.photosDir, 'Biff-Square-Busan.JPG'), makePng(20, 20));   // Windows-style capitals still match
  const caps = await fetch(T.base + slot); assert.equal(caps.headers.get('content-type'), 'image/jpeg');
  fs.unlinkSync(path.join(T.photosDir, 'Biff-Square-Busan.JPG'));
  assert.match((await fetch(T.base + slot)).headers.get('content-type'), /svg/);
  // other file types / odd names in the photos folder are never reachable
  fs.writeFileSync(path.join(T.photosDir, 'secret.txt'), 'nope');
  for (const p of ['/images/photos/secret.txt', '/images/photos/biff-square-busan.png', '/images/places/..%2fphotos%2fsecret.txt', '/images/places/secret.svg']) {
    assert.ok([400, 404].includes((await fetch(T.base + p)).status), p);
  }
});
