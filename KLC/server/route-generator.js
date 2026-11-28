/* ==========================================================================
   KLC — route-generator.js
   Produces transportation options between any two of KLC's four cities.
   Route availability mirrors real Korea travel a little: Jeju is an
   island, so it's flight-only; Gyeongju has no commercial airport, so
   it's KTX/Bus-only; Seoul–Busan (the busiest corridor) gets all three.
   ========================================================================== */

const STATIONS = {
  Seoul: { ktx: 'Seoul Stn.', bus: 'Seoul Terminal', flight: 'Seoul Apt.' },
  Busan: { ktx: 'Busan Stn.', bus: 'Busan Terminal', flight: 'Busan Apt.' },
  Jeju: { ktx: 'Jeju Stn.', bus: 'Jeju Terminal', flight: 'Jeju Apt.' },
  Gyeongju: { ktx: 'Gyeongju Stn.', bus: 'Gyeongju Terminal', flight: 'Gyeongju Apt.' }
};

// Keyed by "CityA-CityB" alphabetically sorted — looked up both directions.
const ROUTE_INFO = {
  'Busan-Seoul': {
    ktx: { duration: 135, basePrice: 59800 },
    bus: { duration: 280, basePrice: 28500 },
    flight: { duration: 65, basePrice: 84000 }
  },
  'Gyeongju-Seoul': {
    ktx: { duration: 130, basePrice: 54000 },
    bus: { duration: 240, basePrice: 24000 }
  },
  'Jeju-Seoul': {
    flight: { duration: 75, basePrice: 68000 }
  },
  'Busan-Gyeongju': {
    ktx: { duration: 40, basePrice: 15000 },
    bus: { duration: 70, basePrice: 9000 }
  },
  'Busan-Jeju': {
    flight: { duration: 50, basePrice: 62000 }
  },
  'Gyeongju-Jeju': {
    flight: { duration: 70, basePrice: 72000 }
  }
};

const MODE_META = {
  ktx: { label: 'KTX · High-Speed Rail', icon: 'bi-train-front-fill', class: 'Standard' },
  bus: { label: 'Intercity Bus', icon: 'bi-bus-front-fill', class: 'Premium Seat' },
  flight: { label: 'Domestic Flight', icon: 'bi-airplane-fill', class: 'Economy' }
};

function pairKey(a, b) {
  return [a, b].sort().join('-');
}

function addMinutes(startMin, delta) {
  return (startMin + delta + 1440) % 1440;
}
function formatClock(totalMin) {
  var h = Math.floor(totalMin / 60);
  var m = totalMin % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
function formatDuration(min) {
  var h = Math.floor(min / 60);
  var m = min % 60;
  return h > 0 ? (h + 'h ' + m + 'm') : (m + 'm');
}

// Time-of-day variants per mode: [offsetMinutesFromBase, priceMultiplier, badge, seatsLeft]
const VARIANTS = {
  ktx: [
    [-135, 0.87, 'Off-Peak', 41],
    [0, 1.0, 'Recommended', 18],
    [465, 1.15, 'Evening', 9]
  ],
  bus: [
    [-75, 1.0, 'Budget', 27],
    [960, 1.05, 'Overnight', 14]
  ],
  flight: [
    [0, 1.0, 'Fastest', 6],
    [225, 1.08, 'Afternoon', 12]
  ]
};

function getRoutes(from, to) {
  if (!STATIONS[from] || !STATIONS[to] || from === to) return [];
  var key = pairKey(from, to);
  var info = ROUTE_INFO[key];
  if (!info) return [];

  var baseDepart = 8 * 60 + 40; // 08:40 anchor, matches original demo data
  var results = [];

  Object.keys(info).forEach(function (mode) {
    var meta = MODE_META[mode];
    var routeData = info[mode];
    var variants = VARIANTS[mode];
    variants.forEach(function (v) {
      var depart = addMinutes(baseDepart, v[0]);
      var arrive = addMinutes(depart, routeData.duration);
      var price = Math.round((routeData.basePrice * v[1]) / 100) * 100;
      results.push({
        mode: mode,
        modeLabel: meta.label,
        modeIcon: meta.icon,
        seatClass: v[2] === 'Evening' ? 'First Class' : (v[2] === 'Overnight' ? 'Sleeper' : meta.class),
        badge: v[2],
        depart: formatClock(depart),
        arrive: formatClock(arrive),
        duration: formatDuration(routeData.duration),
        price: price,
        seatsLeft: v[3],
        fromStation: STATIONS[from][mode],
        toStation: STATIONS[to][mode]
      });
    });
  });

  return results;
}

module.exports = { getRoutes };
