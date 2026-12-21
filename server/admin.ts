// Owner panel API: login, sessions, the booking list and its actions,
// settings, and the calendar feed link.
import { addDays, daysBetween, isDate } from '../shared/slots';
import { configProblems, OWNER_EDITABLE, publicConfig, SLUG, type TenantConfig } from './config';
import { BOOKING_COLS, parseBooking, STATUSES, toOwnerView, type BookingRow, type Status } from './bookings';
import { LIMITS, type Env } from './env';
import { DUMMY_HASH, hashPassword, passwordProblem, verifyPassword } from './password';
import { tenantById, tenantBySlug, type Tenant } from './tenant';
import { atLimit, BOOKING_ID, clientTag, cleanText, fail, json, overLimit, randomToken, readBody, sameOrigin, sha256Hex, TOKEN } from './util';

export const COOKIE = '__Host-rsv';

interface UserRow {
  id: number;
  tenant_id: number;
  username: string;
  pw: string;
  must_change: number;
  fails: number;
  locked_until: number;
}

export interface Ctx {
  user: UserRow;
  t: Tenant;
  sessionHash: string;
}

function cookieValue(request: Request): string | null {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

const setCookie = (token: string, maxAge: number) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

/** Loads the signed-in owner from the session cookie, or a 401 response. */
export async function session(request: Request, env: Env, now: number, opts: { allowMustChange?: boolean } = {}): Promise<Ctx | Response> {
  const token = cookieValue(request);
  if (!token || !TOKEN.test(token)) return fail(401, 'signed_out');
  const hash = await sha256Hex(token);
  const s = await env.DB.prepare('SELECT user_id, tenant_id, created, seen FROM sessions WHERE hash = ?1').bind(hash).first<{ user_id: number; tenant_id: number; created: number; seen: number }>();
  if (!s || s.created < now - LIMITS.sessionSeconds || s.seen < now - LIMITS.idleSeconds) {
    if (s) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?1').bind(hash).run();
    return fail(401, 'signed_out');
  }
  const user = await env.DB.prepare('SELECT id, tenant_id, username, pw, must_change, fails, locked_until FROM users WHERE id = ?1').bind(s.user_id).first<UserRow>();
  const t = user ? await tenantById(env, user.tenant_id, now) : null;
  if (!user || !t || user.tenant_id !== s.tenant_id) return fail(401, 'signed_out');
  if (user.must_change === 1 && !opts.allowMustChange) return fail(403, 'must_change_password');
  if (s.seen < now - 300) await env.DB.prepare('UPDATE sessions SET seen = ?1 WHERE hash = ?2').bind(now, hash).run();
  return { user, t, sessionHash: hash };
}

/** State-changing admin calls: same origin, signed in, and a per-session write budget. */
async function writer(request: Request, env: Env, now: number, opts: { allowMustChange?: boolean } = {}): Promise<Ctx | Response> {
  if (!sameOrigin(request)) return fail(403, 'bad_origin');
  const ctx = await session(request, env, now, opts);
  if (ctx instanceof Response) return ctx;
  if (await overLimit(env, `aw:${ctx.sessionHash.slice(0, 24)}`, LIMITS.adminWritesPerMinute, 60, now)) return fail(429, 'rate_limited');
  return ctx;
}

/** POST /api/admin/login  { business, username, password } */
export async function login(request: Request, env: Env, now: number): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, 'bad_origin');
  const body = await readBody(request);
  const { business, username, password } = body ?? {};
  if (typeof business !== 'string' || typeof username !== 'string' || typeof password !== 'string' || password.length > 128 || username.length > 40) {
    return fail(400, 'bad_request');
  }
  const tag = await clientTag(request, env);
  if (await atLimit(env, `login:${tag}`, LIMITS.loginPerIp15, 900, now)) return fail(429, 'rate_limited');

  const slug = business.trim().toLowerCase();
  const t = SLUG.test(slug) ? await tenantBySlug(env, slug, now) : null;
  const user = t
    ? await env.DB.prepare('SELECT id, tenant_id, username, pw, must_change, fails, locked_until FROM users WHERE tenant_id = ?1 AND username = ?2')
        .bind(t.row.id, username.trim().toLowerCase())
        .first<UserRow>()
    : null;

  // Same work whether or not the user exists or is locked, and the same answer,
  // so neither timing nor status reveals which usernames exist.
  const ok = await verifyPassword(password, user?.pw ?? DUMMY_HASH);
  const locked = !!user && user.locked_until > now;
  if (!user || !ok || locked) {
    await overLimit(env, `login:${tag}`, LIMITS.loginPerIp15, 900, now);
    if (user && !locked) {
      // Atomic, so parallel attempts can't get more tries than lockAfter.
      await env.DB.prepare(
        `UPDATE users SET
           locked_until = CASE WHEN fails + 1 >= ?1 THEN ?2 ELSE locked_until END,
           fails = CASE WHEN fails + 1 >= ?1 THEN 0 ELSE fails + 1 END
         WHERE id = ?3`,
      ).bind(LIMITS.lockAfter, now + LIMITS.lockSeconds, user.id).run();
    }
    return fail(401, 'bad_credentials');
  }

  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET fails = 0, locked_until = 0 WHERE id = ?1').bind(user.id),
    env.DB.prepare('INSERT INTO sessions (hash, user_id, tenant_id, created, seen) VALUES (?1, ?2, ?3, ?4, ?4)').bind(await sha256Hex(token), user.id, user.tenant_id, now),
    // Keep the 10 newest sessions per user. The demo account is shared, so it keeps more.
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE user_id = ?1 ORDER BY created DESC LIMIT ?2)').bind(
      user.id,
      t!.row.demo ? 500 : 10,
    ),
  ]);
  return json(200, { ok: true, mustChange: user.must_change === 1 }, { 'Set-Cookie': setCookie(token, LIMITS.sessionSeconds) });
}

/** POST /api/admin/logout */
export async function logout(request: Request, env: Env): Promise<Response> {
  if (!sameOrigin(request)) return fail(403, 'bad_origin');
  const token = cookieValue(request);
  if (token && TOKEN.test(token)) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?1').bind(await sha256Hex(token)).run();
  return json(200, { ok: true }, { 'Set-Cookie': setCookie('', 0) });
}

/** GET /api/admin/me */
export async function me(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await session(request, env, now, { allowMustChange: true });
  if (ctx instanceof Response) return ctx;
  const { t, user } = ctx;
  return json(200, {
    username: user.username,
    mustChange: user.must_change === 1,
    today: t.today.date,
    business: publicConfig(t.row, t.cfg, null),
    settings: ownerSettings(t.cfg),
    calendar: t.row.ics_hash !== null,
  });
}

/** POST /api/admin/password  { current, next } */
export async function changePassword(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await writer(request, env, now, { allowMustChange: true });
  if (ctx instanceof Response) return ctx;
  if (ctx.t.row.demo) return fail(403, 'demo');
  const body = await readBody(request);
  if (!body || typeof body.current !== 'string' || body.current.length > 128) return fail(400, 'bad_request');
  if (!(await verifyPassword(body.current, ctx.user.pw))) return fail(401, 'bad_credentials');
  const problem = passwordProblem(body.next, ctx.user.username);
  if (problem) return fail(400, problem);
  if (body.next === body.current) return fail(400, 'password_same');
  // Sign out every device, this one included, and give this device a fresh session.
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET pw = ?1, must_change = 0, fails = 0, locked_until = 0 WHERE id = ?2').bind(await hashPassword(body.next as string), ctx.user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(ctx.user.id),
    env.DB.prepare('INSERT INTO sessions (hash, user_id, tenant_id, created, seen) VALUES (?1, ?2, ?3, ?4, ?4)').bind(await sha256Hex(token), ctx.user.id, ctx.user.tenant_id, now),
  ]);
  return json(200, { ok: true }, { 'Set-Cookie': setCookie(token, LIMITS.sessionSeconds) });
}

export const USERNAME = /^[a-z0-9._-]{3,40}$/;

/** POST /api/admin/username {current, username} -> renames the owner's login. */
export async function changeUsername(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  if (ctx.t.row.demo) return fail(403, 'demo');
  const body = await readBody(request);
  if (!body || typeof body.current !== 'string' || body.current.length > 128 || typeof body.username !== 'string') return fail(400, 'bad_request');
  const tag = await clientTag(request, env);
  if (await atLimit(env, `login:${tag}`, LIMITS.loginPerIp15, 900, now)) return fail(429, 'rate_limited');
  if (!(await verifyPassword(body.current, ctx.user.pw))) {
    await overLimit(env, `login:${tag}`, LIMITS.loginPerIp15, 900, now);
    return fail(401, 'bad_credentials');
  }
  const username = body.username.trim().toLowerCase();
  if (!USERNAME.test(username)) return fail(400, 'username_invalid');
  if (username === ctx.user.username) return fail(400, 'username_same');
  const taken = await env.DB.prepare('SELECT 1 FROM users WHERE tenant_id = ?1 AND username = ?2').bind(ctx.user.tenant_id, username).first();
  if (taken) return fail(409, 'username_taken');
  const token = randomToken(32);
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET username = ?1 WHERE id = ?2').bind(username, ctx.user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(ctx.user.id),
      env.DB.prepare('INSERT INTO sessions (hash, user_id, tenant_id, created, seen) VALUES (?1, ?2, ?3, ?4, ?4)').bind(await sha256Hex(token), ctx.user.id, ctx.user.tenant_id, now),
    ]);
  } catch {
    // UNIQUE (tenant_id, username) caught a rename racing this one.
    return fail(409, 'username_taken');
  }
  return json(200, { ok: true, username }, { 'Set-Cookie': setCookie(token, LIMITS.sessionSeconds) });
}

/** GET /api/admin/bookings?from=YYYY-MM-DD&to=YYYY-MM-DD */
export async function listBookings(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await session(request, env, now);
  if (ctx instanceof Response) return ctx;
  const q = new URL(request.url).searchParams;
  const from = q.get('from') ?? ctx.t.today.date;
  const to = q.get('to') ?? from;
  if (!isDate(from) || !isDate(to) || daysBetween(from, to) < 0 || daysBetween(from, to) > LIMITS.maxRangeDays) return fail(400, 'bad_request');
  const rows = await env.DB.prepare(`SELECT ${BOOKING_COLS} FROM bookings WHERE tenant_id = ?1 AND date BETWEEN ?2 AND ?3 ORDER BY date, time, created LIMIT 2000`)
    .bind(ctx.t.row.id, from, to)
    .all<BookingRow>();
  const pending = await env.DB.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE tenant_id = ?1 AND status = 'pending' AND date >= ?2`)
    .bind(ctx.t.row.id, ctx.t.today.date)
    .first<{ n: number }>();
  return json(200, { from, to, bookings: (rows.results ?? []).map(toOwnerView), pendingAhead: pending?.n ?? 0 });
}

/** GET /api/admin/pending -> upcoming bookings waiting for an answer */
export async function listPending(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await session(request, env, now);
  if (ctx instanceof Response) return ctx;
  const rows = await env.DB.prepare(`SELECT ${BOOKING_COLS} FROM bookings WHERE tenant_id = ?1 AND status = 'pending' AND date >= ?2 ORDER BY date, time LIMIT 200`)
    .bind(ctx.t.row.id, ctx.t.today.date)
    .all<BookingRow>();
  return json(200, { bookings: (rows.results ?? []).map(toOwnerView) });
}

/** POST /api/admin/bookings -> booking taken by phone or in person */
export async function addBooking(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  const body = await readBody(request);
  if (!body) return fail(400, 'bad_request');
  const input = parseBooking(body, ctx.t.cfg, true);
  if ('bad' in input) return fail(400, 'invalid', { field: input.bad });
  if (daysBetween(ctx.t.today.date, input.date) < -1 || daysBetween(ctx.t.today.date, input.date) > 366) return fail(400, 'invalid', { field: 'date' });
  const id = randomToken(12);
  await env.DB.prepare(
    `INSERT INTO bookings (id, tenant_id, date, time, dur, party, name, phone, zone, service, chips, extras, notes, owner_note, status, source, token_hash, created, updated)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'confirmed', 'phone', NULL, ?15, ?15)`,
  )
    .bind(id, ctx.t.row.id, input.date, input.time, input.dur, input.party, input.name, input.phone, input.zone, input.service, JSON.stringify(input.chips), JSON.stringify(input.extras), '', input.notes, now)
    .run();
  const row = await env.DB.prepare(`SELECT ${BOOKING_COLS} FROM bookings WHERE id = ?1`).bind(id).first<BookingRow>();
  return json(201, toOwnerView(row!));
}

/** PATCH /api/admin/bookings/:id  { status?, ownerNote? } */
export async function updateBooking(request: Request, env: Env, id: string, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  if (!BOOKING_ID.test(id)) return fail(404, 'not_found');
  const body = await readBody(request);
  if (!body) return fail(400, 'bad_request');
  const status = body.status;
  if (status !== undefined && !STATUSES.includes(status as Status)) return fail(400, 'invalid', { field: 'status' });
  const note = body.ownerNote === undefined ? undefined : cleanText(body.ownerNote, 300);
  if (note === null) return fail(400, 'invalid', { field: 'ownerNote' });
  if (status === undefined && note === undefined) return fail(400, 'bad_request');
  const res = await env.DB.prepare(
    'UPDATE bookings SET status = COALESCE(?1, status), owner_note = COALESCE(?2, owner_note), updated = ?3 WHERE id = ?4 AND tenant_id = ?5',
  )
    .bind(status ?? null, note ?? null, now, id, ctx.t.row.id)
    .run();
  if ((res.meta.changes ?? 0) === 0) return fail(404, 'not_found');
  const row = await env.DB.prepare(`SELECT ${BOOKING_COLS} FROM bookings WHERE id = ?1`).bind(id).first<BookingRow>();
  return json(200, toOwnerView(row!));
}

/** DELETE /api/admin/bookings/:id -> erase for good (a customer's right to erasure) */
export async function deleteBooking(request: Request, env: Env, id: string, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  if (!BOOKING_ID.test(id)) return fail(404, 'not_found');
  const res = await env.DB.prepare('DELETE FROM bookings WHERE id = ?1 AND tenant_id = ?2').bind(id, ctx.t.row.id).run();
  if ((res.meta.changes ?? 0) === 0) return fail(404, 'not_found');
  return json(200, { ok: true });
}

function ownerSettings(cfg: TenantConfig) {
  return Object.fromEntries(OWNER_EDITABLE.map((k) => [k, cfg[k]]));
}

/** PUT /api/admin/settings  { hours?, closed?, partyMax?, capacity?, lead?, ahead?, autoConfirm? } */
export async function putSettings(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  const body = await readBody(request);
  if (!body) return fail(400, 'bad_request');
  const keys = Object.keys(body);
  if (!keys.length || keys.some((k) => !(OWNER_EDITABLE as readonly string[]).includes(k))) return fail(400, 'bad_request');
  const next: TenantConfig = { ...ctx.t.cfg, ...(body as Partial<TenantConfig>) };
  // Past closed days are dropped so the list doesn't grow forever.
  next.closed = Array.isArray(next.closed) ? [...new Set(next.closed)].filter((d) => !isDate(d) || d >= addDays(ctx.t.today.date, -1)).sort() : next.closed;
  const problems = configProblems(next);
  if (problems.length) return fail(400, 'invalid', { field: problems[0] });
  await env.DB.prepare('UPDATE tenants SET config = ?1 WHERE id = ?2').bind(JSON.stringify(next), ctx.t.row.id).run();
  return json(200, { settings: ownerSettings(next) });
}

/** POST /api/admin/calendar  { action: "rotate" | "off" } -> new private feed URL (shown once) */
export async function calendarLink(request: Request, env: Env, now: number): Promise<Response> {
  const ctx = await writer(request, env, now);
  if (ctx instanceof Response) return ctx;
  const body = await readBody(request);
  if (body?.action === 'off') {
    await env.DB.prepare('UPDATE tenants SET ics_hash = NULL WHERE id = ?1').bind(ctx.t.row.id).run();
    return json(200, { ok: true, url: null });
  }
  if (body?.action !== 'rotate') return fail(400, 'bad_request');
  const token = randomToken(32);
  await env.DB.prepare('UPDATE tenants SET ics_hash = ?1 WHERE id = ?2').bind(await sha256Hex(token), ctx.t.row.id).run();
  const origin = new URL(request.url).origin;
  return json(200, { ok: true, url: `${origin}/api/ics/${ctx.t.row.slug}/${token}.ics` });
}
