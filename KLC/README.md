# KLC — Korean Lines Corp.

A South Korea travel-planning platform prototype: a real Node.js backend
(accounts, trips, itineraries, packing lists, and rewards points, all
saved to a real database file) plus a front-end that talks to it.

**· Leslie ·**

---

## Running it

The frontend needs the server (sign-up, log-in and saving all go through it), so don't open `index.html` by double-clicking it.

1. Install **Node.js 18 or newer** (`node -v` to check; https://nodejs.org). The weather feature uses Node's built-in `fetch`, which needs 18+.
2. From this folder run:
   ```
   npm start
   ```
   (or `cd server && node server.js`). You should see `KLC server running — open http://localhost:3000`.
3. Open **http://localhost:3000**.

There is **no `npm install` step** and no third-party packages: the server is plain Node.js, and Bootstrap / Bootstrap Icons are bundled in `vendor/` (same versions as before, 5.3.3 / 1.11.3), so the site no longer depends on a CDN. **All destination and place pictures are illustrations stored in `images/places/`** (they used to be hot-linked from loremflickr.com, which returned random, unrelated photos and failed to load on some networks), so they always load, even offline. Only the Google Fonts stylesheet still comes from the internet; the site works without it (fallback fonts).

**To use real photos:** save them in `images/photos/` named exactly like the slot (for example `haeundae-beach-busan.jpg`; `.jpg`, `.jpeg`, `.webp` and `.png` all work), then refresh. The photo automatically replaces that illustration and any slot without a photo keeps its illustration. `npm run photos` shows which slots have photos, and `images/photos/README.md` lists every file name with the page it appears on. Use only photos you have the right to use (your own, or a license such as Wikimedia Commons / Unsplash, crediting where required).

Run the automated tests with `npm test` (API + security regression tests, ~2 seconds, uses a throwaway database).

### Demo account
`demo@klc.com` / `demo1234` has one booked trip. Or register your own; every account's trips, itinerary, packing list and points are private to it.

### Optional settings (environment variables)
| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | Port to listen on |
| `HOST` | 0.0.0.0 | Interface to bind (`127.0.0.1` = this computer only) |
| `KLC_DB_PATH` | `server/db.json` | Where the database file lives |
| `KLC_UPLOADS_DIR` | `uploads/` | Where profile pictures are stored |
| `TRUST_PROXY` | off | Set to `1` only behind a trusted reverse proxy (so rate limiting sees real client IPs) |

---

## What's real here

- **Accounts**: real HTTP sign-up/sign-in. Passwords are hashed with **scrypt** (accounts created with the older SHA-256 hash keep working and are upgraded automatically the next time they sign in). Sessions last 14 days and only a hash of each token is stored.
- **Persistence**: everything is saved to `server/db.json` (atomic writes, so a crash can't corrupt it). Each account's data is isolated.
- **Prices, rewards and points are decided by the server**, never by the browser: booking looks up the real fare from the route table; redeeming takes only a reward id; points are awarded only for real catalog places, once each.
- **Auto-generated itineraries**: booking creates a 3-day plan for the destination (Seoul, Busan, Jeju, Gyeongju have curated plans). Edit freely.
- **Rewards**: booking = 500 pts; adding an Explore place = 150; adding a Dining place = 100 (first time each place only). Cancelling a trip takes its 500 booking points back.
- **Weather**: real forecast for the trip's destination from Open-Meteo (free, no key), fetched and cached by the server. If it can't be reached the card says "Weather unavailable" instead of showing made-up numbers.
- **Travel alerts / profile preferences** are computed from your real bookings.
- **Themes**: Profile → *Appearance* offers Seoul Burgundy (the original), Busan Ocean, Gyeongju Jade, Cherry Blossom, Midnight (dark) and "Match my device". The choice applies instantly, is remembered in the browser and saved to your account, so it follows you to other devices. It is also applied on the login and landing pages (from the browser's memory).
- **Profile picture**: Profile → camera button on your avatar (or *Change Profile Photo*). Pick a JPEG/PNG/WebP/GIF; it is cropped to a centered square, shrunk to 256px in the browser, previewed, then saved. It replaces your initials everywhere. *Remove Profile Photo* goes back to initials. Files live in `uploads/avatars/` (back this folder up together with `server/db.json`).

### Adding your own theme
A theme is only a set of color values. In `css/style.css`, copy one `html[data-theme="..."]` block at the bottom (e.g. Busan), rename it, change the colors; then add its id and name to `THEMES` in `js/theme.js` and to `THEMES` in `server/validate.js`. `npm test` fails if those three places disagree. Keep white text readable on `--burgundy`, `--burgundy-light` and `--red` (aim for 4.5:1 or better).

## Known limitations (be upfront about these in your demo)

- **No payments.** "Total Paid" is a computed price, nothing is charged, so points can be earned by booking repeatedly. A real product needs a payment provider.
- Fares, departure times and **"Seats Left"** come from a fixed demo route table (see `server/route-generator.js`), not live inventory.
- Social sign-in buttons (Google/Facebook/Apple) are not connected; they say so when clicked. Doing it for real needs OAuth credentials from each provider.
- Settings rows marked "isn't part of this prototype yet" (Payment Methods, Language, Currency, Notifications, Privacy) and the footer "About/Careers/Press/..." links are still placeholders.
- No password-reset or email-verification flow (needs an email service).
- Membership tier is based on your *current* points balance, so redeeming a reward can lower your tier. Decide whether you'd rather base it on lifetime points.
- Pages have no HTTPS by themselves. For anything public, put it behind HTTPS (Render/Railway/Caddy/nginx do this) and set `TRUST_PROXY=1`.
- Profile pictures are stored as files with random, unguessable names and are served without a login, so anyone who has the exact link can see that picture. The server only accepts real JPEG/PNG/WebP files (checked by content, not file name) and serves them in a locked-down way.
- `db.json` holds real account data and password hashes. It is in `.gitignore`; don't publish it or commit it to a public repo.

## Security notes

Protections in place: server-side validation of every input; HTML-escaping of everything users type (stored-XSS); a strict Content-Security-Policy (no inline scripts, no third-party scripts); only `css/ js/ images/ vendor/` and the top-level `.html` pages are served (the server folder and database are not downloadable); login/sign-up rate limiting; request size limits; security headers; no secrets in front-end code. CSRF is not applicable because the API uses an `Authorization` header, not cookies. The token lives in `localStorage`, which is why the XSS protections matter.

## Project structure

```
KLC/
├── package.json                 npm start / npm test (no dependencies)
├── server/
│   ├── server.js                HTTP server, routes, static files
│   ├── db.js                    JSON database (atomic writes, safe migration)
│   ├── auth.js                  scrypt, sessions, rate limiter
│   ├── validate.js              Input validation + date helpers
│   ├── rewards.js / places.js   Server-owned reward prices and earnable places
│   ├── weather.js               Open-Meteo client + cache
│   ├── itinerary-templates.js   Per-destination suggested itineraries
│   ├── route-generator.js       Demo transportation options
│   └── db.json                  The database (created automatically)
├── uploads/                     Profile pictures (created automatically, git-ignored)
├── images/places/               Built-in illustrations; images/photos/ = your real photos (override them)
├── tools/photo-slots.js         npm run photos: which slots still use an illustration
├── tests/                       api.test.js (npm test)
├── vendor/                      Bootstrap + Bootstrap Icons (self-hosted)
├── css/style.css   js/{theme,store,main,login,data}.js   images/
└── index, login, dashboard, explore, plan-trip, my-trips, itinerary, rewards, profile .html
```

## API reference

All routes except `/api/health` and `/api/auth/signup|login` need `Authorization: Bearer <token>`.

| Method | Route | What it does |
|---|---|---|
| POST | `/api/auth/signup` | Create an account (password 8–128 chars) |
| POST | `/api/auth/login` | Sign in (rate limited) |
| POST | `/api/auth/logout` | End the session |
| GET / PATCH | `/api/me` | Read / update name, email and theme |
| PUT / DELETE | `/api/me/avatar` | Set `{image: "data:image/...;base64,..."}` (JPEG/PNG/WebP, max 64 KB) / remove the profile picture |
| GET | `/api/routes?from=&to=` | Transportation options |
| GET | `/api/weather?city=` | Forecast for a KLC city |
| POST | `/api/trips` | Book: `{from,to,travelDate,routeMode,depart,adults,children}`; price computed server-side |
| PATCH | `/api/trips/:id/complete` | Mark completed |
| PATCH | `/api/trips/:id/cancel` | Cancel (removes itinerary, revokes booking points) |
| POST / PATCH / DELETE | `/api/trips/:id/packing[/:itemId]` | Packing list (one per trip) |
| POST | `/api/itinerary/days` | Add a day `{tripId}` |
| POST | `/api/itinerary/:dayId/activities` | Add activity `{title,time,source?}` |
| DELETE | `/api/itinerary/:dayId/activities/:id` · `/api/itinerary/days/:dayId` | Remove |
| POST | `/api/rewards/redeem` | `{rewardId}`: `travel-credit`, `seat-upgrade`, `dining-voucher` |

---

*KLC is a fictional travel brand created for a UI/UX design coursework
project and is not an operating transportation company.*
