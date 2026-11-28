/* ==========================================================================
   KLC — theme.js
   Loaded in <head> (before the page paints) so the chosen theme is applied
   immediately — no flash of the wrong colors. The choice is remembered in
   this browser (localStorage) and, once signed in, saved to the account so
   it follows the person to other devices (see main.js / PATCH /api/me).
   ========================================================================== */
(function () {
  var KEY = 'klc_theme';
  var THEMES = [
    { id: 'seoul',    name: 'Seoul Burgundy',  note: 'The original KLC look',  swatch: ['#3F0B16', '#A6192E', '#B9922E', '#FBF5EA'] },
    { id: 'busan',    name: 'Busan Ocean',     note: 'Deep sea blue',          swatch: ['#0B2A3F', '#177B9C', '#C1891C', '#F0F7FA'] },
    { id: 'gyeongju', name: 'Gyeongju Jade',   note: 'Temple-garden green',    swatch: ['#10291F', '#377E58', '#B88A1F', '#F4F8EE'] },
    { id: 'sakura',   name: 'Cherry Blossom',  note: 'Plum and rose',          swatch: ['#4A1230', '#C54074', '#BE8636', '#FDF3F7'] },
    { id: 'midnight', name: 'Midnight',        note: 'Dark mode',              swatch: ['#141A38', '#5566DE', '#E0B24A', '#0E131B'] },
    { id: 'auto',     name: 'Match my device', note: 'Midnight at night, Seoul by day', swatch: ['#3F0B16', '#A6192E', '#141A38', '#0E131B'] }
  ];

  function isValid(id) { return THEMES.some(function (t) { return t.id === id; }); }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  // 'auto' resolves to a real theme from the device setting.
  function resolve(id) {
    if (id === 'auto') {
      var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      return dark ? 'midnight' : 'seoul';
    }
    return id;
  }

  function apply(id) {
    if (!isValid(id)) id = 'seoul';
    var real = resolve(id);
    var root = document.documentElement;
    if (real === 'seoul') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', real);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--cream').trim() || '#FBF5EA');
    return id;
  }

  function set(id) {
    if (!isValid(id)) id = 'seoul';
    try { localStorage.setItem(KEY, id); } catch (e) { /* private mode: still applies for this page view */ }
    return apply(id);
  }

  var current = stored();
  apply(isValid(current) ? current : 'seoul');

  // "Match my device" follows the OS if it changes while the page is open.
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () { if (stored() === 'auto') apply('auto'); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }

  window.KLCTheme = { list: THEMES, apply: apply, set: set, current: function () { var s = stored(); return isValid(s) ? s : 'seoul'; }, isValid: isValid };
})();
