/* ==========================================================================
   KLC — auth.js
   Password hashing, session tokens, and a small in-memory rate limiter.
   Pure Node.js (crypto) — still zero dependencies.
   ========================================================================== */

const crypto = require('crypto');

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_SESSIONS_PER_USER = 10;

/* ---------- Passwords ---------- */

// scrypt is a deliberately slow, memory-hard password hash. The original used a
// single round of salted SHA-256, which can be brute-forced at billions of
// guesses per second on a GPU if the database ever leaks.
function scryptAsync(password, salt) {
  return new Promise(function (resolve, reject) {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, function (err, key) {
      if (err) reject(err); else resolve(key);
    });
  });
}

function legacySha256(password, salt) {
  return crypto.createHash('sha256').update(salt + ':' + password).digest('hex');
}

function safeEqualHex(a, b) {
  var ba = Buffer.from(String(a), 'hex');
  var bb = Buffer.from(String(b), 'hex');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Returns { salt, passwordHash, hashAlgo } for a new password. */
async function hashPassword(password) {
  var salt = crypto.randomBytes(16).toString('hex');
  var key = await scryptAsync(password, salt);
  return { salt: salt, passwordHash: key.toString('hex'), hashAlgo: 'scrypt' };
}

/**
 * Checks a password against a stored user record. Accounts created before this
 * update have no hashAlgo and use the legacy salted-SHA-256 format; they still
 * verify here and are upgraded to scrypt by the caller on successful login.
 */
async function verifyPassword(user, password) {
  if (user.hashAlgo === 'scrypt') {
    var key = await scryptAsync(password, user.salt);
    return safeEqualHex(key.toString('hex'), user.passwordHash);
  }
  return safeEqualHex(legacySha256(password, user.salt), user.passwordHash);
}

// A throwaway hash used to burn the same CPU time when the email doesn't exist,
// so response timing doesn't reveal which emails are registered.
var DUMMY = null;
async function burnTime(password) {
  if (!DUMMY) DUMMY = await hashPassword('dummy-password-for-timing');
  await verifyPassword({ hashAlgo: 'scrypt', salt: DUMMY.salt, passwordHash: DUMMY.passwordHash }, password);
}

/* ---------- Sessions ---------- */

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Creates a session in db.sessions and returns the RAW token (shown to the client once). */
function createSession(db, userId, now) {
  now = now || Date.now();
  var token = crypto.randomBytes(32).toString('hex');
  db.sessions[hashToken(token)] = { userId: userId, createdAt: now, expiresAt: now + SESSION_TTL_MS };

  // Cap concurrent sessions per user: drop the oldest beyond the limit.
  var mine = Object.keys(db.sessions)
    .filter(function (k) { return db.sessions[k].userId === userId; })
    .sort(function (a, b) { return db.sessions[a].createdAt - db.sessions[b].createdAt; });
  while (mine.length > MAX_SESSIONS_PER_USER) delete db.sessions[mine.shift()];
  return token;
}

/** Returns { key, userId, user } for a valid bearer token, otherwise null. */
function findSession(db, token, now) {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  now = now || Date.now();
  var key = hashToken(token);
  var s = db.sessions[key];
  if (!s) return null;
  if (s.expiresAt <= now) { delete db.sessions[key]; return null; }
  var user = db.users[s.userId];
  if (!user) { delete db.sessions[key]; return null; }
  return { key: key, userId: s.userId, user: user };
}

/* ---------- Rate limiting ---------- */

function createLimiter() {
  var buckets = new Map();

  function sweep(now) {
    if (buckets.size < 5000) return;
    buckets.forEach(function (b, k) { if (b.resetAt <= now) buckets.delete(k); });
  }

  return {
    /** Is this key currently allowed another attempt? (does not count one) */
    isBlocked: function (key, max, now) {
      now = now || Date.now();
      var b = buckets.get(key);
      if (!b || b.resetAt <= now) return false;
      return b.count >= max;
    },
    /** Record one attempt. Returns the retry-after in seconds if now blocked, else 0. */
    hit: function (key, max, windowMs, now) {
      now = now || Date.now();
      sweep(now);
      var b = buckets.get(key);
      if (!b || b.resetAt <= now) { b = { count: 0, resetAt: now + windowMs }; buckets.set(key, b); }
      b.count++;
      return b.count >= max ? Math.ceil((b.resetAt - now) / 1000) : 0;
    },
    retryAfter: function (key, now) {
      now = now || Date.now();
      var b = buckets.get(key);
      return b && b.resetAt > now ? Math.ceil((b.resetAt - now) / 1000) : 0;
    },
    reset: function (key) { buckets.delete(key); }
  };
}

module.exports = {
  hashPassword, verifyPassword, burnTime,
  createSession, findSession, hashToken,
  createLimiter, SESSION_TTL_MS, MAX_SESSIONS_PER_USER
};
