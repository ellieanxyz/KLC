/* ==========================================================================
   KLC — validate.js
   Input validation + small date helpers. Everything the browser sends is
   treated as untrusted, so every field is checked here on the server
   regardless of what the front-end form already checks.
   ========================================================================== */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Trim, drop control characters, collapse whitespace, cap length. */
function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && EMAIL_RE.test(email);
}

/** Is `s` a real calendar date in strict YYYY-MM-DD form? */
function isISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  var dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** "2026-03-07" + 2 days -> "Mar 9, 2026" (timezone-independent). */
function formatISODate(iso, addDays) {
  var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
  var dt = new Date(Date.UTC(y, m - 1, d + (addDays || 0)));
  return MONTHS[dt.getUTCMonth()] + ' ' + dt.getUTCDate() + ', ' + dt.getUTCFullYear();
}

function utcTodayISO(addDays) {
  var dt = new Date(Date.now() + (addDays || 0) * 86400000);
  return dt.toISOString().slice(0, 10);
}

/**
 * A travel date must be a real date, not in the past, and within ~13 months.
 * "Not in the past" is checked against UTC-yesterday so travelers in any time
 * zone (UTC-12 .. UTC+14) can still book "today" in their own calendar.
 */
function checkTravelDate(iso) {
  if (!isISODate(iso)) return 'Please choose a valid travel date.';
  if (iso < utcTodayISO(-1)) return 'That date is in the past. Please choose today or a later date.';
  if (iso > utcTodayISO(400)) return 'Trips can be booked up to about 13 months ahead.';
  return null;
}

function toInt(v, min, max, fallback) {
  var n = typeof v === 'number' ? v : parseInt(v, 10);
  if (!isFinite(n)) return fallback;
  n = Math.floor(n);
  return n < min || n > max ? fallback : n;
}

/** Theme ids the account may store. Keep in sync with THEMES in js/theme.js. */
const THEMES = ['seoul', 'busan', 'gyeongju', 'sakura', 'midnight', 'auto'];

/**
 * Checks an uploaded profile picture sent as a data URL and returns
 * { ext, buffer } or { error }. The file type is decided by the picture's real
 * leading bytes ("magic numbers"), never by what the browser claims, so a
 * renamed HTML/SVG/script file can't be stored as an image.
 */
const MAX_AVATAR_BYTES = 64 * 1024;
function parseAvatarDataUrl(value) {
  if (typeof value !== 'string') return { error: 'Please choose a picture.' };
  var m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return { error: 'Please upload a JPEG, PNG or WebP picture.' };
  var buf = Buffer.from(m[1], 'base64');
  if (buf.length < 100) return { error: 'That picture file looks empty or damaged.' };
  if (buf.length > MAX_AVATAR_BYTES) return { error: 'That picture is too large. Please pick a smaller one.' };
  var ext = null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) ext = 'jpg';
  else if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) ext = 'png';
  else if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
  if (!ext) return { error: 'That file is not a valid JPEG, PNG or WebP picture.' };
  return { ext: ext, buffer: buf };
}

module.exports = { THEMES, MAX_AVATAR_BYTES, parseAvatarDataUrl, cleanText, isValidEmail, isISODate, formatISODate, utcTodayISO, checkTravelDate, toInt };
