// Customer-facing API: business config, free times, new bookings, and the
// private link where a customer checks or cancels their booking.
import { localNow, slotsFor, toMinutes, toUtc, isDate } from '../shared/slots';
import { parseOrigins, publicConfig, SLUG } from './config';
import { ACTIVE, dayLoad, hasRoom, parseBooking, roomSql, BOOKING_COLS, type BookingRow } from './bookings';
import { LIMITS, type Env } from './env';
import { tenantById, tenantBySlug, type Tenant } from './tenant';
import { atLimit, BOOKING_ID, clientTag, fail, json, overLimit, randomToken, readBody, safeEqual, sha256Hex, TOKEN, type Json } from './util';

/** CORS headers for the business's own websites (and this deployment). Empty when the origin isn't allowed. */
export function corsFor(request: Request, t: Tenant | null): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (!origin || !t) return {};
  const self = new URL(request.url).origin;
  if (origin !== self && !parseOrigins(t.row).includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
}

function originAllowed(request: Request, t: Tenant): boolean {
  const origin = request.headers.get('Origin');
  return origin === null || Object.keys(corsFor(request, t)).length > 0;
}

async function load(env: Env, slug: string, now: number): Promise<Tenant | null> {
  return SLUG.test(slug) ? tenantBySlug(env, slug, now) : null;
}

/** OPTIONS preflight for the public tenant endpoints. */
export async function preflight(request: Request, env: Env, slug: string, now: number): Promise<Response> {
  const t = await load(env, slug, now);
  const cors = corsFor(request, t);
  if (!cors['Access-Control-Allow-Origin']) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' },
  });
}

/** GET /api/t/:slug */
export async function getConfig(request: Request, env: Env, slug: string, now: number): Promise<Response> {
  const t = await load(env, slug, now);
  if (!t) return fail(404, 'not_found');
  return json(200, publicConfig(t.row, t.cfg, env.TURNSTILE_SITE_KEY ?? null), { ...corsFor(request, t), 'Cache-Control': 'public, max-age=60' });
}

/** GET /api/t/:slug/slots?date=YYYY-MM-DD&party=N&service=... -> free start times */
export async function getSlots(request: Request, env: Env, slug: string, now: number): Promise<Response> {
  const t = await load(env, slug, now);
  if (!t) return fail(404, 'not_found');
  const cors = corsFor(request, t);
  const q = new URL(request.url).searchParams;
  const date = q.get('date');
  const party = Number(q.get('party') ?? '1');
  const service = q.get('service');
  if (!isDate(date) || !Number.isInteger(party) || party < 1 || party > t.cfg.partyMax) return json(400, { error: 'bad_request' }, cors);
  let dur = t.cfg.dur;
  if (t.cfg.services.length) {
    const s = t.cfg.services.find((x) => x.n === service);
    if (!s) return json(400, { error: 'bad_request' }, cors);
    dur = s.dur;
  }
  const all = slotsFor(t.cfg, date, dur, t.today);
  const busy = all.length && t.cfg.capacity ? await dayLoad(env, t.row.id, date) : [];
  const slots = all.filter((s) => hasRoom(t.cfg, busy, toMinutes(s), dur, party));
  return json(200, { date, slots }, cors);
}

async function turnstileOk(env: Env, token: unknown, request: Request): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return false;
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const v = (await r.json()) as { success?: boolean };
    return v.success === true;
  } catch {
    return false;
  }
}

/** POST /api/t/:slug/bookings */
export async function createBooking(request: Request, env: Env, slug: string, now: number): Promise<Response> {
  const t = await load(env, slug, now);
  if (!t) return fail(404, 'not_found');
  const cors = corsFor(request, t);
  const err = (status: number, error: string, extra: Json = {}) => json(status, { error, ...extra }, cors);
  if (!originAllowed(request, t)) return err(403, 'bad_origin');
  const body = await readBody(request);
  if (!body) return err(400, 'bad_request');

  // Bots fill every field; people never see this one.
  if (body.website !== undefined && body.website !== '') return err(400, 'bad_request');
  if (body.consent !== true) return err(400, 'consent');

  const tag = await clientTag(request, env);
  if (await atLimit(env, `book:t:${t.row.id}`, LIMITS.bookPerTenantDay, 86_400, now)) return err(429, 'busy');
  if (await overLimit(env, `book:ip:${tag}`, LIMITS.bookPerIpHour, 3600, now)) return err(429, 'rate_limited');
  if (t.cfg.turnstile && env.TURNSTILE_SECRET && !(await turnstileOk(env, body.turnstile, request))) return err(400, 'captcha');

  const input = parseBooking(body, t.cfg);
  if ('bad' in input) return err(400, 'invalid', { field: input.bad });

  // The time must be one the business really offers on that day (hours, notice, closed days).
  const today = localNow(t.cfg.tz, new Date(now * 1000));
  if (!slotsFor(t.cfg, input.date, input.dur, today).includes(input.time)) return err(409, 'slot_unavailable');

  const id = randomToken(12);
  const token = randomToken(32);
  const status = t.cfg.autoConfirm ? 'confirmed' : 'pending';
  const start = toMinutes(input.time);
  const places = t.cfg.kind === 'mesa' ? input.party : 1;
  // Capacity is checked inside the INSERT so two customers can't take the last place at once.
  const res = await env.DB.prepare(
    `INSERT INTO bookings (id, tenant_id, date, time, dur, party, name, phone, zone, service, chips, extras, notes, owner_note, status, source, token_hash, created, updated)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, '', ?14, 'web', ?15, ?16, ?16
     WHERE ${roomSql(t.cfg.kind, { t: 2, d: 3, s: 17, e: 18, load: 19, cap: 20 })}
       AND (SELECT COUNT(*) FROM bookings WHERE tenant_id = ?2 AND phone = ?8 AND status IN ('pending', 'confirmed') AND date >= ?22) < ?21`,
  )
    .bind(
      id,
      t.row.id,
      input.date,
      input.time,
      input.dur,
      input.party,
      input.name,
      input.phone,
      input.zone,
      input.service,
      JSON.stringify(input.chips),
      JSON.stringify(input.extras),
      input.notes,
      status,
      await sha256Hex(token),
      now,
      start,
      start + input.dur,
      places,
      t.cfg.capacity,
      LIMITS.activePerPhone,
      today.date,
    )
    .run();
  if ((res.meta.changes ?? 0) === 0) {
    // Tell the two reasons apart only after the atomic insert failed.
    const active = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM bookings WHERE tenant_id = ?1 AND phone = ?2 AND status IN ('pending', 'confirmed') AND date >= ?3`,
    ).bind(t.row.id, input.phone, today.date).first<{ n: number }>();
    return (active?.n ?? 0) >= LIMITS.activePerPhone ? err(429, 'too_many_active') : err(409, 'full');
  }
  // Only real bookings count against the business's daily quota.
  await overLimit(env, `book:t:${t.row.id}`, LIMITS.bookPerTenantDay, 86_400, now);
  return json(201, { id, token, status, date: input.date, time: input.time, party: input.party, dur: input.dur }, cors);
}

async function byToken(request: Request, env: Env, id: string, now: number): Promise<{ row: BookingRow & { tenant_id: number }; t: Tenant } | Response> {
  const tag = await clientTag(request, env);
  if (await atLimit(env, `badtok:${tag}`, LIMITS.badTokenPerIpHour, 3600, now)) return fail(429, 'rate_limited');
  const body = await readBody(request);
  const token = body?.token;
  const row = BOOKING_ID.test(id)
    ? await env.DB.prepare(`SELECT ${BOOKING_COLS}, tenant_id, token_hash FROM bookings WHERE id = ?1`).bind(id).first<BookingRow & { tenant_id: number; token_hash: string | null }>()
    : null;
  const ok = row !== null && row.token_hash !== null && typeof token === 'string' && TOKEN.test(token) && safeEqual(await sha256Hex(token), row.token_hash);
  if (!ok || !row) {
    await overLimit(env, `badtok:${tag}`, LIMITS.badTokenPerIpHour, 3600, now);
    return fail(404, 'not_found');
  }
  const t = await tenantById(env, row.tenant_id, now);
  if (!t) return fail(404, 'not_found');
  return { row, t };
}

function customerView(row: BookingRow, t: Tenant, now: number) {
  const startsAt = Math.floor(toUtc(row.date, row.time, t.cfg.tz).getTime() / 1000);
  return {
    id: row.id,
    business: { name: t.row.name, phone: t.cfg.phone, whatsapp: t.cfg.whatsapp, address: t.cfg.address, tz: t.cfg.tz, kind: t.cfg.kind },
    date: row.date,
    time: row.time,
    dur: row.dur,
    party: row.party,
    name: row.name,
    zone: row.zone,
    service: row.service,
    status: row.status,
    canCancel: ACTIVE.includes(row.status) && startsAt > now,
  };
}

/** POST /api/b/:id  { token } -> the customer's booking */
export async function viewBooking(request: Request, env: Env, id: string, now: number): Promise<Response> {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return fail(403, 'bad_origin');
  const r = await byToken(request, env, id, now);
  if (r instanceof Response) return r;
  return json(200, customerView(r.row, r.t, now));
}

/** POST /api/b/:id/cancel  { token } */
export async function cancelBooking(request: Request, env: Env, id: string, now: number): Promise<Response> {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return fail(403, 'bad_origin');
  const r = await byToken(request, env, id, now);
  if (r instanceof Response) return r;
  const view = customerView(r.row, r.t, now);
  if (!view.canCancel) return fail(409, 'cannot_cancel');
  await env.DB.prepare(`UPDATE bookings SET status = 'cancelled', updated = ?1 WHERE id = ?2 AND status IN ('pending', 'confirmed')`).bind(now, id).run();
  return json(200, { ...view, status: 'cancelled', canCancel: false });
}
