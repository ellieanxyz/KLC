/* ==========================================================================
   KLC — places.js
   The places a traveler can add to an itinerary from Explore / Dining, with
   which reward source each belongs to. The SERVER decides whether adding a
   place earns points — the old version trusted a free-text field sent by the
   browser, so anyone could claim points by typing the right word.

   Keep in sync with explore.html / dashboard.html / js/data.js
   (tests/api.test.js fails if a button in the HTML is missing from here).
   ========================================================================== */

const EXPLORE = [
  'Gyeongbokgung Palace', 'N Seoul Tower', 'Myeongdong', 'Bukchon Hanok Village', 'Hongdae', 'Dongdaemun',
  'Haeundae Beach', 'Gamcheon Culture Village', 'Gwangalli Beach', 'Jagalchi Market',
  'Seongsan Ilchulbong', 'Hallasan National Park', 'Hyeopjae Beach', 'Manjanggul Cave',
  'Bulguksa Temple', 'Cheomseongdae Observatory', 'Donggung Palace & Wolji Pond', 'Daereungwon Tomb Complex'
];

const DINING = [
  'Korean BBQ House', 'Gwangjang Market', 'Myeongdong Street Food', 'Insadong Tea House',
  'BIFF Square Street Food', 'Black Pork Street', 'Hwangnidan-gil Cafes'
];

const POINTS = { Explore: 150, Dining: 100 };

const CATALOG = {};
EXPLORE.forEach(function (n) { CATALOG['Explore|' + n.toLowerCase()] = true; });
DINING.forEach(function (n) { CATALOG['Dining|' + n.toLowerCase()] = true; });

function placeKey(source, title) {
  return source + '|' + String(title).trim().toLowerCase();
}

/** Points for adding `title` from `source`, or 0 if it isn't a real catalog place. */
function pointsFor(source, title) {
  if (!POINTS[source]) return 0;
  return CATALOG[placeKey(source, title)] ? POINTS[source] : 0;
}

module.exports = { EXPLORE, DINING, POINTS, placeKey, pointsFor };
