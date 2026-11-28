/* ==========================================================================
   KLC — itinerary-templates.js
   Canned 3-day suggested itineraries per destination, used to auto-generate
   a starting itinerary the moment a traveler books transportation to that
   city. The traveler can keep, edit, or remove any of it afterward.
   ========================================================================== */

const { isISODate, formatISODate } = require('./validate');

const TEMPLATES = {
  Seoul: [
    [
      { time: '09:00 AM', title: 'Breakfast — Cafe in Myeongdong', desc: 'Coffee and pastries a short walk from the hotel.' },
      { time: '10:30 AM', title: 'N Seoul Tower', desc: 'Cable car up Namsan for panoramic skyline views.' },
      { time: '01:00 PM', title: 'Lunch near Namsan', desc: 'Local favorite — reservations recommended.' },
      { time: '03:00 PM', title: 'Myeongdong Shopping Street', desc: 'Skincare, street snacks, and souvenirs.' },
      { time: '07:00 PM', title: 'Dinner — Korean BBQ', desc: 'Table for one, walk-ins usually fine on weeknights.' }
    ],
    [
      { time: '08:30 AM', title: 'Gyeongbokgung Palace', desc: 'Catch the changing-of-the-guard ceremony at 10:00 AM.' },
      { time: '12:00 PM', title: 'Bukchon Hanok Village', desc: 'Wander the traditional hanok alleys — bring a camera.' },
      { time: '02:30 PM', title: 'Insadong', desc: 'Tea houses, galleries, and antique shops.' },
      { time: '04:30 PM', title: 'Hongdae', desc: 'Street performers, cafes, and indie shopping.' },
      { time: '07:30 PM', title: 'Dinner — Gwangjang Market', desc: 'Tteokbokki, gimbap, bindaetteok.' }
    ],
    [
      { time: '09:00 AM', title: 'Dongdaemun Design Plaza', desc: 'Futuristic architecture, markets nearby.' },
      { time: '12:30 PM', title: 'Han River Picnic', desc: 'Relax at Banpo or Yeouido Park.' },
      { time: '03:00 PM', title: 'Free time / packing', desc: 'Last-minute souvenirs before your next leg.' },
      { time: '07:00 PM', title: 'Farewell Dinner', desc: 'Wrap up the Seoul portion of your trip.' }
    ]
  ],
  Busan: [
    [
      { time: '09:00 AM', title: 'Haeundae Beach', desc: "Busan's most famous stretch of sand." },
      { time: '12:00 PM', title: 'Lunch — Haeundae Market', desc: 'Fresh seafood stalls right off the beach.' },
      { time: '02:30 PM', title: 'Gwangalli Beach', desc: 'Views of Gwangan Bridge, lively café strip.' },
      { time: '07:00 PM', title: 'Dinner & Night Views', desc: 'Waterfront dinner with the bridge lit up.' }
    ],
    [
      { time: '09:00 AM', title: 'Gamcheon Culture Village', desc: 'Colorful hillside houses, murals, small galleries.' },
      { time: '01:00 PM', title: 'Jagalchi Market', desc: "Korea's largest seafood market — lunch straight off the boats." },
      { time: '03:30 PM', title: 'Busan Tower & Yongdusan Park', desc: 'Short climb, sweeping harbor views.' },
      { time: '07:00 PM', title: 'Dinner — BIFF Square', desc: 'Street food alley near the old film festival square.' }
    ],
    [
      { time: '08:30 AM', title: 'Haedong Yonggungsa Temple', desc: 'A rare seaside Buddhist temple — go early to beat crowds.' },
      { time: '12:00 PM', title: 'Songdo Beach & Cable Car', desc: 'Sea-view cable car ride across the bay.' },
      { time: '04:00 PM', title: 'Free time / shopping', desc: 'Centum City or Nampo-dong.' },
      { time: '07:00 PM', title: 'Farewell Dinner', desc: 'Wrap up the Busan portion of your trip.' }
    ]
  ],
  Jeju: [
    [
      { time: '09:00 AM', title: 'Seongsan Ilchulbong', desc: 'Sunrise Peak — the classic Jeju sunrise climb.' },
      { time: '01:00 PM', title: 'Lunch — Black Pork Street', desc: 'Jeju is famous for its black pork BBQ.' },
      { time: '03:30 PM', title: 'Hyeopjae Beach', desc: 'Turquoise water, white sand, easy to relax at.' },
      { time: '07:00 PM', title: 'Dinner near the coast', desc: 'Fresh seafood, ocean views.' }
    ],
    [
      { time: '08:30 AM', title: 'Hallasan National Park', desc: "South Korea's tallest peak — pick a trail matching your pace." },
      { time: '02:00 PM', title: 'Manjanggul Cave', desc: 'One of the longest lava tubes in the world.' },
      { time: '05:00 PM', title: 'Free time / rest', desc: 'Recover from the hike before dinner.' },
      { time: '07:30 PM', title: 'Dinner — Jeju Noodles', desc: "Try the island's take on noodle soup." }
    ],
    [
      { time: '09:30 AM', title: 'Udo Island Day Trip', desc: 'Short ferry ride, rent a bike or scooter to explore.' },
      { time: '02:00 PM', title: 'Jeju Folk Village', desc: 'Traditional island architecture and crafts.' },
      { time: '06:30 PM', title: 'Farewell Dinner', desc: 'Wrap up the Jeju portion of your trip.' }
    ]
  ],
  Gyeongju: [
    [
      { time: '09:00 AM', title: 'Bulguksa Temple', desc: 'UNESCO World Heritage temple, arrive early for fewer crowds.' },
      { time: '12:30 PM', title: 'Lunch near Bulguksa', desc: 'Local temple-style set meals nearby.' },
      { time: '02:30 PM', title: 'Seokguram Grotto', desc: 'A short uphill ride from Bulguksa, stone Buddha statue.' },
      { time: '07:00 PM', title: 'Dinner in downtown Gyeongju', desc: 'Casual local restaurants near the station.' }
    ],
    [
      { time: '09:00 AM', title: 'Daereungwon Tomb Complex', desc: 'Royal burial mounds you can walk right through.' },
      { time: '11:30 AM', title: 'Cheomseongdae Observatory', desc: 'One of the oldest surviving observatories in East Asia.' },
      { time: '02:00 PM', title: 'Donggung Palace & Wolji Pond', desc: 'Stunning at golden hour — worth a return visit at night.' },
      { time: '07:30 PM', title: 'Night visit — Wolji Pond', desc: 'The reflected palace lights are a Gyeongju signature.' }
    ],
    [
      { time: '09:30 AM', title: 'Gyeongju National Museum', desc: 'Silla-dynasty artifacts, including the Emille Bell.' },
      { time: '01:00 PM', title: 'Hwangnidan-gil Street', desc: 'Cafes and boutiques in renovated hanok buildings.' },
      { time: '06:30 PM', title: 'Farewell Dinner', desc: 'Wrap up the Gyeongju portion of your trip.' }
    ]
  ],
  _default: [
    [
      { time: '09:00 AM', title: 'Breakfast & orientation', desc: 'Get your bearings before heading out.' },
      { time: '11:00 AM', title: 'Explore downtown', desc: 'Walk the main district and get a feel for the city.' },
      { time: '07:00 PM', title: 'Dinner', desc: 'Try a local specialty near where you\'re staying.' }
    ],
    [
      { time: '09:00 AM', title: 'Top local landmark', desc: 'Check Explore Korea for recommended sights here.' },
      { time: '02:00 PM', title: 'Local market or shopping street', desc: 'Good for souvenirs and street food.' },
      { time: '07:00 PM', title: 'Dinner', desc: 'Ask your accommodation for a nearby favorite.' }
    ],
    [
      { time: '10:00 AM', title: 'Free time / rest', desc: 'Leave room to wander without a fixed plan.' },
      { time: '06:30 PM', title: 'Farewell dinner', desc: 'Wrap up this leg of your trip.' }
    ]
  ]
};

function generateItineraryDays(city, tripId, newId, startDateISO) {
  const template = TEMPLATES[city] || TEMPLATES._default;
  // startDateISO is validated by the caller (strict YYYY-MM-DD). Dates are
  // formatted from the ISO string directly so the result never depends on the
  // server's time zone, and an unusable value can no longer produce
  // "Invalid Date" labels.
  const hasDate = typeof startDateISO === 'string' && isISODate(startDateISO);
  return template.map((dayItems, i) => {
    return {
      id: newId('d'),
      tripId: tripId,
      city: city,
      day: city + ' \u2014 Day ' + (i + 1),
      date: hasDate ? formatISODate(startDateISO, i) : null,
      items: dayItems.map(function (it) {
        return { id: newId('i'), time: it.time, title: it.title, desc: it.desc };
      })
    };
  });
}

module.exports = { generateItineraryDays, TEMPLATES };
