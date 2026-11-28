/* ==========================================================================
   KLC — weather.js
   Real weather for the four KLC cities, from Open-Meteo (https://open-meteo.com,
   free, no API key). The server fetches and caches it so the browser never
   talks to a third party directly (keeps the strict Content-Security-Policy
   and avoids hammering the free API).

   Replaces the original dashboard, which showed a hardcoded "27°, Partly
   Cloudy" that never changed.

   Needs Node 18+ (built-in fetch) and outbound internet access. If the
   upstream is unreachable the endpoint returns 503 and the page shows
   "Weather unavailable" instead of fake numbers.
   Override the upstream URL with OPEN_METEO_URL (used by the tests).
   ========================================================================== */

const CITIES = {
  Seoul: { lat: 37.5665, lon: 126.9780 },
  Busan: { lat: 35.1796, lon: 129.0756 },
  Jeju: { lat: 33.4996, lon: 126.5312 },
  Gyeongju: { lat: 35.8562, lon: 129.2247 }
};

const CACHE_MS = 30 * 60 * 1000;
const cache = new Map();

// WMO weather interpretation codes -> short label + Bootstrap Icons class
function describe(code) {
  if (code === 0) return { label: 'Clear sky', icon: 'bi-sun' };
  if (code === 1) return { label: 'Mostly clear', icon: 'bi-brightness-high' };
  if (code === 2) return { label: 'Partly cloudy', icon: 'bi-cloud-sun' };
  if (code === 3) return { label: 'Overcast', icon: 'bi-clouds' };
  if (code === 45 || code === 48) return { label: 'Fog', icon: 'bi-cloud-fog' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: 'bi-cloud-drizzle' };
  if (code >= 61 && code <= 67) return { label: 'Rain', icon: 'bi-cloud-rain' };
  if (code >= 71 && code <= 77) return { label: 'Snow', icon: 'bi-snow' };
  if (code >= 80 && code <= 82) return { label: 'Rain showers', icon: 'bi-cloud-rain-heavy' };
  if (code === 85 || code === 86) return { label: 'Snow showers', icon: 'bi-snow2' };
  if (code >= 95) return { label: 'Thunderstorm', icon: 'bi-cloud-lightning-rain' };
  return { label: 'Unknown', icon: 'bi-cloud' };
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function normalize(city, raw) {
  var c = raw && raw.current;
  var d = raw && raw.daily;
  if (!c || !d || !Array.isArray(d.time)) throw new Error('Unexpected weather response shape');
  var cur = describe(c.weather_code);
  return {
    city: city,
    updatedAt: new Date().toISOString(),
    current: {
      temp: Math.round(c.temperature_2m),
      feelsLike: Math.round(c.apparent_temperature),
      humidity: Math.round(c.relative_humidity_2m),
      label: cur.label,
      icon: cur.icon
    },
    daily: d.time.slice(0, 4).map(function (iso, i) {
      var dt = new Date(iso + 'T00:00:00Z');
      return {
        date: iso,
        label: i === 0 ? 'Today' : (i === 1 ? 'Tomorrow' : DAY_NAMES[dt.getUTCDay()]),
        max: Math.round(d.temperature_2m_max[i]),
        rainChance: d.precipitation_probability_max ? Math.round(d.precipitation_probability_max[i] || 0) : 0
      };
    })
  };
}

async function getWeather(city) {
  var loc = CITIES[city];
  if (!loc) { var e = new Error('Unknown city'); e.status = 400; throw e; }

  var hit = cache.get(city);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  var base = process.env.OPEN_METEO_URL || 'https://api.open-meteo.com/v1/forecast';
  var url = base + '?latitude=' + loc.lat + '&longitude=' + loc.lon +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code' +
    '&daily=temperature_2m_max,precipitation_probability_max' +
    '&timezone=Asia%2FSeoul&forecast_days=4';

  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, 6000);
  try {
    var res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('Weather provider returned HTTP ' + res.status);
    var data = normalize(city, await res.json());
    cache.set(city, { at: Date.now(), data: data });
    return data;
  } catch (err) {
    // Serve slightly stale data rather than nothing, if we have any.
    if (hit) return hit.data;
    var out = new Error('Weather is unavailable right now.');
    out.status = 503;
    throw out;
  } finally {
    clearTimeout(timer);
  }
}

function _clearCache() { cache.clear(); }

module.exports = { getWeather, CITIES, describe, normalize, _clearCache };
