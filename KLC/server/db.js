/* ==========================================================================
   KLC — db.js
   Tiny JSON-file database.

   What changed from the original (and why):
   - The database is loaded ONCE into memory and every request mutates that
     one object synchronously. The old version re-read the file on every
     request and awaited the request body in between, so two simultaneous
     requests could each load the file, change it, and overwrite each
     other's work (a lost update).
   - Writes are atomic: data goes to a temp file first and is then renamed
     over db.json, so a crash or power cut mid-write can never leave a
     half-written (corrupt) database.
   - A corrupt db.json is NEVER silently replaced with an empty database
     (the old behavior destroyed every account). The bad file is copied
     aside and the server refuses to start until a human looks at it.
   - Existing accounts are migrated in place and never deleted.
   ========================================================================== */

const fs = require('fs');
const path = require('path');

const DB_VERSION = 2;

function emptyDB() {
  return { version: DB_VERSION, users: {}, sessions: {} };
}

/** Make an old-format DB safe to use without losing any user data. */
function migrate(db) {
  if (!db || typeof db !== 'object') throw new Error('db.json does not contain a JSON object.');
  if (!db.users || typeof db.users !== 'object') db.users = {};
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};

  // v1 stored sessions as { "<raw token>": "<userId>" }. Raw tokens sitting in
  // the file are a liability (anyone who can read the file can hijack a
  // session), so v2 stores only a hash of each token with an expiry. Old
  // sessions cannot be converted (we'd need the raw token's hash AND an
  // expiry) so they are dropped — those users simply sign in again.
  // This is the ONLY thing migration discards; accounts/trips/points are kept.
  Object.keys(db.sessions).forEach(function (key) {
    var s = db.sessions[key];
    if (!s || typeof s !== 'object' || !s.userId || !s.expiresAt) delete db.sessions[key];
  });

  Object.keys(db.users).forEach(function (id) {
    var u = db.users[id];
    if (!u.state) return;
    var st = u.state;
    if (!Array.isArray(st.trips)) st.trips = [];
    if (!Array.isArray(st.itinerary)) st.itinerary = [];
    if (!Array.isArray(st.redeemedRewards)) st.redeemedRewards = [];
    if (!Array.isArray(st.earnedPlaceKeys)) st.earnedPlaceKeys = [];
    if (typeof st.points !== 'number' || !isFinite(st.points)) st.points = 0;
    st.trips.forEach(function (t) { if (!Array.isArray(t.packing)) t.packing = []; });
  });

  db.version = DB_VERSION;
  return db;
}

class Store {
  constructor(dbPath, opts) {
    this.path = dbPath;
    this.quiet = !!(opts && opts.quiet);
    this.db = null;
  }

  log() {
    if (!this.quiet) console.log.apply(console, arguments);
  }

  load() {
    var dir = path.dirname(this.path);
    fs.mkdirSync(dir, { recursive: true });

    if (!fs.existsSync(this.path)) {
      this.db = emptyDB();
      this._write();
      return this.db;
    }

    var raw = fs.readFileSync(this.path, 'utf-8');
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      var aside = this.path.replace(/\.json$/, '') + '.corrupt-' + Date.now() + '.json';
      fs.copyFileSync(this.path, aside);
      throw new Error(
        'db.json is not valid JSON (' + e.message + '). Your original file was copied to ' + aside +
        ' and was NOT modified or deleted. Fix or restore it, or move it away to start with an empty database.'
      );
    }

    // One safety copy of whatever was on disk when the server started.
    try { fs.copyFileSync(this.path, this.path.replace(/\.json$/, '') + '.backup.json'); } catch (e) { /* best effort */ }

    this.db = migrate(parsed);
    this.pruneSessions();
    this._write();
    return this.db;
  }

  /** Remove expired sessions. Returns how many were removed. */
  pruneSessions(now) {
    now = now || Date.now();
    var removed = 0;
    var sessions = this.db.sessions;
    Object.keys(sessions).forEach(function (k) {
      if (sessions[k].expiresAt <= now) { delete sessions[k]; removed++; }
    });
    return removed;
  }

  _write() {
    var tmp = this.path + '.tmp-' + process.pid;
    var fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.db, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.path); // atomic replace on the same filesystem
  }

  /** Persist the in-memory database. Call after every mutation. */
  save() {
    this._write();
  }
}

module.exports = { Store, migrate, emptyDB, DB_VERSION };
