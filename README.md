# Reservas

**Table and appointment bookings for small local businesses, on the Cloudflare free tier.**

One deployment serves many businesses. Each one gets a booking form on its own website, a phone-friendly owner panel, and a private Google Calendar feed. No per-booking fees, no Google account access, no third-party trackers.

Live demo: https://reservas-hex.pages.dev/demo/ · Owner panel: https://reservas-hex.pages.dev/admin/?demo=1 (business `demo`, user `demo`, password `demo-reservas`; resets every night)

## What it does

**For customers**
- Pick party size (or service), day and time. Only times inside opening hours, after the notice period and with room left are shown.
- Leave name and phone, tick the privacy box. Get a private link to see or cancel the booking.

**For the owner** (`/admin`)
- Day view and "waiting for you" list. Confirm, reject, cancel, mark no-show, undo.
- One tap after confirming opens WhatsApp or SMS with the message already written. It's sent from the owner's own phone.
- Internal notes, phone bookings, erase a booking for good (right to erasure).
- Closed days, booking hours, capacity, max party size, notice, auto-confirm.
- Google Calendar: a secret, rotatable iCalendar URL of confirmed bookings. Paste it in Google Calendar → "From URL". No OAuth.

**Privacy by default**
- Only what a booking needs: name, phone, date, time, party, optional notes.
- Bookings are deleted automatically 90 days after their date (configurable 30–365 per business).
- Explicit consent checkbox linking to the business's privacy notice. Template in [docs/AVISO-PRIVACIDAD.md](docs/AVISO-PRIVACIDAD.md).

## Add it to a website

```html
<button data-reservar>Reservar mesa</button>
<script src="https://reservas-hex.pages.dev/w.js" data-business="bar-pepe" defer></script>
```

Any element with `data-reservar` opens the form (`data-reservar="arroz"` preselects an extra). `window.Reservas.open()` opens it from code. The form renders in a shadow root, so the site's CSS can't break it. Set `--rsv-accent` on the page to use the brand colour. Details in [docs/INTEGRAR.md](docs/INTEGRAR.md).

## Security

| Area | What's done |
| --- | --- |
| Owner login | PBKDF2-SHA256 (100k, per-user salt), forced change of the first password, 12+ chars, lockout after 8 failures, per-IP limit, same timing for unknown users |
| Sessions | 256-bit random token in a `__Host-` cookie: `HttpOnly; Secure; SameSite=Strict`. Stored only as SHA-256. 4 h idle / 12 h absolute. Password change signs out other devices |
| CSRF | SameSite=Strict plus an exact `Origin` check on every state-changing call |
| Tenant isolation | Every admin query is scoped by the session's business id. Tests try to read, edit and delete another business's bookings |
| Public API | CORS only for each business's listed origins. Honeypot, per-IP (IPv6 /64) and per-business limits, max active bookings per phone, optional Cloudflare Turnstile |
| Overbooking | Capacity is checked inside the `INSERT` so simultaneous requests can't both take the last place |
| Customer links | 96-bit id + 256-bit token in the URL fragment (never logged, never in Referer). Only the hash is stored. Wrong guesses are rate-limited |
| Calendar feed | 256-bit secret, hash stored, rotatable, confirmed bookings only, `noindex` |
| Output | No `innerHTML`: customer text only ever becomes text nodes. Strict CSP (`default-src 'none'`, self only, no inline scripts or styles), `frame-ancestors 'none'` |
| Data | IPs are never stored, only an HMAC with a secret salt; the API refuses to run without the salt |

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full picture and [SECURITY.md](SECURITY.md) to report a problem.

## Run it

```bash
bun install          # or npm install
npm run check        # typecheck + tests + build
npm run dev          # http://127.0.0.1:5299 with an in-memory database
```

Deploy: Cloudflare Pages project with build command `npm run build`, output `dist`, a D1 binding named `DB`, and a secret `RL_SALT` (long random string). Tables are created on the first request. Optional: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET`.

Add a business: write `tenants/<slug>.json` (see the two examples), run `npm run tenant -- tenants/<slug>.json`, paste the SQL into the D1 console, and give the owner the printed first password in person. Step by step in Spanish: [docs/GUIA.md](docs/GUIA.md).

## Stack

TypeScript, Vite, Cloudflare Pages Functions, D1 (SQLite). No runtime dependencies. Tests run the real SQL on `node:sqlite`.

MIT licensed.
