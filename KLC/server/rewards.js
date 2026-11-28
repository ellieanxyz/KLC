/* ==========================================================================
   KLC — rewards.js
   The reward catalog lives on the server. The browser only says WHICH reward
   it wants; the server decides the price and name. (The old API accepted a
   cost and a label from the browser, so a negative cost *added* points and a
   cost of 0 gave free vouchers.)

   Keep in sync with the data-reward-id buttons in rewards.html.
   ========================================================================== */

const REWARDS = {
  'travel-credit': { label: '\u20A95,000 Travel Credit', cost: 500 },
  'seat-upgrade': { label: 'Seat Upgrade', cost: 800 },
  'dining-voucher': { label: 'Dining Voucher \u20A910,000', cost: 900 }
};

const TIERS = [
  { name: 'Bronze', min: 0 },
  { name: 'Silver', min: 1000 },
  { name: 'Gold', min: 3000 },
  { name: 'Platinum', min: 6000 }
];

function tierFor(points) {
  var t = TIERS[0];
  TIERS.forEach(function (tier) { if (points >= tier.min) t = tier; });
  return t.name;
}

module.exports = { REWARDS, TIERS, tierFor };
