/* ==========================================================================
   KLC — server.js
   Backend for the KLC (Korean Lines Corp.) travel platform.

   Zero dependencies — pure Node.js (http, fs, crypto, zlib, path, url).
   Serves the static frontend AND a JSON REST API under /api/*.

   Run with:  node server.js          (from the server/ folder)
              npm start               (from the project folder)
   Then open  http://localhost:3000

   Environment variables (all optional):
     PORT                  default 3000
     HOST                  default 0.0.0.0 (all interfaces)
     KLC_DB_PATH           default server/db.json
     TRUST_PROXY=1         read the client IP from X-Forwarded-For (only set
                           this when running behind a trusted reverse proxy,
                           otherwise clients can spoof it to dodge rate limits)
     OPEN_METEO_URL        override the weather provider (used by the tests)

   See README.md for the security notes and the full API reference.
   ========================================================================== */

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { URL } = require('url');

const { Store } = require('./db');
const auth = require('./auth');
const V = require('./validate');
const { generateItineraryDays } = require('./itinerary-templates');
const { getRoutes } = require('./route-generator');
const { REWARDS, tierFor } = require('./rewards');
const { pointsFor, placeKey } = require('./places');
const { getWeather, CITIES } = require('./weather');

const FRONTEND_DIR = path.resolve(__dirname, '..');
const DEFAULT_UPLOADS_DIR = path.join(FRONTEND_DIR, 'uploads');
const DEFAULT_PHOTOS_DIR = path.join(FRONTEND_DIR, 'images', 'photos');
const PHOTO_EXTS = ['.jpg', '.jpeg', '.webp', '.png'];
const AVATAR_URL_PREFIX = '/uploads/avatars/';
const BOOKING_POINTS = 500;
const SERVICE_FEE = 2000;
const MAX_BODY_BYTES = 100 * 1024;
const MAX_DAYS_PER_TRIP = 14;
const MAX_ITEMS_PER_DAY = 40;
const MAX_PACKING_PER_TRIP = 60;
const MAX_TRIPS_PER_USER = 50;

/* ============================================================
   Small helpers
   ============================================================ */
class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}
const fail = function (status, message, extra) { throw new HttpError(status, message, extra); };

function newId(prefix) {
  return prefix + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
}

function initials(name) {
  var parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'KL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function defaultPacking() {
  var groups = [
    ['Essentials', ['Passport', 'Wallet', 'Phone & Charger', 'Power Bank']],
    ['Weather', ['Umbrella', 'Sunscreen']],
    ['Travel Documents', ['Transportation Tickets', 'Hotel Reservation', 'Travel Insurance']]
  ];
  var items = [];
  groups.forEach(function (g) {
    g[1].forEach(function (text) {
      items.push({ id: newId('p'), text: text, group: g[0], checked: false });
    });
  });
  return items;
}

function newUserState(name, email) {
  return {
    profile: { name: name, email: email, initials: initials(name), tier: 'Bronze' },
    points: 0,
    trips: [],
    itinerary: [],
    redeemedRewards: [],
    earnedPlaceKeys: []
  };
}

/** Change a user's points (never below 0) and keep the stored tier in step. */
function addPoints(state, delta) {
  state.points = Math.max(0, state.points + delta);
  state.profile.tier = tierFor(state.points);
}

/** The state object sent to the browser (internal bookkeeping stripped). */
function publicState(state) {
  var copy = Object.assign({}, state);
  delete copy.earnedPlaceKeys;
  return copy;
}

/* ============================================================
   Responses
   ============================================================ */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",   // all pictures are served from this site
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ');

function baseHeaders(extra) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  }, extra || {});
}

function sendJSON(res, statusCode, obj, extraHeaders) {
  var body = JSON.stringify(obj);
  res.writeHead(statusCode, baseHeaders(Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  }, extraHeaders)));
  res.end(body);
}

function readJSONBody(req) {
  return new Promise(function (resolve, reject) {
    var len = parseInt(req.headers['content-length'] || '0', 10);
    if (len > MAX_BODY_BYTES) { req.resume(); return reject(new HttpError(413, 'Request body too large.')); }
    var chunks = [];
    var size = 0;
    var tooBig = false;
    req.on('data', function (c) {
      size += c.length;
      if (size > MAX_BODY_BYTES) { tooBig = true; return; } // keep draining, don't buffer
      chunks.push(c);
    });
    req.on('end', function () {
      if (tooBig) return reject(new HttpError(413, 'Request body too large.'));
      if (!chunks.length) return resolve({});
      try {
        var parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'Request body must be a JSON object.'));
        }
        resolve(parsed);
      } catch (e) {
        reject(new HttpError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', function () { reject(new HttpError(400, 'Could not read the request.')); });
  });
}

/* ============================================================
   Static files (allow-list — NOT "everything under the project folder")
   The original served the whole project directory, which made
   /server/db.json (every password hash and live session token) and
   /server/server.js downloadable by anyone.
   ============================================================ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8'
};
const COMPRESSIBLE = { '.html': 1, '.css': 1, '.js': 1, '.svg': 1, '.json': 1, '.txt': 1 };
const PUBLIC_DIRS = ['css', 'js', 'images', 'vendor'];
const fileCache = new Map();

function resolveStaticPath(pathname, uploadsDir) {
  if (pathname.indexOf('\0') !== -1 || pathname.indexOf('\\') !== -1) return null;
  var segments = pathname.split('/').filter(Boolean);
  if (segments.some(function (s) { return s === '..' || s === '.' || s.charAt(0) === '.'; })) return null;
  if (segments.length === 0) segments = ['index.html'];

  // Profile pictures: only /uploads/avatars/<file>, served from the uploads folder.
  if (segments[0] === 'uploads') {
    if (segments.length !== 3 || segments[1] !== 'avatars' || !/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(segments[2])) return null;
    var up = path.resolve(uploadsDir, 'avatars', segments[2]);
    return up.indexOf(path.resolve(uploadsDir) + path.sep) === 0 ? up : null;
  }

  var ok;
  if (segments.length === 1) ok = /\.html$/i.test(segments[0]);       // top-level pages only
  else ok = PUBLIC_DIRS.indexOf(segments[0]) !== -1;                    // css/ js/ images/ vendor/
  if (!ok) return null;

  var full = path.resolve(FRONTEND_DIR, segments.join(path.sep));
  if (full.indexOf(FRONTEND_DIR + path.sep) !== 0) return null;
  return full;
}

/**
 * Real photos override the built-in illustrations. Pages reference
 * /images/places/<slug>.svg; if images/photos/<slug>.jpg (or .jpeg/.webp/.png)
 * exists, that file is served instead, so adding a photo needs no code changes.
 */
function findPhotoOverride(pathname, photosDir) {
  var m = /^\/images\/places\/([a-z0-9-]+)\.svg$/.exec(pathname);
  if (!m) return null;
  var names;
  try { names = fs.readdirSync(photosDir); } catch (e) { return null; }
  // Case-insensitive on every OS, so "Beach.JPG" works the same on Windows and Linux.
  for (var i = 0; i < PHOTO_EXTS.length; i++) {
    var want = m[1] + PHOTO_EXTS[i];
    var hit = names.find(function (n) { return n.toLowerCase() === want; });
    if (hit) return path.join(photosDir, hit);
  }
  return null;
}

function serveStatic(req, res, pathname, uploadsDir, photosDir) {
  var filePath = resolveStaticPath(pathname, uploadsDir);
  var photo = filePath ? findPhotoOverride(pathname, photosDir) : null;
  if (photo) filePath = photo;
  var stat = null;
  if (filePath) { try { stat = fs.statSync(filePath); } catch (e) { stat = null; } }
  if (!stat || !stat.isFile()) {
    res.writeHead(404, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
    return res.end(req.method === 'HEAD' ? undefined : 'Not found');
  }

  var ext = path.extname(filePath).toLowerCase();
  var type = MIME[ext] || 'application/octet-stream';
  var etag = 'W/"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
  var isUpload = pathname.indexOf('/uploads/') === 0;
  // Pictures revalidate (cheap 304) so a newly dropped-in photo shows up on the next refresh.
  var longCache = isUpload || pathname.indexOf('/vendor/') === 0;
  var headers = baseHeaders({
    'Content-Type': type,
    'ETag': etag,
    'Cache-Control': longCache ? 'public, max-age=86400' : 'no-cache',
    'Vary': 'Accept-Encoding'
  });
  if (ext === '.html') headers['Content-Security-Policy'] = CSP;
  if (isUpload) headers['Content-Security-Policy'] = "default-src 'none'; sandbox"; // user-supplied files can never run anything

  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }

  var wantsGzip = COMPRESSIBLE[ext] && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  var cached = fileCache.get(filePath);
  if (!cached || cached.etag !== etag) {
    var raw = fs.readFileSync(filePath);
    cached = { etag: etag, raw: raw, gz: COMPRESSIBLE[ext] && raw.length > 512 ? zlib.gzipSync(raw) : null };
    fileCache.set(filePath, cached);
  }
  var body = wantsGzip && cached.gz ? cached.gz : cached.raw;
  if (wantsGzip && cached.gz) headers['Content-Encoding'] = 'gzip';
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/* ============================================================
   The app
   ============================================================ */
function createApp(options) {
  options = options || {};
  const dbPath = options.dbPath || process.env.KLC_DB_PATH || path.join(__dirname, 'db.json');
  const uploadsDir = path.resolve(options.uploadsDir || process.env.KLC_UPLOADS_DIR || DEFAULT_UPLOADS_DIR);
  fs.mkdirSync(path.join(uploadsDir, 'avatars'), { recursive: true });
  const photosDir = path.resolve(options.photosDir || process.env.KLC_PHOTOS_DIR || DEFAULT_PHOTOS_DIR);
  const store = new Store(dbPath, { quiet: options.quiet });
  store.load();
  const db = store.db;
  const limiter = auth.createLimiter();
  const trustProxy = options.trustProxy !== undefined ? options.trustProxy : process.env.TRUST_PROXY === '1';
  const LIMITS = Object.assign({
    loginFailures: 8,           // wrong passwords per IP+email per window
    loginPerIp: 60,             // login attempts per IP per window
    signupPerIp: 20,            // sign-ups per IP per hour
    apiPerIp: 600,              // all API calls per IP per minute
    windowMs: 15 * 60 * 1000
  }, options.limits || {});

  function clientIp(req) {
    if (trustProxy) {
      var xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (xff) return xff;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  /* ---------- routing ---------- */
  const routes = [];
  function route(method, pattern, handler, opts) {
    var paramNames = [];
    var regexStr = '^' + pattern.replace(/:[^/]+/g, function (m) {
      paramNames.push(m.slice(1));
      return '([^/]+)';
    }) + '$';
    routes.push({ method: method, regex: new RegExp(regexStr), paramNames: paramNames, handler: handler });
  }

  function requireAuth(req) {
    var header = req.headers['authorization'] || '';
    var token = header.indexOf('Bearer ') === 0 ? header.slice(7).trim() : null;
    var session = auth.findSession(db, token);
    if (!session) fail(401, 'Your session has expired. Please sign in again.');
    return { token: token, key: session.key, userId: session.userId, user: session.user, state: session.user.state };
  }

  function findTrip(state, tripId) {
    var trip = state.trips.find(function (t) { return t.id === tripId; });
    if (!trip) fail(404, 'Trip not found.');
    return trip;
  }
  function findDay(state, dayId) {
    var day = state.itinerary.find(function (d) { return d.id === dayId; });
    if (!day) fail(404, 'Day not found.');
    return day;
  }
  function emailTaken(email, exceptUserId) {
    return Object.keys(db.users).some(function (id) { return id !== exceptUserId && db.users[id].email === email; });
  }

  /* ---------- health ---------- */
  route('GET', '/api/health', async function () { return { status: 200, body: { ok: true } }; });

  /* ---------- auth ---------- */
  route('POST', '/api/auth/signup', async function (ctx) {
    var ip = ctx.ip;
    if (limiter.isBlocked('signup:' + ip, LIMITS.signupPerIp)) {
      fail(429, 'Too many sign-ups from this network. Please try again later.');
    }
    var name = V.cleanText(ctx.body.name, 80);
    var email = V.cleanText(ctx.body.email, 254).toLowerCase();
    var password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
    if (!name) fail(400, 'Please enter your name.');
    if (!V.isValidEmail(email)) fail(400, 'Please enter a valid email address.');
    if (password.length < 8) fail(400, 'Password must be at least 8 characters.');
    if (password.length > 128) fail(400, 'Password must be 128 characters or fewer.');
    if (emailTaken(email)) fail(409, 'An account with that email already exists. Try signing in instead.');

    var creds = await auth.hashPassword(password);
    // Re-check after the await: two simultaneous sign-ups with the same email
    // must not both succeed.
    if (emailTaken(email)) fail(409, 'An account with that email already exists. Try signing in instead.');
    limiter.hit('signup:' + ip, LIMITS.signupPerIp, 60 * 60 * 1000);

    var userId = newId('u');
    db.users[userId] = {
      id: userId, email: email,
      salt: creds.salt, passwordHash: creds.passwordHash, hashAlgo: creds.hashAlgo,
      state: newUserState(name, email)
    };
    var token = auth.createSession(db, userId);
    store.save();
    return { status: 200, body: { token: token, state: publicState(db.users[userId].state) } };
  });

  route('POST', '/api/auth/login', async function (ctx) {
    var ip = ctx.ip;
    var email = V.cleanText(ctx.body.email, 254).toLowerCase();
    var password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
    if (!email || !password || password.length > 128) fail(400, 'Please enter your email and password.');

    var ipKey = 'login-ip:' + ip;
    var failKey = 'login-fail:' + ip + ':' + email;
    if (limiter.isBlocked(ipKey, LIMITS.loginPerIp) || limiter.isBlocked(failKey, LIMITS.loginFailures)) {
      var wait = Math.max(limiter.retryAfter(ipKey), limiter.retryAfter(failKey));
      fail(429, 'Too many sign-in attempts. Please wait a few minutes and try again.', { retryAfter: wait });
    }
    limiter.hit(ipKey, LIMITS.loginPerIp, LIMITS.windowMs);

    var userId = Object.keys(db.users).find(function (id) { return db.users[id].email === email; });
    var user = userId && db.users[userId];
    var ok = false;
    if (user) ok = await auth.verifyPassword(user, password);
    else await auth.burnTime(password); // same cost whether or not the email exists

    if (!ok) {
      limiter.hit(failKey, LIMITS.loginFailures, LIMITS.windowMs);
      // One message for both cases so the form can't be used to discover which emails have accounts.
      fail(401, 'Incorrect email or password.');
    }
    limiter.reset(failKey);

    // Upgrade accounts created with the old salted-SHA-256 hash to scrypt, now
    // that we have the plaintext password in hand. Invisible to the user.
    if (user.hashAlgo !== 'scrypt') {
      var upgraded = await auth.hashPassword(password);
      user.salt = upgraded.salt; user.passwordHash = upgraded.passwordHash; user.hashAlgo = upgraded.hashAlgo;
    }
    if (!db.users[userId]) fail(401, 'Incorrect email or password.');
    var token = auth.createSession(db, userId);
    store.pruneSessions();
    store.save();
    return { status: 200, body: { token: token, state: publicState(user.state) } };
  });

  route('POST', '/api/auth/logout', async function (ctx) {
    var a = requireAuth(ctx.req);
    delete db.sessions[a.key];
    store.save();
    return { status: 200, body: { ok: true } };
  });

  /* ---------- profile ---------- */
  route('GET', '/api/me', async function (ctx) {
    var a = requireAuth(ctx.req);
    return { status: 200, body: { state: publicState(a.state) } };
  });

  route('PATCH', '/api/me', async function (ctx) {
    var a = requireAuth(ctx.req);
    var hasName = ctx.body.name !== undefined;
    var hasEmail = ctx.body.email !== undefined;
    var hasTheme = ctx.body.theme !== undefined;
    if (!hasName && !hasEmail && !hasTheme) fail(400, 'Nothing to update.');
    if (hasTheme && V.THEMES.indexOf(ctx.body.theme) === -1) fail(400, 'Unknown theme.');

    var name = hasName ? V.cleanText(ctx.body.name, 80) : null;
    var email = hasEmail ? V.cleanText(ctx.body.email, 254).toLowerCase() : null;
    if (hasName && !name) fail(400, 'Name cannot be empty.');
    if (hasEmail) {
      if (!V.isValidEmail(email)) fail(400, 'Please enter a valid email address.');
      if (emailTaken(email, a.userId)) fail(409, 'That email is already used by another account.');
    }
    if (hasName) { a.state.profile.name = name; a.state.profile.initials = initials(name); }
    if (hasEmail) { a.state.profile.email = email; a.user.email = email; } // login email follows the profile email
    if (hasTheme) a.state.profile.theme = ctx.body.theme;
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  /* ---------- profile picture ---------- */
  function removeAvatarFile(url) {
    // Only ever delete files we created: /uploads/avatars/<32 hex>.<ext>
    if (typeof url !== 'string' || url.indexOf(AVATAR_URL_PREFIX) !== 0) return;
    var name = path.basename(url.split('?')[0]);
    if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(name)) return;
    try { fs.unlinkSync(path.join(uploadsDir, 'avatars', name)); } catch (e) { /* already gone */ }
  }

  route('PUT', '/api/me/avatar', async function (ctx) {
    var a = requireAuth(ctx.req);
    var parsed = V.parseAvatarDataUrl(ctx.body.image);
    if (parsed.error) fail(400, parsed.error);
    var name = crypto.randomBytes(16).toString('hex') + '.' + parsed.ext; // unguessable file name
    var target = path.join(uploadsDir, 'avatars', name);
    fs.writeFileSync(target + '.tmp', parsed.buffer, { mode: 0o644 });
    fs.renameSync(target + '.tmp', target);
    var old = a.state.profile.avatar;
    a.state.profile.avatar = AVATAR_URL_PREFIX + name;
    store.save();
    removeAvatarFile(old); // replace, don't pile up old pictures
    return { status: 200, body: { state: publicState(a.state) } };
  });

  route('DELETE', '/api/me/avatar', async function (ctx) {
    var a = requireAuth(ctx.req);
    var old = a.state.profile.avatar;
    delete a.state.profile.avatar;
    store.save();
    removeAvatarFile(old);
    return { status: 200, body: { state: publicState(a.state) } };
  });

  /* ---------- packing (one list per trip) ---------- */
  route('POST', '/api/trips/:tripId/packing', async function (ctx) {
    var a = requireAuth(ctx.req);
    var trip = findTrip(a.state, ctx.params.tripId);
    var text = V.cleanText(ctx.body.text, 40);
    if (!text) fail(400, 'Please enter an item name.');
    if (trip.packing.length >= MAX_PACKING_PER_TRIP) fail(400, 'That packing list is full (' + MAX_PACKING_PER_TRIP + ' items).');
    var group = V.cleanText(ctx.body.group, 30) || 'My Items';
    trip.packing.push({ id: newId('p'), text: text, group: group, checked: false });
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  route('PATCH', '/api/trips/:tripId/packing/:itemId', async function (ctx) {
    var a = requireAuth(ctx.req);
    var trip = findTrip(a.state, ctx.params.tripId);
    var item = trip.packing.find(function (p) { return p.id === ctx.params.itemId; });
    if (!item) fail(404, 'Item not found.');
    if (typeof ctx.body.checked !== 'boolean') fail(400, '"checked" must be true or false.');
    item.checked = ctx.body.checked;
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  route('DELETE', '/api/trips/:tripId/packing/:itemId', async function (ctx) {
    var a = requireAuth(ctx.req);
    var trip = findTrip(a.state, ctx.params.tripId);
    var before = trip.packing.length;
    trip.packing = trip.packing.filter(function (p) { return p.id !== ctx.params.itemId; });
    if (trip.packing.length === before) fail(404, 'Item not found.');
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  /* ---------- routes search + weather ---------- */
  route('GET', '/api/routes', async function (ctx) {
    requireAuth(ctx.req);
    var from = ctx.query.get('from');
    var to = ctx.query.get('to');
    if (!from || !to) fail(400, 'Both "from" and "to" are required.');
    if (!CITIES[from] || !CITIES[to]) fail(400, 'Unknown city.');
    if (from === to) fail(400, 'Please choose two different cities.');
    var results = getRoutes(from, to);
    if (!results.length) fail(404, 'No direct routes between ' + from + ' and ' + to + ' yet.');
    return { status: 200, body: { routes: results } };
  });

  route('GET', '/api/weather', async function (ctx) {
    requireAuth(ctx.req);
    var city = ctx.query.get('city') || 'Seoul';
    if (!CITIES[city]) fail(400, 'Unknown city.');
    var data = await getWeather(city);
    return { status: 200, body: { weather: data } };
  });

  /* ---------- trips ---------- */
  route('POST', '/api/trips', async function (ctx) {
    var a = requireAuth(ctx.req);
    var b = ctx.body;
    var from = b.from, to = b.to;
    if (!CITIES[from] || !CITIES[to]) fail(400, 'Please choose a valid departure and destination.');
    if (from === to) fail(400, 'Please choose two different cities.');
    var dateErr = V.checkTravelDate(b.travelDate);
    if (dateErr) fail(400, dateErr);

    var adults = V.toInt(b.adults, 1, 9, null);
    var children = V.toInt(b.children === undefined ? 0 : b.children, 0, 9, null);
    if (adults === null || children === null || adults + children > 9) fail(400, 'Please choose between 1 and 9 passengers.');
    var passengers = adults + children;
    var passengersLabel = adults + (adults === 1 ? ' Adult' : ' Adults') +
      (children ? ', ' + children + (children === 1 ? ' Child' : ' Children') : '');

    // Price, times and stations come from the SERVER's route table. The old
    // version took them from the browser, so anyone could book any trip for
    // 1 won by editing the request.
    var match = getRoutes(from, to).find(function (r) { return r.mode === b.routeMode && r.depart === b.depart; });
    if (!match) fail(400, 'That route is no longer available. Please search again.');

    if (a.state.trips.length >= MAX_TRIPS_PER_USER) fail(400, 'You have reached the maximum number of trips.');
    var duplicate = a.state.trips.some(function (t) {
      return t.status === 'upcoming' && t.from === from && t.to === to && t.travelDate === b.travelDate &&
        t.routeMode === match.mode && t.depart === match.depart;
    });
    if (duplicate) fail(409, 'You have already booked this exact trip.');

    var dateLabel = V.formatISODate(b.travelDate);
    var transportation = match.price * passengers;
    var trip = {
      id: newId('t'),
      bookingId: 'KLC-' + crypto.randomInt(100000, 1000000),
      mode: match.modeLabel.split('\u00B7')[0].trim(), routeMode: match.mode, modeIcon: match.modeIcon,
      from: from, to: to,
      fromCode: match.fromStation, toCode: match.toStation,
      depart: match.depart, arrive: match.arrive,
      duration: match.duration, seat: '\u2014',
      passengers: passengers, passengersLabel: passengersLabel,
      transportation: transportation, serviceFee: SERVICE_FEE,
      total: transportation + SERVICE_FEE,
      travelDate: b.travelDate,
      dateLabel: dateLabel, tripSpan: dateLabel,
      status: 'upcoming',
      pointsAwarded: BOOKING_POINTS,
      packing: defaultPacking()
    };
    a.state.trips.unshift(trip);
    var newDays = generateItineraryDays(trip.to, trip.id, newId, trip.travelDate);
    a.state.itinerary = a.state.itinerary.concat(newDays);
    addPoints(a.state, BOOKING_POINTS);
    store.save();
    return { status: 200, body: { state: publicState(a.state), trip: trip, itineraryDays: newDays, pointsEarned: BOOKING_POINTS } };
  });

  route('PATCH', '/api/trips/:id/complete', async function (ctx) {
    var a = requireAuth(ctx.req);
    var trip = findTrip(a.state, ctx.params.id);
    if (trip.status === 'cancelled') fail(409, 'A cancelled trip cannot be marked as completed.');
    trip.status = 'completed';
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  // Replaces the "Cancel a Trip — coming soon" placeholder.
  route('PATCH', '/api/trips/:id/cancel', async function (ctx) {
    var a = requireAuth(ctx.req);
    var trip = findTrip(a.state, ctx.params.id);
    if (trip.status !== 'upcoming') fail(409, 'Only upcoming trips can be cancelled.');
    trip.status = 'cancelled';
    trip.cancelledAt = new Date().toISOString();
    // The suggested itinerary for a cancelled trip goes with it.
    a.state.itinerary = a.state.itinerary.filter(function (d) { return d.tripId !== trip.id; });
    // Points earned by the booking are taken back (never below zero).
    var award = typeof trip.pointsAwarded === 'number' ? trip.pointsAwarded : BOOKING_POINTS;
    addPoints(a.state, -award);
    store.save();
    return { status: 200, body: { state: publicState(a.state), pointsRevoked: award } };
  });

  /* ---------- itinerary ---------- */
  route('POST', '/api/itinerary/days', async function (ctx) {
    var a = requireAuth(ctx.req);
    var tripId = ctx.body.tripId || null;
    var trip = null;
    if (tripId) {
      if (typeof tripId !== 'string') fail(400, 'Invalid trip.');
      trip = findTrip(a.state, tripId);
      if (trip.status === 'cancelled') fail(409, 'That trip was cancelled.');
    }
    var siblings = a.state.itinerary.filter(function (d) { return (d.tripId || null) === tripId; });
    if (siblings.length >= MAX_DAYS_PER_TRIP) fail(400, 'An itinerary can have at most ' + MAX_DAYS_PER_TRIP + ' days.');

    var dayNumber = siblings.length + 1;
    var city = trip ? trip.to : null;
    var dateLabel = null;
    if (trip && trip.travelDate && V.isISODate(trip.travelDate)) dateLabel = V.formatISODate(trip.travelDate, siblings.length);
    // The label is always built here (city + day number), never trusted from
    // the browser, so manually-added days match the auto-generated ones.
    var label = city ? (city + ' \u2014 Day ' + dayNumber) : ('Day ' + dayNumber);
    var day = { id: newId('d'), tripId: tripId, city: city, day: label, date: dateLabel, items: [] };
    a.state.itinerary.push(day);
    store.save();
    return { status: 200, body: { state: publicState(a.state), day: day } };
  });

  route('POST', '/api/itinerary/:dayId/activities', async function (ctx) {
    var a = requireAuth(ctx.req);
    var day = findDay(a.state, ctx.params.dayId);
    var title = V.cleanText(ctx.body.title, 100);
    if (!title) fail(400, 'Please enter an activity name.');
    if (day.items.length >= MAX_ITEMS_PER_DAY) fail(400, 'That day is full (' + MAX_ITEMS_PER_DAY + ' activities).');
    var time = V.cleanText(ctx.body.time, 20) || 'Flexible';
    var source = ctx.body.source === 'Explore' || ctx.body.source === 'Dining' ? ctx.body.source : null;
    var desc = source ? 'Added from ' + source : V.cleanText(ctx.body.desc, 200);

    day.items.push({ id: newId('i'), time: time, title: title, desc: desc });

    // Points: only for real catalog places, and only the first time each one is
    // added — otherwise add/remove/add could mint unlimited points.
    var earned = 0;
    if (source) {
      var key = placeKey(source, title);
      if (a.state.earnedPlaceKeys.indexOf(key) === -1) {
        earned = pointsFor(source, title);
        if (earned) { a.state.earnedPlaceKeys.push(key); addPoints(a.state, earned); }
      }
    }
    store.save();
    return { status: 200, body: { state: publicState(a.state), pointsEarned: earned } };
  });

  route('DELETE', '/api/itinerary/:dayId/activities/:activityId', async function (ctx) {
    var a = requireAuth(ctx.req);
    var day = findDay(a.state, ctx.params.dayId);
    var before = day.items.length;
    day.items = day.items.filter(function (i) { return i.id !== ctx.params.activityId; });
    if (day.items.length === before) fail(404, 'Activity not found.');
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  route('DELETE', '/api/itinerary/days/:dayId', async function (ctx) {
    var a = requireAuth(ctx.req);
    var day = findDay(a.state, ctx.params.dayId);
    var removedTripId = day.tripId;
    var fallbackCity = day.city;
    a.state.itinerary = a.state.itinerary.filter(function (d) { return d.id !== ctx.params.dayId; });

    // Renumber the remaining days of the same trip so labels stay 1, 2, 3...
    // (dates are left alone — they still reflect the real calendar day).
    if (removedTripId) {
      a.state.itinerary.filter(function (d) { return d.tripId === removedTripId; }).forEach(function (d, idx) {
        var prefix = d.city || fallbackCity;
        d.day = (prefix ? prefix + ' \u2014 Day ' : 'Day ') + (idx + 1);
      });
    }
    store.save();
    return { status: 200, body: { state: publicState(a.state) } };
  });

  /* ---------- rewards ---------- */
  route('POST', '/api/rewards/redeem', async function (ctx) {
    var a = requireAuth(ctx.req);
    var reward = Object.prototype.hasOwnProperty.call(REWARDS, ctx.body.rewardId) ? REWARDS[ctx.body.rewardId] : null;
    if (!reward) fail(400, 'Unknown reward.');
    if (a.state.points < reward.cost) {
      fail(400, 'Not enough points.', { state: publicState(a.state) });
    }
    addPoints(a.state, -reward.cost);
    var redemption = {
      id: newId('r'),
      label: reward.label,
      cost: reward.cost,
      code: 'KLC-RWD-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
      redeemedAt: new Date().toISOString()
    };
    a.state.redeemedRewards.unshift(redemption);
    store.save();
    return { status: 200, body: { state: publicState(a.state), redemption: redemption } };
  });

  /* ============================================================
     HTTP server
     ============================================================ */
  async function handleApi(req, res, pathname, parsedUrl) {
    var ip = clientIp(req);
    var t0 = Date.now();
    var status = 500;
    try {
      if (limiter.isBlocked('api:' + ip, LIMITS.apiPerIp)) fail(429, 'Too many requests. Slow down a little.');
      limiter.hit('api:' + ip, LIMITS.apiPerIp, 60 * 1000);

      var candidates = routes.filter(function (r) { return r.regex.test(pathname); });
      if (!candidates.length) fail(404, 'No such API route.');
      var r = candidates.find(function (c) { return c.method === req.method; });
      if (!r) {
        status = 405;
        req.resume();
        return sendJSON(res, 405, { error: 'Method not allowed.' }, { 'Allow': candidates.map(function (c) { return c.method; }).join(', ') });
      }

      var body = {};
      if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
        var ct = String(req.headers['content-type'] || '').toLowerCase();
        var hasBody = (req.headers['content-length'] && req.headers['content-length'] !== '0') || req.headers['transfer-encoding'];
        if (hasBody && ct.indexOf('application/json') !== 0) { req.resume(); fail(415, 'Content-Type must be application/json.'); }
        body = await readJSONBody(req);
      } else {
        req.resume();
      }

      var match = r.regex.exec(pathname);
      var params = {};
      r.paramNames.forEach(function (name, idx) { params[name] = decodeURIComponent(match[idx + 1]); });

      var out = await r.handler({ req: req, res: res, params: params, body: body, query: parsedUrl.searchParams, ip: ip });
      status = out.status;
      sendJSON(res, out.status, out.body);
    } catch (err) {
      var known = err instanceof HttpError || (err && (err.status === 400 || err.status === 503));
      if (known) {
        status = err.status;
        var payload = { error: err.message };
        var headers = {};
        if (err.extra) {
          if (err.extra.state) payload.state = err.extra.state;
          if (err.extra.retryAfter) headers['Retry-After'] = String(err.extra.retryAfter);
        }
        if (!res.headersSent) sendJSON(res, err.status, payload, headers);
      } else {
        console.error('[KLC] Unhandled error on ' + req.method + ' ' + pathname + ':', err);
        status = 500;
        if (!res.headersSent) sendJSON(res, 500, { error: 'Something went wrong on our side. Please try again.' });
      }
    } finally {
      if (!options.quiet && process.env.KLC_QUIET !== '1') {
        console.log(req.method + ' ' + pathname + ' ' + status + ' ' + (Date.now() - t0) + 'ms');
      }
    }
  }

  const server = http.createServer(function (req, res) {
    var parsedUrl, pathname;
    try {
      parsedUrl = new URL(req.url, 'http://localhost');
      // A malformed escape like "%E0%A4%A" makes decodeURIComponent throw. In
      // the original that exception was uncaught and KILLED THE WHOLE SERVER
      // with a single request.
      pathname = decodeURIComponent(parsedUrl.pathname);
    } catch (e) {
      res.writeHead(400, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      return res.end('Bad request');
    }

    if (pathname === '/api' || pathname.indexOf('/api/') === 0) {
      handleApi(req, res, pathname, parsedUrl);
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname, uploadsDir, photosDir);
    res.writeHead(405, baseHeaders({ 'Allow': 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }));
    res.end('Method not allowed');
  });

  server.requestTimeout = 30 * 1000;
  server.headersTimeout = 15 * 1000;

  // Prune expired sessions once an hour (unref so it never keeps the process alive).
  const pruneTimer = setInterval(function () { if (store.pruneSessions()) store.save(); }, 60 * 60 * 1000);
  pruneTimer.unref();

  return {
    server: server,
    store: store,
    close: function (cb) {
      clearInterval(pruneTimer);
      server.close(cb);
      // Idle keep-alive connections would otherwise keep close() waiting for minutes.
      if (server.closeAllConnections) server.closeAllConnections();
    }
  };
}

module.exports = { createApp };

/* ============================================================
   Start (only when run directly: `node server.js`)
   ============================================================ */
if (require.main === module) {
  var PORT = parseInt(process.env.PORT, 10) || 3000;
  var HOST = process.env.HOST || '0.0.0.0';
  var app;
  try {
    app = createApp();
  } catch (e) {
    console.error('\nKLC could not start:\n' + e.message + '\n');
    process.exit(1);
  }

  app.server.on('error', function (e) {
    if (e.code === 'EADDRINUSE') console.error('\nPort ' + PORT + ' is already in use. Stop the other program, or run with a different port, e.g.  PORT=3001 node server.js\n');
    else console.error(e);
    process.exit(1);
  });

  app.server.listen(PORT, HOST, function () {
    console.log('KLC server running \u2014 open http://localhost:' + PORT);
  });

  var shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n' + signal + ' received, shutting down\u2026');
    app.close(function () { process.exit(0); });
    setTimeout(function () { process.exit(0); }, 3000).unref();
  }
  process.on('SIGINT', function () { shutdown('SIGINT'); });
  process.on('SIGTERM', function () { shutdown('SIGTERM'); });
  process.on('unhandledRejection', function (err) { console.error('[KLC] Unhandled rejection:', err); });
}
