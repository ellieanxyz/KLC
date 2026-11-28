/* ==========================================================================
   KLC — store.js
   Real backend client. Talks to the Node server (server/server.js) over
   fetch() instead of keeping data in localStorage. Only the auth token
   lives in localStorage — every piece of actual data (trips, itinerary,
   packing list, points, profile) lives server-side in server/db.json.

   Pages that need data call `await KLC.ready()` once at the top of their
   init logic; after that resolves, KLC.getState() returns the latest
   known state synchronously (kept in memory, refreshed after every
   mutation) for easy use in render functions.
   ========================================================================== */

(function (window) {
  var TOKEN_KEY = 'klc_token';
  var state = null;       // cached copy of the server's state for this user
  var readyPromise = null;

  function getToken() { return localStorage.getItem(TOKEN_KEY); }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

  var AUTH_PATHS = ['/api/auth/login', '/api/auth/signup', '/api/auth/logout'];

  async function api(method, path, body) {
    var headers = { 'Content-Type': 'application/json' };
    var token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    var res;
    try {
      res = await fetch(path, {
        method: method,
        headers: headers,
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (networkErr) {
      throw new Error('Can\'t reach the KLC server. Make sure "node server.js" is running, and that you opened this page as http://localhost:3000 (not by double-clicking the file).');
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok) {
      // A 401 on any normal call means the session ended (expired, or signed
      // out in another tab). Send the person back to sign in instead of
      // leaving every button on the page failing with a vague error.
      if (res.status === 401 && AUTH_PATHS.indexOf(path) === -1) {
        setToken(null);
        state = null;
        readyPromise = null;
        if (!/login\.html$/.test(window.location.pathname)) {
          window.location.href = 'login.html?expired=1';
        }
      }
      var err = new Error(data.error || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    if (data.state) state = data.state;
    return data;
  }

  /* Escape text before putting it into innerHTML. Everything a person can type
     (names, packing items, activity titles...) goes through this so it can
     never run as HTML/JavaScript (stored XSS). */
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var KLC = {

    /* ---- lifecycle ---- */
    isAuthed: function () { return !!getToken(); },
    ready: function () {
      if (readyPromise) return readyPromise;
      readyPromise = (async function () {
        if (!getToken()) return null;
        try {
          var data = await api('GET', '/api/me');
          return data.state;
        } catch (e) {
          // token invalid/expired — clear it so the user gets sent back to login
          setToken(null);
          return null;
        }
      })();
      return readyPromise;
    },
    getState: function () { return state; },
    esc: esc,

    /* ---- auth ---- */
    signUp: async function (name, email, password) {
      var data = await api('POST', '/api/auth/signup', { name: name, email: email, password: password });
      setToken(data.token);
      return data.state;
    },
    logIn: async function (email, password) {
      var data = await api('POST', '/api/auth/login', { email: email, password: password });
      setToken(data.token);
      return data.state;
    },
    logOut: async function () {
      try { await api('POST', '/api/auth/logout'); } catch (e) { /* ignore */ }
      setToken(null);
      state = null;
      readyPromise = null;
    },
    updateUser: async function (partial) {
      var data = await api('PATCH', '/api/me', partial);
      return data.state.profile;
    },

    /* ---- packing ---- */
    /* ---- packing (one list per trip) ---- */
    getPackingForTrip: function (tripId) {
      var trip = state && state.trips.find(function (t) { return t.id === tripId; });
      return trip ? (trip.packing || []) : [];
    },
    togglePacking: async function (tripId, itemId, checked) {
      var data = await api('PATCH', '/api/trips/' + tripId + '/packing/' + itemId, { checked: checked });
      return data.state;
    },
    addPackingItem: async function (tripId, text, group) {
      var data = await api('POST', '/api/trips/' + tripId + '/packing', { text: text, group: group || 'My Items' });
      return data.state;
    },
    removePackingItem: async function (tripId, itemId) {
      var data = await api('DELETE', '/api/trips/' + tripId + '/packing/' + itemId);
      return data.state;
    },

    /* ---- trips ---- */
    addTrip: async function (trip) {
      var data = await api('POST', '/api/trips', trip);
      return data; // { state, trip, itineraryDays, pointsEarned }
    },
    getRoutes: async function (from, to) {
      var data = await api('GET', '/api/routes?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to));
      return data.routes;
    },
    getTrip: function (id) {
      if (!state) return null;
      return state.trips.find(function (t) { return t.id === id; });
    },
    completeTrip: async function (id) {
      var data = await api('PATCH', '/api/trips/' + id + '/complete');
      return data.state;
    },
    /* ---- profile picture (the browser shrinks it first; the server re-checks it) ---- */
    setAvatar: async function (dataUrl) {
      var data = await api('PUT', '/api/me/avatar', { image: dataUrl });
      return data.state;
    },
    removeAvatar: async function () {
      var data = await api('DELETE', '/api/me/avatar');
      return data.state;
    },
    cancelTrip: async function (id) {
      var data = await api('PATCH', '/api/trips/' + id + '/cancel');
      return data; // { state, pointsRevoked }
    },

    /* ---- weather (real data, fetched + cached by the server) ---- */
    getWeather: async function (city) {
      var data = await api('GET', '/api/weather?city=' + encodeURIComponent(city || 'Seoul'));
      return data.weather;
    },

    /* ---- itinerary ---- */
    getItinerary: function () { return state ? state.itinerary : []; },
    addDay: async function (label, tripId) {
      var data = await api('POST', '/api/itinerary/days', { label: label, tripId: tripId || null });
      return data; // { state, day }
    },
    addActivity: async function (dayId, activity) {
      var data = await api('POST', '/api/itinerary/' + dayId + '/activities', activity);
      return data; // { state, pointsEarned }
    },
    removeActivity: async function (dayId, activityId) {
      var data = await api('DELETE', '/api/itinerary/' + dayId + '/activities/' + activityId);
      return data.state;
    },
    removeDay: async function (dayId) {
      var data = await api('DELETE', '/api/itinerary/days/' + dayId);
      return data.state;
    },

    /* ---- rewards ---- */
    // The server owns reward prices; we only say WHICH reward we want.
    redeemPoints: async function (rewardId) {
      try {
        var data = await api('POST', '/api/rewards/redeem', { rewardId: rewardId });
        return { redemption: data.redemption, error: null };
      } catch (e) {
        if (e.data && e.data.state) state = e.data.state;
        return { redemption: null, error: e.message || 'Could not redeem that reward.' };
      }
    },

    /* ---- search (client-side; a small static index, not a server call) ---- */
    search: function (query) {
      query = (query || '').trim().toLowerCase();
      if (!query) return [];
      return SEARCH_INDEX.filter(function (item) {
        return item.label.toLowerCase().indexOf(query) !== -1 || item.sub.toLowerCase().indexOf(query) !== -1;
      }).slice(0, 8);
    },

    /* ---- formatting ---- */
    formatWon: function (n) { return '₩' + n.toLocaleString(); },
    todayFull: function () {
      return new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    },
    todayShort: function (addDays) {
      var d = new Date();
      if (addDays) d.setDate(d.getDate() + addDays);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    },
    todayISO: function (addDays) {
      var d = new Date();
      if (addDays) d.setDate(d.getDate() + addDays);
      var mm = String(d.getMonth() + 1).padStart(2, '0');
      var dd = String(d.getDate()).padStart(2, '0');
      return d.getFullYear() + '-' + mm + '-' + dd;
    }
  };

  var SEARCH_INDEX = [
    { label: 'Seoul', sub: 'Destination · The heart of Korea', type: 'destination', icon: 'bi-geo-alt-fill', href: 'explore.html?dest=seoul' },
    { label: 'Busan', sub: 'Destination · Ocean, food & culture', type: 'destination', icon: 'bi-geo-alt-fill', href: 'explore.html?dest=busan' },
    { label: 'Jeju', sub: 'Destination · Island escape', type: 'destination', icon: 'bi-geo-alt-fill', href: 'explore.html?dest=jeju' },
    { label: 'Gyeongju', sub: 'Destination · History of Korea', type: 'destination', icon: 'bi-geo-alt-fill', href: 'explore.html?dest=gyeongju' },
    { label: 'Seoul Station', sub: 'Station · KTX & subway hub', type: 'station', icon: 'bi-train-front-fill', href: 'plan-trip.html' },
    { label: 'Busan Station', sub: 'Station · KTX terminus', type: 'station', icon: 'bi-train-front-fill', href: 'plan-trip.html' },
    { label: 'Jeju International Airport', sub: 'Station · Domestic flights', type: 'station', icon: 'bi-airplane-fill', href: 'plan-trip.html' },
    { label: 'Gyeongju Station', sub: 'Station · KTX', type: 'station', icon: 'bi-train-front-fill', href: 'plan-trip.html' },
    { label: 'Gyeongbokgung Palace', sub: 'Activity · Seoul', type: 'activity', icon: 'bi-bank2', href: 'explore.html?dest=seoul' },
    { label: 'N Seoul Tower', sub: 'Activity · Seoul', type: 'activity', icon: 'bi-buildings', href: 'explore.html?dest=seoul' },
    { label: 'Hongdae', sub: 'Activity · Seoul', type: 'activity', icon: 'bi-shop', href: 'explore.html?dest=seoul' },
    { label: 'Haeundae Beach', sub: 'Activity · Busan', type: 'activity', icon: 'bi-water', href: 'explore.html?dest=busan' },
    { label: 'Bulguksa Temple', sub: 'Activity · Gyeongju', type: 'activity', icon: 'bi-bank', href: 'explore.html?dest=gyeongju' },
    { label: 'Korean BBQ House', sub: 'Dining · Near Seoul', type: 'dining', icon: 'bi-egg-fried', href: 'explore.html' },
    { label: 'Gwangjang Market', sub: 'Dining · Street food', type: 'dining', icon: 'bi-cup-hot', href: 'explore.html' }
  ];

  window.KLC = KLC;
})(window);
