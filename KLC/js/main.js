/* ==========================================================================
   KLC — Korean Lines Corp. — main.js
   Talks to the real backend via js/store.js (fetch-based). Every feature
   is initialized independently and defensively (safeInit) so a problem
   in one widget can never silently break the rest of the page — this is
   also why "Add Day" and "Add dining to itinerary" previously stopped
   working together: one uncaught error early in a single flat script
   stopped everything after it from running.
   ========================================================================== */

document.addEventListener('DOMContentLoaded', async function () {

  var KLC = window.KLC;
  var esc = KLC.esc; // HTML-escape helper: every user-supplied string goes through this before innerHTML
  var PUBLIC_PAGES = ['index.html', 'login.html', ''];
  var path = window.location.pathname.split('/').pop() || 'index.html';
  var isPublic = PUBLIC_PAGES.indexOf(path) !== -1;

  /* ---------- Auth guard for every "app" page ---------- */
  if (!isPublic) {
    if (!KLC || !KLC.isAuthed()) { window.location.href = 'login.html'; return; }
    var state = await KLC.ready();
    if (!state) { window.location.href = 'login.html'; return; }
  }

  function safeInit(name, fn) {
    try { fn(); } catch (e) { console.error('[KLC] "' + name + '" failed to initialize:', e); }
  }

  /* ---------- Toast helper (used everywhere) ---------- */
  window.klcToast = function (message, icon) {
    var existing = document.querySelector('.klc-toast');
    if (existing) existing.remove();
    var toast = document.createElement('div');
    toast.className = 'klc-toast';
    toast.setAttribute('role', 'status');
    var toastIcon = document.createElement('i');
    toastIcon.className = 'bi ' + (icon || 'bi-check-circle');
    var toastText = document.createElement('span');
    toastText.textContent = message; // textContent, never innerHTML: messages can contain user-typed names
    toast.appendChild(toastIcon);
    toast.appendChild(toastText);
    document.body.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('show'); });
    setTimeout(function () {
      toast.classList.remove('show');
      setTimeout(function () { toast.remove(); }, 400);
    }, 3200);
  };

  /* ---------- Mobile bottom-tab active state ---------- */
  safeInit('active-links', function () {
    document.querySelectorAll('.mobile-tabbar a').forEach(function (a) {
      if (a.getAttribute('href').split('?')[0] === path) a.classList.add('active');
    });
  });

  /* ---------- Scroll reveal ---------- */
  safeInit('reveal', function () {
    var revealEls = document.querySelectorAll('.reveal');
    if ('IntersectionObserver' in window && revealEls.length) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) { entry.target.classList.add('in'); io.unobserve(entry.target); }
        });
      }, { threshold: 0.1 });
      revealEls.forEach(function (el) { io.observe(el); });
    } else {
      revealEls.forEach(function (el) { el.classList.add('in'); });
    }
  });

  /* ---------- Landing-page nav (index.html only) ---------- */
  safeInit('landing-nav', function () {
    var nav = document.querySelector('.klc-nav');
    if (!nav) return;
    var toggle = document.querySelector('.nav-toggle');
    var links = document.querySelector('.nav-links');
    var backdrop = document.querySelector('.nav-backdrop');
    function handleScroll() {
      if (window.scrollY > 40) nav.classList.add('is-solid'); else nav.classList.remove('is-solid');
    }
    handleScroll();
    window.addEventListener('scroll', handleScroll);
    function closeMenu() {
      if (links) links.classList.remove('open');
      if (backdrop) backdrop.classList.remove('open');
      if (toggle) toggle.innerHTML = '<i class="bi bi-list"></i>';
    }
    if (toggle) {
      toggle.addEventListener('click', function () {
        var isOpen = links.classList.toggle('open');
        if (backdrop) backdrop.classList.toggle('open', isOpen);
        toggle.innerHTML = isOpen ? '<i class="bi bi-x-lg"></i>' : '<i class="bi bi-list"></i>';
      });
    }
    if (backdrop) backdrop.addEventListener('click', closeMenu);
  });

  /* ---------- Animated counters on the landing page (this used to sit AFTER the public-page return, so it never ran and the stats stayed at 0) ---------- */
  safeInit('counters', function () {
    document.querySelectorAll('[data-count]').forEach(function (el) {
      var target = parseInt(el.getAttribute('data-count'), 10);
      var current = 0;
      var step = Math.max(1, Math.round(target / 60));
      var timer = setInterval(function () {
        current += step;
        if (current >= target) { current = target; clearInterval(timer); }
        el.textContent = current.toLocaleString();
      }, 20);
    });
  });

  /* ---------- Links to pages that don't exist in this prototype (works on public pages too) ---------- */
  safeInit('coming-soon', function () {
    document.querySelectorAll('[data-coming-soon]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        klcToast(link.getAttribute('data-coming-soon') + ' isn\'t part of this prototype yet.', 'bi-info-circle');
      });
    });
  });

  if (isPublic) return; // everything past this point is for signed-in "app" pages

  /* ---------- User identity everywhere it appears ---------- */
  function renderUser() {
    var u = KLC.getState().profile;
    document.querySelectorAll('[data-user-name]').forEach(function (el) { el.textContent = u.name; });
    document.querySelectorAll('[data-user-firstname]').forEach(function (el) { el.textContent = u.name.split(' ')[0]; });
    document.querySelectorAll('[data-user-initials]').forEach(function (el) {
      if (u.avatar) {            // a profile picture replaces the initials everywhere
        el.style.backgroundImage = 'url("' + encodeURI(u.avatar) + '")';
        el.classList.add('has-photo');
        el.textContent = '';
        el.setAttribute('aria-label', u.name + ' (profile picture)');
      } else {
        el.style.backgroundImage = '';
        el.classList.remove('has-photo');
        el.textContent = u.initials;
        el.removeAttribute('aria-label');
      }
    });
    document.querySelectorAll('[data-avatar-remove]').forEach(function (el) { el.style.display = u.avatar ? '' : 'none'; });
    document.querySelectorAll('[data-user-email]').forEach(function (el) { el.textContent = u.email; });
    document.querySelectorAll('[data-user-tier]').forEach(function (el) { el.textContent = u.tier; });
  }
  safeInit('user', renderUser);

  /* ---------- Themes ----------
     The chosen theme is applied instantly by js/theme.js. Here we (1) adopt the
     theme saved on the account when signing in on a new device, and (2) draw the
     picker on the profile page and save changes to the account. */
  safeInit('theme-sync', function () {
    var saved = KLC.getState().profile.theme;
    if (window.KLCTheme && saved && KLCTheme.isValid(saved) && saved !== KLCTheme.current()) KLCTheme.set(saved);
  });

  safeInit('theme-picker', function () {
    var host = document.querySelector('[data-theme-picker]');
    if (!host || !window.KLCTheme) return;
    function draw() {
      var cur = KLCTheme.current();
      host.innerHTML = KLCTheme.list.map(function (t) {
        var active = t.id === cur;
        return '<button type="button" class="theme-option' + (active ? ' is-active' : '') + '" role="radio" aria-checked="' + active + '" data-theme-id="' + esc(t.id) + '">' +
          '<span class="theme-swatch">' + t.swatch.map(function (c) { return '<i style="background:' + esc(c) + '"></i>'; }).join('') + '</span>' +
          '<span class="theme-name">' + esc(t.name) + (active ? ' <i class="bi bi-check-circle-fill"></i>' : '') + '</span>' +
          '<span class="theme-note">' + esc(t.note) + '</span></button>';
      }).join('');
    }
    draw();
    host.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-theme-id]');
      if (!btn) return;
      var id = btn.getAttribute('data-theme-id');
      KLCTheme.set(id);   // instant, even if saving to the account fails
      draw();
      try { await KLC.updateUser({ theme: id }); }
      catch (err) { klcToast('Theme applied on this device, but couldn\'t be saved to your account.', 'bi-exclamation-circle'); }
    });
  });

  /* ---------- Profile picture ----------
     Pick a photo -> the browser crops it to a centered square, shrinks it to 256px
     and re-encodes it as a small JPEG (so even a 12 MB phone photo uploads fast)
     -> preview -> save. The server independently checks the file type and size. */
  safeInit('avatar', function () {
    var fileInput = document.getElementById('avatarFile');
    var modalEl = document.getElementById('avatarModal');
    if (!fileInput || !modalEl) return;
    var modal = new bootstrap.Modal(modalEl);
    var preview = document.getElementById('avatarPreview');
    var saveBtn = document.getElementById('avatarSave');
    var errEl = document.getElementById('avatarError');
    var pending = null;
    var MAX_INPUT_BYTES = 12 * 1024 * 1024;
    var TARGET_BYTES = 56 * 1024;   // server limit is 64 KB

    function approxBytes(dataUrl) { return Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75); }

    function shrink(img) {
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      var sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
      var out = null;
      [256, 192, 128].some(function (size) {
        var canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';              // JPEG has no transparency
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        for (var q = 0.88; q >= 0.5; q -= 0.1) {
          var url = canvas.toDataURL('image/jpeg', q);
          if (approxBytes(url) <= TARGET_BYTES) { out = url; return true; }
        }
        return false;
      });
      return out;
    }

    function showError(msg) { errEl.textContent = msg; errEl.style.display = 'block'; }

    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      fileInput.value = '';                      // lets the same file be picked again later
      if (!file) return;
      if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) { klcToast('Please choose a JPEG, PNG, WebP or GIF picture.', 'bi-exclamation-circle'); return; }
      if (file.size > MAX_INPUT_BYTES) { klcToast('That picture is over 12 MB. Please choose a smaller one.', 'bi-exclamation-circle'); return; }
      var reader = new FileReader();
      reader.onerror = function () { klcToast('Couldn\'t read that file.', 'bi-exclamation-circle'); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { klcToast('Couldn\'t open that picture. Try a JPEG or PNG.', 'bi-exclamation-circle'); };
        img.onload = function () {
          pending = shrink(img);
          if (!pending) { klcToast('Couldn\'t shrink that picture enough. Please try another.', 'bi-exclamation-circle'); return; }
          preview.src = pending;
          errEl.style.display = 'none';
          saveBtn.disabled = false;
          modal.show();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    document.querySelectorAll('[data-avatar-change]').forEach(function (el) {
      el.addEventListener('click', function (e) { e.preventDefault(); fileInput.click(); });
    });
    document.getElementById('avatarPickAnother').addEventListener('click', function () { fileInput.click(); });

    saveBtn.addEventListener('click', async function () {
      if (!pending) return;
      saveBtn.disabled = true;
      try {
        await KLC.setAvatar(pending);
        renderUser();
        modal.hide();
        klcToast('Profile picture updated', 'bi-check-circle');
      } catch (err) {
        showError(err.message || 'Could not save your picture.');
        saveBtn.disabled = false;
      }
    });

    document.querySelectorAll('[data-avatar-remove]').forEach(function (el) {
      el.addEventListener('click', async function (e) {
        e.preventDefault();
        if (!window.confirm('Remove your profile picture and go back to your initials?')) return;
        try { await KLC.removeAvatar(); renderUser(); klcToast('Profile picture removed', 'bi-trash'); }
        catch (err) { klcToast(err.message || 'Could not remove it.', 'bi-exclamation-circle'); }
      });
    });
  });

  /* ---------- Points display + tier progress everywhere ---------- */
  var TIERS = [{ name: 'Bronze', min: 0 }, { name: 'Silver', min: 1000 }, { name: 'Gold', min: 3000 }, { name: 'Platinum', min: 6000 }];
  function currentTier(points) {
    var t = TIERS[0];
    TIERS.forEach(function (tier) { if (points >= tier.min) t = tier; });
    return t;
  }
  function nextTier(points) {
    for (var i = 0; i < TIERS.length; i++) if (TIERS[i].min > points) return TIERS[i];
    return null;
  }
  function renderPoints() {
    var pts = KLC.getState().points;
    var tier = currentTier(pts);
    var next = nextTier(pts);
    document.querySelectorAll('[data-points-display]').forEach(function (el) { el.textContent = pts.toLocaleString(); });
    document.querySelectorAll('[data-user-tier]').forEach(function (el) { el.textContent = tier.name; });
    var pct = next ? Math.max(4, Math.min(100, Math.round(((pts - tier.min) / (next.min - tier.min)) * 100))) : 100;
    document.querySelectorAll('[data-points-bar]').forEach(function (el) { el.style.width = pct + '%'; });
    document.querySelectorAll('[data-points-remaining]').forEach(function (el) {
      el.textContent = next ? ((next.min - pts).toLocaleString() + ' points to ' + next.name + ' status') : 'You\'ve reached the top tier!';
    });
    document.querySelectorAll('.tier-card[data-tier]').forEach(function (card) {
      card.classList.toggle('current', card.getAttribute('data-tier') === tier.name);
      var existingBadge = card.querySelector('.tier-badge');
      if (card.getAttribute('data-tier') === tier.name) {
        if (!existingBadge) {
          var badge = document.createElement('div');
          badge.className = 'tier-badge'; badge.textContent = 'Your Tier';
          card.prepend(badge);
        }
      } else if (existingBadge) {
        existingBadge.remove();
      }
    });
  }
  safeInit('points', renderPoints);

  /* ---------- Redeem rewards ---------- */
  function renderRedeemedRewards() {
    var wrap = document.querySelector('[data-redeemed-rewards]');
    if (!wrap) return;
    var list = KLC.getState().redeemedRewards || [];
    wrap.innerHTML = list.length ? list.map(function (r) {
      var d = new Date(r.redeemedAt);
      return (
        '<div class="earn-row">' +
          '<div class="er-left"><div class="er-icon"><i class="bi bi-ticket-perforated-fill"></i></div>' +
          '<div><h5 style="font-size:.95rem;margin-bottom:2px;">' + esc(r.label) + '</h5>' +
          '<p style="font-size:.78rem;">Code <b style="letter-spacing:.03em;color:var(--link);">' + esc(r.code) + '</b> · ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</p></div></div>' +
          '<span style="font-size:.78rem;color:var(--ink-faint);">−' + r.cost.toLocaleString() + ' pts</span>' +
        '</div>'
      );
    }).join('') : '<div class="empty-state"><i class="bi bi-ticket-perforated"></i>Nothing redeemed yet — redeem a reward below and it\'ll show up here with a code.</div>';
  }

  safeInit('redeem', function () {
    renderRedeemedRewards();
    document.querySelectorAll('[data-reward-id]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var rewardId = btn.getAttribute('data-reward-id');
        var label = btn.getAttribute('data-reward-label') || 'Reward';
        btn.disabled = true;
        var result = await KLC.redeemPoints(rewardId); // the SERVER decides the price
        btn.disabled = false;
        renderPoints(); // refresh in every case so the balance shown is always the real one
        if (result.redemption) {
          renderRedeemedRewards();
          klcToast(result.redemption.label + ' redeemed! Code ' + result.redemption.code, 'bi-gift');
        } else {
          klcToast(result.error === 'Not enough points.' ? 'Not enough points to redeem ' + label + '.' : result.error, 'bi-exclamation-circle');
        }
      });
    });
  });

  /* ---------- Today's date, everywhere it's shown ---------- */
  safeInit('today-dates', function () {
    document.querySelectorAll('[data-today-full]').forEach(function (el) { el.textContent = KLC.todayFull(); });
    document.querySelectorAll('[data-results-date]').forEach(function (el) { el.textContent = KLC.todayShort(); });
    document.querySelectorAll('[data-today-input]').forEach(function (el) { if (!el.value) el.value = KLC.todayISO(); });
  });

  /* ==========================================================================
     Packing list
     ========================================================================== */
  /* ==========================================================================
     Trips — current/upcoming widgets, My Trips list (Upcoming/Past), receipts
     ========================================================================== */
  function passCardHTML(trip) {
    var statusLabel = trip.status === 'completed' ? 'Completed' : (trip.status === 'cancelled' ? 'Cancelled' : 'Upcoming');
    var statusIcon = trip.status === 'completed' ? '<i class="bi bi-check-circle-fill"></i> ' : (trip.status === 'cancelled' ? '<i class="bi bi-x-circle-fill"></i> ' : '');
    var isDone = trip.status === 'completed' || trip.status === 'cancelled';
    var id = esc(trip.id);
    return (
      '<div class="pass-card' + (isDone ? ' is-completed' : '') + '">' +
        '<div class="notch left"></div><div class="notch right"></div>' +
        '<div class="pc-head"><span><i class="bi ' + esc(trip.modeIcon) + '"></i> ' + esc(trip.bookingId) + ' · ' + esc(trip.from) + ' → ' + esc(trip.to) + '</span><span class="badge-status">' + statusIcon + statusLabel + '</span></div>' +
        '<div class="pc-body"><div class="pc-route">' +
          '<div class="pc-city"><b>' + esc(trip.from) + '</b><span>' + esc(trip.dateLabel) + '</span></div>' +
          '<div class="pc-path"><i class="bi ' + esc(trip.modeIcon).replace('-fill', '') + '"></i></div>' +
          '<div class="pc-city"><b>' + esc(trip.to) + '</b><span>' + esc(trip.arrive) + '</span></div>' +
        '</div></div>' +
        '<div class="pc-info">' +
          '<div><span>Mode</span><b>' + esc(trip.mode) + '</b></div>' +
          '<div><span>Passengers</span><b>' + esc(trip.passengersLabel || (trip.passengers ? trip.passengers + ' Adult(s)' : '1 Adult')) + '</b></div>' +
          '<div><span>Seat</span><b>' + esc(trip.seat) + '</b></div>' +
          '<div><span>Total Paid</span><b>' + KLC.formatWon(trip.total) + '</b></div>' +
        '</div>' +
        '<div class="pc-foot">' +
          '<div class="pc-price">' + esc(trip.tripSpan) + '<small>Booking ' + esc(trip.bookingId) + '</small></div>' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap;">' +
            '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" data-receipt-trigger="' + id + '">Receipt</button>' +
            (trip.status !== 'cancelled' ? '<a href="itinerary.html?trip=' + id + '" class="btn-klc btn-klc-outline btn-klc-sm">Itinerary</a>' : '') +
            (trip.status === 'upcoming' ? '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" style="color:var(--danger);border-color:rgba(166,25,46,.3);" data-cancel-trip="' + id + '"><i class="bi bi-x-lg"></i> Cancel</button>' : '') +
            (trip.status === 'upcoming' ? '<button type="button" class="btn-klc btn-klc-gold btn-klc-sm" data-complete-trip="' + id + '"><i class="bi bi-check-lg"></i> Mark Completed</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }
  function upcomingRowHTML(trip) {
    return (
      '<div class="place-row">' +
        '<div class="pr-img" style="background:linear-gradient(135deg,var(--sand-light),var(--gold-light));display:flex;align-items:center;justify-content:center;"><i class="bi ' + esc(trip.modeIcon) + '" style="color:var(--heading);font-size:1.3rem;"></i></div>' +
        '<div class="pr-body"><h5>' + esc(trip.from) + ' → ' + esc(trip.to) + '</h5>' +
        '<div class="pr-meta"><span><i class="bi ' + esc(trip.modeIcon) + '"></i> ' + esc(trip.mode) + '</span><span><i class="bi bi-clock"></i> ' + esc(trip.dateLabel) + '</span></div></div>' +
        '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" data-receipt-trigger="' + esc(trip.id) + '">Details</button>' +
      '</div>'
    );
  }

  var currentTripWrap, upcomingWrap, tripsListWrap, itineraryTripsWrap;
  var pageTripFilter = null; // set by 'trip-filter-context' — which trip itinerary.html is showing

  function sortByTravelDate(trips) {
    return trips.slice().sort(function (a, b) {
      if (!a.travelDate) return 1;
      if (!b.travelDate) return -1;
      return a.travelDate.localeCompare(b.travelDate);
    });
  }
  function getDefaultTripId() {
    var upcoming = sortByTravelDate(KLC.getState().trips.filter(function (t) { return t.status === 'upcoming'; }));
    return upcoming.length ? upcoming[0].id : null;
  }

  function renderCurrentAndUpcoming() {
    var upcoming = sortByTravelDate(KLC.getState().trips.filter(function (t) { return t.status === 'upcoming'; }));
    if (currentTripWrap) {
      currentTripWrap.innerHTML = upcoming.length ? passCardHTML(upcoming[0])
        : '<div class="widget empty-state"><i class="bi bi-suitcase-lg"></i>No trips yet — <a href="plan-trip.html" style="color:var(--link);font-weight:700;">plan your first one</a>.</div>';
    }
    if (upcomingWrap) {
      var rest = upcoming.slice(1);
      var html = rest.map(upcomingRowHTML).join('');
      html += '<div class="place-row"><div class="pr-body" style="text-align:center;width:100%;"><a href="plan-trip.html" class="btn-klc btn-klc-outline btn-klc-sm"><i class="bi bi-plus-lg"></i> Add Trip</a></div></div>';
      upcomingWrap.innerHTML = html;
    }
    if (itineraryTripsWrap) {
      if (pageTripFilter) {
        var viewingTrip = KLC.getTrip(pageTripFilter);
        itineraryTripsWrap.innerHTML = viewingTrip ? passCardHTML(viewingTrip)
          : '<div class="widget empty-state"><i class="bi bi-suitcase-lg"></i>That trip couldn\'t be found.</div>';
      } else {
        itineraryTripsWrap.innerHTML = upcoming.length ? upcoming.map(passCardHTML).join('') :
          '<div class="widget empty-state"><i class="bi bi-suitcase-lg"></i>No upcoming trips — <a href="plan-trip.html" style="color:var(--link);font-weight:700;">plan one</a> and we\'ll build your itinerary automatically.</div>';
      }
    }
  }

  var currentTripsTab = 'today';
  function renderTripsTab(tab) {
    if (!tripsListWrap) return;
    currentTripsTab = tab;
    var all = KLC.getState().trips;
    var todayISO = KLC.todayISO();
    var filtered;
    if (tab === 'today') {
      filtered = all.filter(function (t) { return t.status === 'upcoming' && t.travelDate === todayISO; });
    } else if (tab === 'upcoming') {
      filtered = all.filter(function (t) { return t.status === 'upcoming' && t.travelDate !== todayISO && (!t.travelDate || t.travelDate >= todayISO); });
    } else { // past
      filtered = all.filter(function (t) { return t.status === 'completed' || t.status === 'cancelled' || (t.travelDate && t.travelDate < todayISO); });
    }
    var emptyLabel = tab === 'today' ? 'nothing scheduled for today' : (tab + ' trips yet');
    tripsListWrap.innerHTML = filtered.length
      ? filtered.map(passCardHTML).join('')
      : '<div class="empty-state"><i class="bi bi-suitcase-lg"></i>No ' + emptyLabel + '.' + (tab !== 'past' ? ' <a href="plan-trip.html" style="color:var(--link);font-weight:700;">Plan a trip</a>.' : '') + '</div>';
  }

  safeInit('trip-filter-context', function () {
    // Only itinerary.html shows a single trip's day-by-day plan; every
    // other page (dashboard preview, Explore/Dining quick-add) treats the
    // soonest upcoming trip as the default. Must run before 'packing' and
    // 'trips' below, since both depend on pageTripFilter being resolved.
    if (!document.querySelector('[data-itinerary-full]')) return;
    var tripParam = new URLSearchParams(window.location.search).get('trip');
    pageTripFilter = tripParam || getDefaultTripId();
  });

  /* ==========================================================================
     Packing list — one per trip (each trip has its own checklist)
     ========================================================================== */
  function resolvePackingTripId() {
    return pageTripFilter || getDefaultTripId();
  }
  function renderPackingList(container) {
    var tripId = resolvePackingTripId();
    var addBtn = container.querySelector('[data-add-item-toggle]');
    if (!tripId) {
      container.querySelector('.pack-groups').innerHTML = '<div class="empty-state"><i class="bi bi-suitcase"></i>Book a trip first — each trip gets its own packing list.</div>';
      if (addBtn) addBtn.style.display = 'none';
      updatePackingProgress(container);
      return;
    }
    if (addBtn) addBtn.style.display = '';
    container.setAttribute('data-packing-trip-id', tripId);
    var items = KLC.getPackingForTrip(tripId);
    var groups = {}; var order = [];
    items.forEach(function (it) {
      if (!groups[it.group]) { groups[it.group] = []; order.push(it.group); }
      groups[it.group].push(it);
    });
    var html = '';
    order.forEach(function (g) {
      html += '<div class="pack-group"><h6>' + esc(g) + '</h6>';
      groups[g].forEach(function (it) {
        html += '<label class="pack-item' + (it.checked ? ' checked' : '') + '" data-item-id="' + esc(it.id) + '">' +
          '<input type="checkbox" ' + (it.checked ? 'checked' : '') + '><span>' + esc(it.text) + '</span>' +
          '<button type="button" class="pack-remove" data-remove-id="' + esc(it.id) + '" aria-label="Remove ' + esc(it.text) + '"><i class="bi bi-x-lg"></i></button></label>';
      });
      html += '</div>';
    });
    if (!items.length) html = '<div class="empty-state"><i class="bi bi-bag"></i>No items yet — add your first one below.</div>';
    container.querySelector('.pack-groups').innerHTML = html;
    updatePackingProgress(container);
  }
  function updatePackingProgress(container) {
    // Count directly from the DOM (not the cached KLC state) so this is
    // always instantly correct, even while a save to the server is still
    // in flight — reading from state here caused it to lag one click behind.
    var checkboxes = container.querySelectorAll('.pack-groups input[type="checkbox"]');
    var total = checkboxes.length;
    var checked = container.querySelectorAll('.pack-groups input[type="checkbox"]:checked').length;
    var pct = total ? Math.round((checked / total) * 100) : 0;
    var bar = container.querySelector('[data-pack-progress]');
    var count = container.querySelector('[data-pack-count]');
    if (bar) bar.style.width = pct + '%';
    if (count) count.textContent = total ? (checked + '/' + total + ' packed') : '';
  }
  safeInit('packing', function () {
    document.querySelectorAll('[data-packing-list]').forEach(function (container) {
      renderPackingList(container);

      container.addEventListener('change', async function (e) {
        if (!e.target.matches('input[type="checkbox"]')) return;
        var tripId = container.getAttribute('data-packing-trip-id');
        if (!tripId) return;
        var row = e.target.closest('.pack-item');
        var id = row.getAttribute('data-item-id');
        row.classList.toggle('checked', e.target.checked); // optimistic
        updatePackingProgress(container);
        try { await KLC.togglePacking(tripId, id, e.target.checked); }
        catch (err) { klcToast('Could not save that change.', 'bi-exclamation-circle'); }
      });

      container.addEventListener('click', async function (e) {
        var removeBtn = e.target.closest('.pack-remove');
        if (!removeBtn) return;
        // The button sits inside the item's <label>. Without this, clicking X also
        // "clicks" the label's checkbox, firing a bogus check/uncheck request for
        // an item that's being deleted.
        e.preventDefault();
        var tripId = container.getAttribute('data-packing-trip-id');
        if (!tripId) return;
        var id = removeBtn.getAttribute('data-remove-id');
        try {
          await KLC.removePackingItem(tripId, id);
          renderPackingList(container);
          klcToast('Item removed from packing list', 'bi-trash');
        } catch (err) { klcToast('Could not remove that item.', 'bi-exclamation-circle'); }
      });

      var addBtn = container.querySelector('[data-add-item-toggle]');
      var addForm = container.querySelector('.add-item-form');
      if (addBtn && addForm) {
        addBtn.addEventListener('click', function () {
          addForm.classList.toggle('show');
          if (addForm.classList.contains('show')) addForm.querySelector('input').focus();
        });
        addForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          var tripId = container.getAttribute('data-packing-trip-id');
          if (!tripId) return;
          var input = addForm.querySelector('input');
          var text = input.value.trim();
          if (!text) return;
          try {
            await KLC.addPackingItem(tripId, text, 'My Items');
            input.value = '';
            addForm.classList.remove('show');
            renderPackingList(container);
            klcToast('"' + text + '" added to your packing list', 'bi-check-circle');
          } catch (err) { klcToast('Could not add that item.', 'bi-exclamation-circle'); }
        });
      }
    });
  });

  safeInit('trips', function () {
    currentTripWrap = document.querySelector('[data-current-trip]');
    upcomingWrap = document.querySelector('[data-upcoming-trips]');
    itineraryTripsWrap = document.querySelector('[data-itinerary-trips]');
    if (currentTripWrap || upcomingWrap || itineraryTripsWrap) renderCurrentAndUpcoming();

    tripsListWrap = document.querySelector('[data-trips-list]');
    if (tripsListWrap) {
      var defaultChip = document.querySelector('.filter-row .filter-chip[data-trip-tab].active');
      renderTripsTab(defaultChip ? defaultChip.getAttribute('data-trip-tab') : 'today');
      document.querySelectorAll('.filter-row .filter-chip[data-trip-tab]').forEach(function (chip) {
        chip.addEventListener('click', function () {
          document.querySelectorAll('.filter-row .filter-chip[data-trip-tab]').forEach(function (c) { c.classList.remove('active'); });
          chip.classList.add('active');
          renderTripsTab(chip.getAttribute('data-trip-tab'));
        });
      });
    }
  });

  safeInit('complete-trip', function () {
    document.body.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-complete-trip]');
      if (!btn) return;
      btn.disabled = true;
      try {
        await KLC.completeTrip(btn.getAttribute('data-complete-trip'));
        klcToast('Trip marked as completed 🎉', 'bi-check-circle');
        renderCurrentAndUpcoming();
        if (tripsListWrap) renderTripsTab(currentTripsTab);
        refreshAlerts();
      } catch (err) { btn.disabled = false; klcToast(err.message || 'Could not update that trip.', 'bi-exclamation-circle'); }
    });
  });

  /* ---------- Cancel a trip (replaces the old "coming soon" placeholder) ---------- */
  safeInit('cancel-trip', function () {
    document.body.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-cancel-trip]');
      if (!btn) return;
      var trip = KLC.getTrip(btn.getAttribute('data-cancel-trip'));
      var label = trip ? (trip.from + ' → ' + trip.to + ' (' + trip.dateLabel + ')') : 'this trip';
      if (!window.confirm('Cancel ' + label + '?\n\nIts suggested itinerary will be removed and the 500 points earned for booking it will be taken back. This can\'t be undone.')) return;
      btn.disabled = true;
      try {
        var result = await KLC.cancelTrip(btn.getAttribute('data-cancel-trip'));
        renderPoints();
        renderCurrentAndUpcoming();
        if (tripsListWrap) renderTripsTab(currentTripsTab);
        refreshItineraryViews();
        refreshAlerts();
        klcToast('Trip cancelled (−' + result.pointsRevoked + ' pts)', 'bi-x-circle');
      } catch (err) { btn.disabled = false; klcToast(err.message || 'Could not cancel that trip.', 'bi-exclamation-circle'); }
    });
  });

  safeInit('receipt-modal', function () {
    var receiptModalEl = document.getElementById('receiptModal');
    if (!receiptModalEl || !window.bootstrap) return;
    var receiptModal = new bootstrap.Modal(receiptModalEl);
    document.body.addEventListener('click', function (e) {
      var trigger = e.target.closest('[data-receipt-trigger]');
      if (!trigger) return;
      var trip = KLC.getTrip(trigger.getAttribute('data-receipt-trigger'));
      if (!trip) return;
      receiptModalEl.querySelector('.rm-booking').textContent = trip.bookingId;
      receiptModalEl.querySelector('.rm-route').textContent = trip.from + ' → ' + trip.to + ' · ' + trip.dateLabel + ' · ' + (trip.passengersLabel || (trip.passengers ? trip.passengers + ' Adult(s)' : '1 Adult'));
      receiptModalEl.querySelector('.rm-transport').textContent = KLC.formatWon(trip.transportation);
      receiptModalEl.querySelector('.rm-fee').textContent = KLC.formatWon(trip.serviceFee);
      receiptModalEl.querySelector('.rm-total').textContent = KLC.formatWon(trip.total);
      receiptModal.show();
    });
  });

  /* ---------- Select a transportation result on Plan a Trip -> add trip ---------- */
  safeInit('plan-trip-search', function () {
    var searchForm = document.getElementById('routeSearchForm');
    if (!searchForm) return; // Plan a Trip page only

    // The passengers dropdown value ('1'..'4' adults, or '1c' = 1 adult + 1 child)
    function paxSplit(value) {
      return value === '1c' ? { adults: 1, children: 1 } : { adults: parseInt(value, 10) || 1, children: 0 };
    }

    // You can't book a date in the past.
    var dateInput = document.getElementById('tripDate');
    if (dateInput) dateInput.setAttribute('min', KLC.todayISO());

    function routeCardHTML(route, idx) {
      return (
        '<div class="pass-card reveal in" data-result-mode="' + esc(route.mode) + '" data-original-order="' + idx + '">' +
          '<div class="notch left"></div><div class="notch right"></div>' +
          '<div class="pc-head"><span><i class="bi ' + esc(route.modeIcon) + '"></i> ' + esc(route.modeLabel) + '</span><span class="badge-status">' + esc(route.badge) + '</span></div>' +
          '<div class="pc-body"><div class="pc-route">' +
            '<div class="pc-city"><b>' + esc(route.depart) + '</b><span>' + esc(route.fromStation) + '</span></div>' +
            '<div class="pc-path"><i class="bi ' + esc(route.modeIcon).replace('-fill', '') + '"></i></div>' +
            '<div class="pc-city"><b>' + esc(route.arrive) + '</b><span>' + esc(route.toStation) + '</span></div>' +
          '</div></div>' +
          '<div class="pc-info">' +
            '<div><span>Duration</span><b>' + esc(route.duration) + '</b></div>' +
            '<div><span>Class</span><b>' + esc(route.seatClass) + '</b></div>' +
            '<div><span>Seats Left</span><b>' + esc(route.seatsLeft) + '</b></div>' +
          '</div>' +
          '<div class="pc-foot">' +
            '<div class="pc-price">' + KLC.formatWon(route.price) + '<small>per adult</small></div>' +
            // Only the route's identity is sent when booking; the server looks up the real price itself.
            '<button type="button" class="btn-klc btn-klc-primary btn-klc-sm" data-select-route ' +
              'data-route-mode="' + esc(route.mode) + '" data-depart="' + esc(route.depart) + '">Select</button>' +
          '</div>' +
        '</div>'
      );
    }

    var resultsList = document.querySelector('[data-results-list]');
    var resultsSection = document.getElementById('resultsSection');
    var emptyState = document.getElementById('emptyResultsState');
    var errEl = document.getElementById('routeSearchError');
    var lastSearch = null;

    function minutesDuration(card) {
      var text = card.querySelector('.pc-info div b').textContent;
      var h = /(\d+)h/.exec(text); var m = /(\d+)m/.exec(text);
      return (h ? parseInt(h[1], 10) * 60 : 0) + (m ? parseInt(m[1], 10) : 0);
    }
    function priceOf(card) { return parseInt(card.querySelector('.pc-price').firstChild.textContent.replace(/[^\d]/g, ''), 10) || 0; }
    function departMinutes(card) {
      var text = card.querySelectorAll('.pc-city b')[0].textContent.trim();
      var parts = text.split(':');
      return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
    }
    function sortResults(mode) {
      var cards = Array.prototype.slice.call(resultsList.querySelectorAll('.pass-card'));
      var sorted;
      if (mode === 'recommended') sorted = cards.slice().sort(function (a, b) { return a.getAttribute('data-original-order') - b.getAttribute('data-original-order'); });
      else if (mode === 'fastest' || mode === 'duration') sorted = cards.slice().sort(function (a, b) { return minutesDuration(a) - minutesDuration(b); });
      else if (mode === 'cheapest' || mode === 'price') sorted = cards.slice().sort(function (a, b) { return priceOf(a) - priceOf(b); });
      else if (mode === 'earliest') sorted = cards.slice().sort(function (a, b) { return departMinutes(a) - departMinutes(b); });
      else sorted = cards;
      sorted.forEach(function (card) { resultsList.appendChild(card); });
    }

    document.querySelectorAll('.filter-row .filter-chip[data-sort]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        document.querySelectorAll('.filter-row .filter-chip[data-sort]').forEach(function (c) { c.classList.remove('active'); });
        chip.classList.add('active');
        sortResults(chip.getAttribute('data-sort'));
        var sel = document.querySelector('.sort-select');
        if (sel) sel.value = 'recommended';
      });
    });
    var sortSelect = document.querySelector('.sort-select');
    if (sortSelect) sortSelect.addEventListener('change', function () {
      sortResults(sortSelect.value);
      document.querySelectorAll('.filter-row .filter-chip[data-sort]').forEach(function (c) { c.classList.remove('active'); });
    });

    var swapBtn = document.querySelector('.swap-btn');
    if (swapBtn) {
      swapBtn.addEventListener('click', function () {
        var from = document.getElementById('fromCity');
        var to = document.getElementById('toCity');
        var tmp = from.value; from.value = to.value; to.value = tmp;
      });
    }

    searchForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      errEl.style.display = 'none';
      var from = document.getElementById('fromCity').value;
      var to = document.getElementById('toCity').value;
      var date = document.getElementById('tripDate').value;
      var passengers = document.getElementById('paxSelect').value;
      if (from === to) {
        errEl.textContent = 'Please choose two different cities.';
        errEl.style.display = 'block';
        return;
      }
      if (!date) {
        errEl.textContent = 'Please choose a travel date.';
        errEl.style.display = 'block';
        return;
      }
      if (date < KLC.todayISO()) {
        errEl.textContent = 'That date is in the past. Please choose today or a later date.';
        errEl.style.display = 'block';
        return;
      }
      var submitBtn = searchForm.querySelector('button[type=submit]');
      submitBtn.disabled = true;
      try {
        var routes = await KLC.getRoutes(from, to);
        lastSearch = { from: from, to: to, date: date, passengers: passengers };
        document.getElementById('resultsHeading').textContent = from + ' → ' + to;
        resultsList.innerHTML = routes.map(routeCardHTML).join('');
        resultsSection.style.display = '';
        emptyState.style.display = 'none';
        document.querySelectorAll('.mode-tabs .mode-tab').forEach(function (t) { t.classList.remove('active'); });
        document.querySelector('.mode-tabs .mode-tab[data-mode="all"]').classList.add('active');
        var activeChip = document.querySelector('.filter-row .filter-chip[data-sort].active');
        sortResults(activeChip ? activeChip.getAttribute('data-sort') : 'fastest');
      } catch (err) {
        errEl.textContent = err.message || 'No routes found for that pair.';
        errEl.style.display = 'block';
        resultsSection.style.display = 'none';
        emptyState.style.display = '';
      } finally {
        submitBtn.disabled = false;
      }
    });

    resultsList.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-select-route]');
      if (!btn || !lastSearch) return;
      var pax = paxSplit(lastSearch.passengers);
      // Price, times, stations and the date label are all decided by the server.
      var trip = {
        from: lastSearch.from, to: lastSearch.to, travelDate: lastSearch.date,
        routeMode: btn.getAttribute('data-route-mode'), depart: btn.getAttribute('data-depart'),
        adults: pax.adults, children: pax.children
      };
      btn.disabled = true; btn.textContent = 'Booking…';
      try {
        var result = await KLC.addTrip(trip);
        renderPoints();
        klcToast('Trip booked (+' + result.pointsEarned + ' pts) — building your ' + result.itineraryDays.length + '-day itinerary…', 'bi-ticket-perforated');
        setTimeout(function () { window.location.href = 'itinerary.html?trip=' + encodeURIComponent(result.trip.id); }, 1000);
      } catch (err) {
        klcToast(err.message || 'Could not book that trip. Please try again.', 'bi-exclamation-circle');
        btn.disabled = false; btn.textContent = 'Select';
      }
    });
  });

  /* ==========================================================================
     Itinerary — per-day widgets, per-day add-activity forms, Add Day, and
     the day+time picker modal used from Explore / Dining
     ========================================================================== */
  function timelineItemHTML(item, dayId) {
    return (
      '<div class="t-item" data-activity-id="' + esc(item.id) + '">' +
        '<span class="t-time">' + esc(item.time) + '</span>' +
        '<h5><span>' + esc(item.title) + '</span><button type="button" class="activity-remove" data-remove-activity="' + esc(dayId) + '|' + esc(item.id) + '" aria-label="Remove ' + esc(item.title) + '"><i class="bi bi-x-lg"></i></button></h5>' +
        (item.desc ? '<p>' + esc(item.desc) + '</p>' : '') +
      '</div>'
    );
  }
  function dayWidgetHTML(day) {
    var itemsHtml = day.items.length
      ? day.items.map(function (it) { return timelineItemHTML(it, day.id); }).join('')
      : '<div class="empty-state"><i class="bi bi-calendar"></i>Nothing planned yet for this day.</div>';
    return (
      '<div class="widget reveal in" style="margin-bottom:24px;" data-day-id="' + esc(day.id) + '">' +
        '<div class="widget-head">' +
          '<div><h3>' + esc(day.day) + '</h3>' + (day.date ? '<span style="font-size:.78rem;color:var(--ink-faint);">' + esc(day.date) + '</span>' : '') + '</div>' +
          '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" data-remove-day="' + esc(day.id) + '" title="Remove this day" aria-label="Remove ' + esc(day.day) + '" style="color:var(--danger);border-color:rgba(166,25,46,.3);"><i class="bi bi-trash3"></i></button>' +
        '</div>' +
        '<div class="timeline">' + itemsHtml + '</div>' +
        '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" style="margin-top:16px;" data-add-activity-toggle="' + esc(day.id) + '"><i class="bi bi-plus-lg"></i> Add Activity</button>' +
        '<form class="add-activity-form" data-for="' + esc(day.id) + '">' +
          '<input type="text" name="time" placeholder="10:30 AM" maxlength="20" aria-label="Time">' +
          '<input type="text" name="title" placeholder="Activity name" maxlength="100" aria-label="Activity name" required>' +
          '<button type="submit" class="btn-klc btn-klc-primary btn-klc-sm">Add</button>' +
        '</form>' +
      '</div>'
    );
  }
  var itineraryFullWrap, itineraryPreviewWrap;
  function renderItineraryFull() {
    if (!itineraryFullWrap) return;
    var days = KLC.getItinerary();
    if (pageTripFilter) days = days.filter(function (d) { return d.tripId === pageTripFilter; });
    itineraryFullWrap.innerHTML = days.length ? days.map(dayWidgetHTML).join('')
      : '<div class="widget empty-state"><i class="bi bi-calendar-x"></i>No itinerary yet for this trip — add a day manually below, or book a trip on Plan a Trip and KLC will build one automatically.</div>';
  }
  function renderItineraryPreview() {
    if (!itineraryPreviewWrap) return;
    var defaultTripId = getDefaultTripId();
    var days = KLC.getItinerary().filter(function (d) { return !defaultTripId || d.tripId === defaultTripId; });
    var day0 = days[0];
    if (!day0) { itineraryPreviewWrap.innerHTML = '<div class="empty-state"><i class="bi bi-calendar"></i>Book a trip to get a suggested itinerary.</div>'; return; }
    itineraryPreviewWrap.innerHTML = day0.items.length
      ? day0.items.slice(0, 5).map(function (it) { return timelineItemHTML(it, day0.id); }).join('')
      : '<div class="empty-state"><i class="bi bi-calendar"></i>No activities yet on ' + esc(day0.day) + '.</div>';
  }
  function refreshItineraryViews() { renderItineraryFull(); renderItineraryPreview(); }

  safeInit('itinerary-render', function () {
    itineraryFullWrap = document.querySelector('[data-itinerary-full]');
    itineraryPreviewWrap = document.querySelector('[data-itinerary-preview]');
    refreshItineraryViews();
  });

  safeInit('itinerary-remove-activity', function () {
    document.body.addEventListener('click', async function (e) {
      var rm = e.target.closest('[data-remove-activity]');
      if (!rm) return;
      var parts = rm.getAttribute('data-remove-activity').split('|');
      rm.disabled = true;
      try {
        await KLC.removeActivity(parts[0], parts[1]);
        refreshItineraryViews();
        klcToast('Activity removed from itinerary', 'bi-trash');
      } catch (err) { rm.disabled = false; klcToast(err.message || 'Could not remove that activity.', 'bi-exclamation-circle'); }
    });
  });

  safeInit('itinerary-remove-day', function () {
    document.body.addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-remove-day]');
      if (!btn) return;
      var dayId = btn.getAttribute('data-remove-day');
      var day = KLC.getItinerary().find(function (d) { return d.id === dayId; });
      var label = day ? day.day : 'this day';
      var itemCount = day ? day.items.length : 0;
      var warning = itemCount
        ? 'Remove ' + label + '? This will also remove its ' + itemCount + ' planned ' + (itemCount === 1 ? 'activity' : 'activities') + '.'
        : 'Remove ' + label + '?';
      if (!window.confirm(warning)) return;
      try {
        await KLC.removeDay(dayId);
        refreshItineraryViews();
        klcToast(label + ' removed', 'bi-trash3');
      } catch (err) { klcToast('Could not remove that day.', 'bi-exclamation-circle'); }
    });
  });

  safeInit('itinerary-add-activity-forms', function () {
    document.body.addEventListener('click', function (e) {
      var toggle = e.target.closest('[data-add-activity-toggle]');
      if (!toggle) return;
      var dayId = toggle.getAttribute('data-add-activity-toggle');
      var form = document.querySelector('.add-activity-form[data-for="' + dayId + '"]');
      if (!form) return;
      form.classList.toggle('show');
      if (form.classList.contains('show')) form.querySelector('input[name="title"]').focus();
    });
    document.body.addEventListener('submit', async function (e) {
      var form = e.target.closest('.add-activity-form');
      if (!form) return;
      e.preventDefault();
      var dayId = form.getAttribute('data-for');
      var time = form.querySelector('input[name="time"]').value.trim() || 'Flexible';
      var title = form.querySelector('input[name="title"]').value.trim();
      if (!title) return;
      var submitBtn = form.querySelector('button[type=submit]');
      submitBtn.disabled = true;
      try {
        await KLC.addActivity(dayId, { time: time, title: title });
        refreshItineraryViews();
        klcToast('"' + title + '" added to your itinerary', 'bi-check-circle');
      } catch (err) {
        klcToast(err.message || 'Could not add that activity.', 'bi-exclamation-circle');
        submitBtn.disabled = false;
      }
    });
  });

  safeInit('add-day', function () {
    var addDayBtn = document.getElementById('addDayBtn');
    if (!addDayBtn) return;
    addDayBtn.addEventListener('click', async function () {
      addDayBtn.disabled = true;
      try {
        var result = await KLC.addDay(null, pageTripFilter);
        refreshItineraryViews();
        klcToast(result.day.day + ' added to your itinerary', 'bi-calendar-plus');
      } catch (err) {
        klcToast(err.message || 'Could not add a new day. Please try again.', 'bi-exclamation-circle');
      } finally {
        addDayBtn.disabled = false;
      }
    });
  });

  /* ---------- "Add to Itinerary" day + time picker (Explore, dining) ---------- */
  safeInit('add-to-itinerary-modal', function () {
    var atiModalEl = document.getElementById('addToItineraryModal');
    if (!atiModalEl || !window.bootstrap) return;
    var atiModal = new bootstrap.Modal(atiModalEl);
    var pending = null;
    var selectedDayId = null;

    function dayOptionHTML(d, suggested) {
      var previewItems = d.items.slice(0, 2).map(function (it) { return esc(it.time) + ' ' + esc(it.title); }).join(' · ');
      var more = d.items.length > 2 ? ' +' + (d.items.length - 2) + ' more' : '';
      return (
        '<div class="ati-day-option' + (suggested ? ' is-suggested' : '') + '" data-day-id="' + esc(d.id) + '">' +
          '<div class="ati-day-option-head"><b>' + esc(d.day) + '</b>' + (suggested ? '<span class="ati-suggested-badge">Suggested</span>' : '') + '</div>' +
          '<div class="ati-day-option-sub">' + esc(d.date || 'Date not set') + ' · ' + d.items.length + (d.items.length === 1 ? ' activity planned' : ' activities planned') + '</div>' +
          (previewItems ? '<div class="ati-day-option-preview">' + previewItems + more + '</div>' : '') +
        '</div>'
      );
    }

    function renderDayOptions() {
      var days = KLC.getItinerary();
      var matching = pending.city ? days.filter(function (d) { return d.city === pending.city; }) : [];
      var others = pending.city ? days.filter(function (d) { return d.city !== pending.city; }) : days;
      var html = '';
      if (matching.length) {
        html += '<div class="ati-day-group-label suggested">Suggested — in ' + esc(pending.city) + '</div>';
        html += matching.map(function (d) { return dayOptionHTML(d, true); }).join('');
      }
      if (others.length) {
        if (matching.length) html += '<div class="ati-day-group-label other">Other days</div>';
        html += others.map(function (d) { return dayOptionHTML(d, false); }).join('');
      }
      html += '<div class="ati-day-option ati-day-new" data-day-id="new"><b><i class="bi bi-plus-lg"></i> Add New Day</b></div>';
      atiModalEl.querySelector('#atiDayList').innerHTML = html;

      selectedDayId = (matching[0] && matching[0].id) || (days[0] && days[0].id) || 'new';
      updateSelectionUI();

      var hint = atiModalEl.querySelector('.ati-hint');
      if (pending.city && matching.length) {
        hint.textContent = 'Days in ' + pending.city + ' are suggested first since that\'s likely near this place.';
        hint.style.display = '';
      } else if (pending.city && !matching.length) {
        hint.textContent = 'None of your planned days are in ' + pending.city + ' yet — pick a day or start a new one.';
        hint.style.display = '';
      } else {
        hint.style.display = 'none';
      }
    }

    function updateSelectionUI() {
      atiModalEl.querySelectorAll('.ati-day-option').forEach(function (el) {
        el.classList.toggle('selected', el.getAttribute('data-day-id') === selectedDayId);
      });
    }

    atiModalEl.querySelector('#atiDayList').addEventListener('click', function (e) {
      var opt = e.target.closest('.ati-day-option');
      if (!opt) return;
      selectedDayId = opt.getAttribute('data-day-id');
      updateSelectionUI();
    });

    document.body.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-add-activity]');
      if (!btn) return;
      pending = {
        title: btn.getAttribute('data-add-activity'),
        source: btn.getAttribute('data-add-source') || 'Explore',
        city: btn.getAttribute('data-place-city') || null
      };
      atiModalEl.querySelector('.ati-place-name').textContent = pending.title;
      renderDayOptions();
      atiModalEl.querySelector('#atiTime').value = '';
      atiModal.show();
    });

    atiModalEl.querySelector('#atiConfirm').addEventListener('click', async function () {
      if (!pending || !selectedDayId) return;
      var confirmBtn = atiModalEl.querySelector('#atiConfirm');
      confirmBtn.disabled = true;
      try {
        var dayId = selectedDayId;
        var dayLabel = null;
        if (dayId === 'new') {
          var assocTripId = pageTripFilter || getDefaultTripId();
          var dayResult = await KLC.addDay(null, assocTripId);
          dayId = dayResult.day.id;
          dayLabel = dayResult.day.day;
        } else {
          dayLabel = (KLC.getItinerary().find(function (d) { return d.id === dayId; }) || {}).day;
        }
        var time = atiModalEl.querySelector('#atiTime').value.trim() || 'Flexible';
        var result = await KLC.addActivity(dayId, { time: time, title: pending.title, source: pending.source }); // server decides if it earns points
        refreshItineraryViews();
        renderPoints();
        var msg = pending.title + ' added to ' + (dayLabel || 'your itinerary');
        if (result.pointsEarned) msg += ' (+' + result.pointsEarned + ' pts)';
        klcToast(msg, 'bi-check-circle');
        atiModal.hide();
        pending = null;
      } catch (err) {
        klcToast(err.message || 'Could not add that to your itinerary.', 'bi-exclamation-circle');
      } finally {
        confirmBtn.disabled = false;
      }
    });
  });

  /* ---------- Simple "add" confirmations that don't touch the itinerary ---------- */
  safeInit('add-toast', function () {
    document.querySelectorAll('[data-add-toast]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        klcToast(btn.getAttribute('data-add-toast'), 'bi-check-circle');
      });
    });
  });

  /* ==========================================================================
     Search (client-side index; no server call)
     ========================================================================== */
  safeInit('search', function () {
    var searchInput = document.querySelector('[data-search-input]');
    var searchPanel = document.querySelector('[data-search-results]');
    if (!searchInput || !searchPanel) return;
    function renderResults(query) {
      var results = KLC.search(query);
      if (!query.trim()) { searchPanel.classList.remove('show'); return; }
      searchPanel.innerHTML = results.length
        ? results.map(function (r) {
            return '<a class="search-result-item" href="' + esc(r.href) + '"><div class="sri-icon"><i class="bi ' + esc(r.icon) + '"></i></div>' +
              '<div class="sri-body"><b>' + esc(r.label) + '</b><span>' + esc(r.sub) + '</span></div></a>';
          }).join('')
        : '<div class="search-empty">No matches for "' + esc(query) + '"</div>';
      searchPanel.classList.add('show');
    }
    searchInput.addEventListener('input', function () { renderResults(searchInput.value); });
    searchInput.addEventListener('focus', function () { if (searchInput.value.trim()) renderResults(searchInput.value); });
    document.addEventListener('click', function (e) {
      if (!searchPanel.contains(e.target) && e.target !== searchInput) searchPanel.classList.remove('show');
    });
    var form = searchInput.closest('form');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var results = KLC.search(searchInput.value);
      if (results.length) window.location.href = results[0].href;
      else klcToast('No results for "' + searchInput.value + '"', 'bi-search');
    });
  });

  /* ---------- Explore: auto-open destination modal from ?dest= ---------- */
  safeInit('dest-query-param', function () {
    var destParam = new URLSearchParams(window.location.search).get('dest');
    if (!destParam) return;
    var matchCard = Array.prototype.find.call(document.querySelectorAll('[data-destination]'), function (c) {
      return c.getAttribute('data-destination') === destParam; // compared, never concatenated into a selector
    });
    if (matchCard) setTimeout(function () { matchCard.click(); }, 300);
  });

  /* ---------- Plan-trip: mode tabs + sorting ---------- */
  safeInit('mode-tabs', function () {
    document.querySelectorAll('.mode-tabs').forEach(function (group) {
      group.querySelectorAll('.mode-tab').forEach(function (tab) {
        tab.addEventListener('click', function () {
          group.querySelectorAll('.mode-tab').forEach(function (t) { t.classList.remove('active'); });
          tab.classList.add('active');
          var mode = tab.getAttribute('data-mode');
          document.querySelectorAll('[data-result-mode]').forEach(function (card) {
            card.style.display = (mode === 'all' || card.getAttribute('data-result-mode') === mode) ? '' : 'none';
          });
        });
      });
    });
  });

  safeInit('plan-trip-sort', function () { /* superseded by plan-trip-search, kept as no-op for safety */ });

  /* ---------- Destination modal (Explore) ---------- */
  safeInit('dest-modal', function () {
    var destModal = document.getElementById('destModal');
    if (!destModal || !window.bootstrap) return;
    var modalInstance = new bootstrap.Modal(destModal);
    var data = window.KLC_DESTINATIONS || {};
    document.querySelectorAll('[data-destination]').forEach(function (card) {
      card.addEventListener('click', function () {
        var key = card.getAttribute('data-destination');
        var d = data[key];
        if (!d) return;
        destModal.querySelector('.dm-hero').style.backgroundImage = 'url("' + encodeURI(d.hero) + '")';
        destModal.querySelector('.dm-title').textContent = d.name;
        destModal.querySelector('.dm-sub').textContent = d.tagline;
        var placesEl = destModal.querySelector('.dm-places');
        placesEl.innerHTML = '';
        d.places.forEach(function (p) {
          var row = document.createElement('div');
          row.className = 'place-row';
          row.innerHTML =
            '<div class="pr-img" style="background-image:url(&quot;' + esc(encodeURI(p.img)) + '&quot;)"></div>' +
            '<div class="pr-body"><h5>' + esc(p.name) + '</h5>' +
            '<div class="pr-meta"><span><i class="bi bi-geo-alt"></i> ' + esc(p.loc) + '</span>' +
            '<span class="stars">' + '★'.repeat(p.rating) + '☆'.repeat(5 - p.rating) + '</span>' +
            '<span>' + esc(p.price) + '</span></div></div>' +
            '<button type="button" class="btn-klc btn-klc-outline btn-klc-sm" data-add-activity="' + esc(p.name) + '" data-add-source="Explore" data-place-city="' + esc(d.name) + '">Add</button>';
          placesEl.appendChild(row);
        });
        modalInstance.show();
      });
    });
  });

  /* ---------- Profile: edit modal + sign out ---------- */
  safeInit('edit-profile', function () {
    var editBtns = document.querySelectorAll('[data-edit-profile]');
    var editModalEl = document.getElementById('editProfileModal');
    if (!editBtns.length || !editModalEl || !window.bootstrap) return;
    var editModal = new bootstrap.Modal(editModalEl);
    editBtns.forEach(function (editBtn) {
      editBtn.addEventListener('click', function (e) {
        e.preventDefault();
        var u = KLC.getState().profile;
        editModalEl.querySelector('#editName').value = u.name;
        editModalEl.querySelector('#editEmail').value = u.email;
        editModal.show();
      });
    });
    editModalEl.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var name = editModalEl.querySelector('#editName').value.trim();
      var email = editModalEl.querySelector('#editEmail').value.trim();
      if (!name || !email) return;
      try {
        await KLC.updateUser({ name: name, email: email });
        renderUser();
        editModal.hide();
        klcToast('Profile updated', 'bi-check-circle');
      } catch (err) { klcToast(err.message || 'Could not save your changes.', 'bi-exclamation-circle'); }
    });
  });

  safeInit('sign-out', function () {
    var link = document.getElementById('signOutLink');
    if (!link) return;
    link.addEventListener('click', async function (e) {
      e.preventDefault();
      await KLC.logOut();
      window.location.href = 'login.html';
    });
  });

  /* ---------- Notifications offcanvas ---------- */
  safeInit('notifications', function () {
    document.querySelectorAll('[data-mark-read]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.notif-item').forEach(function (n) { n.classList.remove('unread'); });
        var dot = document.querySelector('.icon-btn .dot');
        if (dot) dot.remove();
        klcToast('All notifications marked as read', 'bi-check2-all');
      });
    });
  });

  /* ==========================================================================
     Weather — real forecast for the trip's destination (server fetches Open-Meteo).
     Replaces the hardcoded "27° Partly Cloudy" card. If the forecast can't be
     loaded it says so, rather than showing made-up numbers.
     ========================================================================== */
  function weatherCity() {
    var tripId = pageTripFilter || getDefaultTripId();
    var trip = tripId ? KLC.getTrip(tripId) : null;
    return (trip && trip.to) || 'Seoul';
  }
  function renderWeather(el, w, compact) {
    var html =
      '<div class="weather-main">' +
        '<div class="weather-temp">' + esc(w.current.temp) + '°</div>' +
        '<div class="weather-loc"><span>' + esc(w.city) + ' Today</span><b><i class="bi ' + esc(w.current.icon) + '"></i> ' + esc(w.current.label) + '</b></div>' +
      '</div>' +
      '<div class="weather-sub">' +
        (compact ? '' : '<span><i class="bi bi-thermometer-half"></i> Feels ' + esc(w.current.feelsLike) + '°C</span>') +
        '<span><i class="bi bi-droplet"></i> Humidity ' + esc(w.current.humidity) + '%</span>' +
        '<span><i class="bi bi-cloud-rain"></i> Rain ' + esc(w.daily[0] ? w.daily[0].rainChance : 0) + '%</span>' +
      '</div>';
    if (!compact && w.daily.length) {
      html += '<div class="weather-forecast">' + w.daily.map(function (d) {
        return '<div>' + esc(d.label) + '<b>' + esc(d.max) + '°</b></div>';
      }).join('') + '</div>';
    }
    el.innerHTML = html;
  }
  safeInit('weather', function () {
    var el = document.querySelector('[data-weather]');
    if (!el) return;
    var compact = el.getAttribute('data-weather') === 'compact';
    el.innerHTML = '<div class="weather-main"><div class="weather-loc"><span>Weather</span><b>Loading forecast…</b></div></div>';
    KLC.getWeather(weatherCity()).then(function (w) { renderWeather(el, w, compact); })
      .catch(function () {
        el.innerHTML = '<div class="weather-main"><div class="weather-loc"><span>' + esc(weatherCity()) + '</span><b>Weather unavailable right now</b></div></div>';
      });
  });

  /* ==========================================================================
     Travel alerts — built from the traveler's real upcoming bookings
     ========================================================================== */
  function daysUntil(isoDate) {
    var a = new Date(isoDate + 'T00:00:00').getTime();
    var b = new Date(KLC.todayISO() + 'T00:00:00').getTime();
    return Math.round((a - b) / 86400000);
  }
  function refreshAlerts() {
    var wrap = document.querySelector('[data-travel-alerts]');
    if (!wrap) return;
    var soon = sortByTravelDate(KLC.getState().trips.filter(function (t) {
      return t.status === 'upcoming' && t.travelDate && daysUntil(t.travelDate) >= 0 && daysUntil(t.travelDate) <= 7;
    }));
    if (!soon.length) {
      wrap.innerHTML = '<div class="alert-item warn"><div class="ai-icon"><i class="bi bi-alarm"></i></div><div><h5>Nothing departing this week</h5><p>Reminders for trips leaving in the next 7 days will show up here.</p></div></div>';
      return;
    }
    wrap.innerHTML = soon.map(function (t) {
      var n = daysUntil(t.travelDate);
      var when = n === 0 ? 'today' : (n === 1 ? 'tomorrow' : 'in ' + n + ' days');
      return '<div class="alert-item warn"><div class="ai-icon"><i class="bi bi-alarm"></i></div><div>' +
        '<h5>' + esc(t.from) + ' → ' + esc(t.to) + ' departs ' + when + '</h5>' +
        '<p>' + esc(t.mode) + ' · ' + esc(t.depart) + ' from ' + esc(t.fromCode || t.from) + ' · Booking ' + esc(t.bookingId) + '</p></div></div>';
    }).join('');
  }
  safeInit('travel-alerts', refreshAlerts);

  /* ==========================================================================
     Profile — preferences shown are derived from the traveler's actual trips
     ========================================================================== */
  safeInit('profile-prefs', function () {
    var wrap = document.querySelector('[data-travel-prefs]');
    if (!wrap) return;
    var trips = KLC.getState().trips.filter(function (t) { return t.status !== 'cancelled'; });
    if (!trips.length) {
      wrap.innerHTML = '<p style="font-size:.85rem;margin:0;">Book a trip and the destinations and transportation you use will show up here.</p>';
      return;
    }
    var dests = []; var modes = []; var modeIcons = {};
    trips.forEach(function (t) {
      if (dests.indexOf(t.to) === -1) dests.push(t.to);
      if (modes.indexOf(t.mode) === -1) { modes.push(t.mode); modeIcons[t.mode] = t.modeIcon; }
    });
    wrap.innerHTML =
      '<p style="font-size:.85rem;margin-bottom:10px;">Destinations you\'ve booked</p><div>' +
      dests.map(function (d) { return '<span class="pref-tag"><i class="bi bi-geo-alt-fill"></i> ' + esc(d) + '</span>'; }).join('') + '</div>' +
      '<p style="font-size:.85rem;margin:18px 0 10px;">Transportation you\'ve used</p><div>' +
      modes.map(function (m) { return '<span class="pref-tag"><i class="bi ' + esc(String(modeIcons[m]).replace('-fill', '')) + '"></i> ' + esc(m) + '</span>'; }).join('') + '</div>';
  });


});
