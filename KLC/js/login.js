/* ==========================================================================
   KLC — login.js
   Sign in / Register page logic. Lives in its own file (not an inline
   <script>) so the server's Content-Security-Policy can forbid inline scripts.
   ========================================================================== */
(function () {
  var container = document.getElementById('authContainer');
  var params = new URLSearchParams(window.location.search);

  function show(mode) { container.classList.toggle('active', mode === 'signup'); }
  document.getElementById('showSignupBtn').addEventListener('click', function () { show('signup'); });
  document.getElementById('showLoginBtn').addEventListener('click', function () { show('login'); });
  document.querySelectorAll('[data-switch]').forEach(function (b) {
    b.addEventListener('click', function () { show(b.getAttribute('data-switch')); });
  });
  if (params.get('mode') === 'signup') show('signup');

  function showError(el, message) { el.textContent = message; el.classList.add('show'); }
  function hideError(el) { el.classList.remove('show'); }

  if (params.get('expired') === '1') {
    showError(document.getElementById('loginError'), 'Your session has ended. Please sign in again.');
  }

  // Social sign-in needs OAuth credentials from Google/Facebook/Apple, which
  // this project doesn't have. Say so instead of silently doing nothing.
  document.querySelectorAll('[data-social]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var form = a.closest('form');
      showError(form.querySelector('.auth-error'), 'Social sign-in isn\u2019t set up yet \u2014 please use your email and password.');
    });
  });

  document.getElementById('signupForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var errEl = document.getElementById('signupError');
    hideError(errEl);
    var name = document.getElementById('suName').value.trim();
    var email = document.getElementById('suEmail').value.trim();
    var password = document.getElementById('suPassword').value;
    if (!name) return showError(errEl, 'Please enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showError(errEl, 'Please enter a valid email address.');
    if (password.length < 8) return showError(errEl, 'Password must be at least 8 characters.');
    var btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Creating account\u2026';
    try {
      await window.KLC.signUp(name, email, password);
      window.location.href = 'dashboard.html';
    } catch (err) {
      showError(errEl, err.message || 'Something went wrong. Please try again.');
      btn.disabled = false; btn.textContent = 'Register';
    }
  });

  document.getElementById('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var errEl = document.getElementById('loginError');
    hideError(errEl);
    var email = document.getElementById('siEmail').value.trim();
    var password = document.getElementById('siPassword').value;
    if (!email || !password) return showError(errEl, 'Please enter your email and password.');
    var btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Signing in\u2026';
    try {
      await window.KLC.logIn(email, password);
      window.location.href = 'dashboard.html';
    } catch (err) {
      showError(errEl, err.message || 'Something went wrong. Please try again.');
      btn.disabled = false; btn.textContent = 'Sign In';
    }
  });

  // Already signed in? Skip straight to the dashboard (unless we were just bounced here for an expired session).
  if (params.get('expired') !== '1' && window.KLC && window.KLC.isAuthed()) {
    window.KLC.ready().then(function (state) {
      if (state) window.location.href = 'dashboard.html';
    });
  }
})();
