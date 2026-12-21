# Architecture

```
 business website                     this deployment (Cloudflare Pages)
 ┌──────────────────┐   GET config     ┌───────────────────────────────────────────┐
 │ <script w.js>    │ ───────────────► │ functions/api/[[path]].ts                  │
 │ booking dialog   │   GET slots      │   └─ server/router.ts ── one table of routes│
 │ (shadow DOM)     │   POST booking   │        ├─ public.ts  config, slots, book,   │
 └──────────────────┘ ───────────────► │        │             customer view/cancel  │
                                       │        ├─ admin.ts   login, sessions, list,│
 owner's phone                         │        │             status, notes, settings│
 ┌──────────────────┐  cookie session  │        └─ ics.ts     calendar feed          │
 │ /admin panel     │ ───────────────► │                                            │
 └──────────────────┘                  │ D1 (SQLite): tenants, users, sessions,     │
 Google Calendar  ── GET secret .ics ► │              bookings, rl                  │
                                       └───────────────────────────────────────────┘
```

## Files

| Path | What it is |
| --- | --- |
| `shared/slots.ts` | Opening hours → bookable times, time zones, dates. Used by the server (to enforce) and the widget (to show) |
| `shared/format.ts` | Spanish dates and the WhatsApp/SMS messages |
| `server/router.ts` | Every `/api` route, error handling, schema and demo bootstrap |
| `server/public.ts` | Customer API and CORS |
| `server/admin.ts` | Owner API: login, sessions, bookings, settings, calendar link |
| `server/bookings.ts` | Booking validation and the capacity rule |
| `server/tenant.ts` | Loading a business; daily retention sweep and demo reset |
| `server/config.ts` | Per-business config: validation, public view, what owners may edit |
| `server/password.ts` | PBKDF2 hashing and password rules |
| `server/ics.ts` | RFC 5545 feed |
| `server/util.ts` | JSON responses, body parsing, hashing, tokens, rate limits, phone/text cleaning |
| `src/widget.ts` | Embeddable booking dialog, built to a single classic script `dist/w.js` |
| `src/admin.ts` | Owner panel |
| `src/booking.ts` | Customer "my booking" page |
| `scripts/new-tenant.mjs` | Prints the SQL that adds a business and its owner |
| `test/` | API and unit tests on real SQLite (`node:sqlite`) |

## Data

- **tenants**: slug, name, JSON config (validated by `configProblems`), allowed website origins, hash of the calendar token, demo flag, last sweep time.
- **users**: one or more owners per business. `must_change` forces a new password on first login. `fails` / `locked_until` for lockout.
- **sessions**: SHA-256 of the cookie token, user, business, created, last seen.
- **bookings**: date and time are business-local (`YYYY-MM-DD`, `HH:MM`) plus duration in minutes. Status is `pending | confirmed | rejected | cancelled | noshow`. `token_hash` is the customer link (null for phone bookings).
- **rl**: fixed-window counters keyed by purpose + HMAC(IP) or business id. Expired rows are swept.

No migrations system yet: the schema is `CREATE TABLE IF NOT EXISTS`. A future column change needs an `ALTER TABLE` step added to `server/schema.ts` and run once in the D1 console.

## Rules worth knowing

- **Times are local.** A business has a time zone (Europe/Madrid by default). The server computes "now" in that zone for notice periods and "today". The feed converts to UTC with `toUtc`, which handles summer time.
- **Ranges past midnight** (`20:00-00:30`) are cut at 24:00 for that day.
- **Capacity.** Tables: sum of people in bookings that overlap the new one's time span. Appointments: number of overlapping appointments. It's conservative (it sums every overlapping booking, not the true peak), which never overbooks. 0 = no limit. Phone bookings made by the owner skip the check on purpose.
- **Online bookings must match a real slot**: the server recomputes the list and rejects anything else (wrong time, closed day, too soon, too far ahead).
- **Daily housekeeping** runs on the first request of the day for each business, claimed with a conditional `UPDATE` so it runs once: retention delete, and for the demo, a full reset to seed data.
- **Owners can edit** hours, closed days, capacity, party max, notice, days ahead and auto-confirm. Everything else (name, phone, services, zones, privacy URL, retention, origins) is set by the developer with the tenant script, so a stolen owner session can't point the privacy link or phone number somewhere else.

## Threat model, briefly

| Attacker | Mitigation |
| --- | --- |
| Bot spamming bookings | Honeypot, consent flag, per-IP/hour, per-business/day, max 3 active per phone, optional Turnstile, real-slot check |
| Guessing owner passwords | PBKDF2, per-IP failure limit, account lockout, minimum length and weak-password list, forced first change |
| Stolen session cookie | `HttpOnly` (no JS access), `Secure`, `SameSite=Strict`, idle and absolute expiry, logout deletes it server-side |
| Cross-site request from another site | `SameSite=Strict` + exact `Origin` match on all writes and on login |
| Owner of business A poking at business B | All admin queries include `tenant_id = session.tenant_id`; 404 otherwise |
| Someone with a customer link | Sees that one booking, no phone number, can only cancel it |
| Database dump | No raw tokens or IPs stored; passwords hashed; bookings expire |
| XSS through names/notes | Text nodes only, no `innerHTML`; strict CSP without inline scripts |

Out of scope: a compromised Cloudflare account, a compromised owner phone, and denial of service beyond what rate limits and Cloudflare absorb.
