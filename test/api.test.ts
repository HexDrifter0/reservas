import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fakeD1 } from './fakes';
import { ensureSchema, SCHEMA } from '../server/schema';
import { LIMITS } from '../server/env';
import { DEMO_PASSWORD } from '../server/demo';
import { addTenant, call, loginAs, makeEnv, NOW, ORIGIN, TEST_CONFIG, validBooking } from './helpers';

it('schema.sql matches the schema the server creates', async () => {
  const DB = fakeD1();
  await ensureSchema(DB);
  await ensureSchema(DB);
  const sql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  for (const s of SCHEMA) expect(sql).toContain(s);
});

describe('public booking API', () => {
  it('serves the public config without private settings', async () => {
    const env = makeEnv();
    await addTenant(env);
    const r = await call(env, '/api/t/bar-pepe', { origin: 'https://barpepe.es' });
    expect(r.status).toBe(200);
    expect(r.data.name).toBe('Bar Pepe');
    expect(r.data).not.toHaveProperty('retentionDays');
    expect(r.data).not.toHaveProperty('capacity');
    expect(r.data).not.toHaveProperty('autoConfirm');
    expect(r.res.headers.get('Access-Control-Allow-Origin')).toBe('https://barpepe.es');
  });

  it('gives no CORS access to unknown websites and blocks their bookings', async () => {
    const env = makeEnv();
    await addTenant(env);
    const r = await call(env, '/api/t/bar-pepe', { origin: 'https://evil.example' });
    expect(r.res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const pre = await call(env, '/api/t/bar-pepe/bookings', { method: 'OPTIONS', origin: 'https://evil.example' });
    expect(pre.status).toBe(403);
    const ok = await call(env, '/api/t/bar-pepe/bookings', { method: 'OPTIONS', origin: 'https://barpepe.es' });
    expect(ok.status).toBe(204);
    const b = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking(), origin: 'https://evil.example' });
    expect(b.status).toBe(403);
  });

  it('lists only times inside opening hours and after the notice period', async () => {
    const env = makeEnv();
    await addTenant(env);
    // 10:00 now, 60 min notice: lunch from 13:00, last start 14:30 (90 min before 16:00).
    const today = await call(env, '/api/t/bar-pepe/slots?date=2026-12-22&party=2');
    expect(today.data.slots[0]).toBe('13:00');
    expect(today.data.slots).toContain('14:30');
    expect(today.data.slots).not.toContain('15:00');
    expect(today.data.slots).toContain('22:00');
    expect(today.data.slots).not.toContain('22:30');
    // Monday is closed in this config.
    const monday = await call(env, '/api/t/bar-pepe/slots?date=2026-12-28&party=2');
    expect(monday.data.slots).toEqual([]);
    // Past days and beyond the booking window are empty.
    expect((await call(env, '/api/t/bar-pepe/slots?date=2026-12-21&party=2')).data.slots).toEqual([]);
    expect((await call(env, '/api/t/bar-pepe/slots?date=2027-12-22&party=2')).data.slots).toEqual([]);
    // Party above the online maximum is rejected.
    expect((await call(env, '/api/t/bar-pepe/slots?date=2026-12-23&party=9')).status).toBe(400);
  });

  it('creates a pending booking with a private customer link', async () => {
    const env = makeEnv();
    await addTenant(env);
    const r = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking(), origin: 'https://barpepe.es' });
    expect(r.status).toBe(201);
    expect(r.data.status).toBe('pending');
    expect(r.data.id).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(r.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await env.DB.prepare('SELECT phone, token_hash FROM bookings WHERE id = ?1').bind(r.data.id).first<{ phone: string; token_hash: string }>();
    expect(row!.phone).toBe('+34612345678');
    expect(row!.token_hash).not.toContain(r.data.token); // only a hash is stored
  });

  it('requires consent, rejects the honeypot and bad fields', async () => {
    const env = makeEnv();
    await addTenant(env);
    const post = (b: Record<string, unknown>, ip = '198.51.100.1') => call(env, '/api/t/bar-pepe/bookings', { body: validBooking(b), ip });
    expect((await post({ consent: false })).data.error).toBe('consent');
    expect((await post({ website: 'http://spam' })).status).toBe(400);
    expect((await post({ phone: '123' })).data.field).toBe('phone');
    expect((await post({ zone: 'Azotea' }, '198.51.100.2')).data.field).toBe('zone');
    expect((await post({ chips: ['<script>'] }, '198.51.100.2')).data.field).toBe('chips');
    expect((await post({ party: 9 }, '198.51.100.2')).data.field).toBe('party');
    expect((await post({ name: 'x' }, '198.51.100.3')).data.field).toBe('name');
    expect((await post({ notes: 'a'.repeat(301) }, '198.51.100.3')).data.field).toBe('notes');
    expect((await post({ extras: [{ id: 'arroz', qty: '99' }] }, '198.51.100.3')).data.field).toBe('extras');
    expect((await post({ time: '15:30' }, '198.51.100.4')).data.error).toBe('slot_unavailable');
    expect((await post({ date: '2026-12-28' }, '198.51.100.4')).data.error).toBe('slot_unavailable');
    expect((await post({ date: '2026-12-22', time: '10:30' }, '198.51.100.4')).data.error).toBe('slot_unavailable');
    expect((await post({ date: '2026-02-30' }, '198.51.100.5')).data.field).toBe('date');
  });

  it('never overbooks: capacity is enforced, even with simultaneous requests', async () => {
    const env = makeEnv();
    await addTenant(env); // capacity 10 people
    const tries = await Promise.all(
      [0, 1, 2, 3].map((i) => call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ party: 4, phone: `61200000${i}` }), ip: `198.51.100.${10 + i}` })),
    );
    const created = tries.filter((t) => t.status === 201).length;
    expect(created).toBe(2); // 4 + 4 = 8 seats, a third table of 4 doesn't fit
    expect(tries.filter((t) => t.data.error === 'full').length).toBe(2);
    // Overlapping time is also full, a non-overlapping one is free.
    expect((await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ time: '14:30', party: 4, phone: '612000009' }), ip: '198.51.100.30' })).data.error).toBe('full');
    expect((await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ time: '14:30', party: 2, phone: '612000009' }), ip: '198.51.100.31' })).status).toBe(201);
    // Full times disappear from the slot list for that party size.
    const slots = await call(env, '/api/t/bar-pepe/slots?date=2026-12-23&party=4');
    expect(slots.data.slots).not.toContain('14:00');
  });

  it('rate-limits bookings per IP and active bookings per phone', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', { ...TEST_CONFIG, capacity: 0 });
    const times = ['13:00', '13:30', '14:00', '14:30', '20:00', '20:30', '21:00', '21:30', '22:00'];
    const res = [];
    for (const [i, time] of times.entries()) res.push(await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ time, phone: `61211111${i}` }) }));
    expect(res.slice(0, LIMITS.bookPerIpHour).every((r) => r.status === 201)).toBe(true);
    expect(res[LIMITS.bookPerIpHour]!.status).toBe(429);
    const byPhone = [];
    for (const [i, time] of times.slice(0, 4).entries()) byPhone.push(await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ time, date: '2026-12-24' }), ip: `198.51.100.${50 + i}` }));
    expect(byPhone.map((r) => r.status)).toEqual([201, 201, 201, 429]);
  });

  it('IPv6 addresses in the same /64 share a limit', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', { ...TEST_CONFIG, capacity: 0 });
    const statuses = [];
    for (let i = 0; i < LIMITS.bookPerIpHour + 1; i++) {
      const r = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ phone: `6123000${10 + i}` }), ip: `2001:db8:1:2::${i + 1}` });
      statuses.push(r.status);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it('lets the customer see and cancel their booking with the private link only', async () => {
    const env = makeEnv();
    await addTenant(env);
    const b = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking() });
    const view = await call(env, `/api/b/${b.data.id}`, { body: { token: b.data.token } });
    expect(view.status).toBe(200);
    expect(view.data.business.name).toBe('Bar Pepe');
    expect(view.data).not.toHaveProperty('phone');
    expect(view.data.canCancel).toBe(true);
    const wrong = await call(env, `/api/b/${b.data.id}`, { body: { token: 'A'.repeat(43) } });
    expect(wrong.status).toBe(404);
    const cross = await call(env, `/api/b/${b.data.id}`, { body: { token: b.data.token }, origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    const cancel = await call(env, `/api/b/${b.data.id}/cancel`, { body: { token: b.data.token } });
    expect(cancel.data.status).toBe('cancelled');
    expect((await call(env, `/api/b/${b.data.id}/cancel`, { body: { token: b.data.token } })).status).toBe(409);
  });

  it('blocks guessing booking links after too many wrong tokens', async () => {
    const env = makeEnv();
    await addTenant(env);
    let last = 0;
    for (let i = 0; i <= LIMITS.badTokenPerIpHour; i++) last = (await call(env, `/api/b/AAAAAAAAAAAAAAAA`, { body: { token: 'B'.repeat(43) } })).status;
    expect(last).toBe(429);
  });

  it('auto-confirms when the business chose to', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', { ...TEST_CONFIG, autoConfirm: true });
    const r = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking() });
    expect(r.data.status).toBe('confirmed');
  });

  it('appointments use the service length and count one per slot', async () => {
    const env = makeEnv();
    await addTenant(env, 'pelu', { ...TEST_CONFIG, kind: 'cita', capacity: 1, services: [{ n: 'Corte', dur: 30 }, { n: 'Tinte', dur: 90 }], zones: [] });
    const first = await call(env, '/api/t/pelu/bookings', { body: validBooking({ service: 'Tinte', zone: null, party: 1 }) });
    expect(first.status).toBe(201);
    expect(first.data.dur).toBe(90);
    const overlap = await call(env, '/api/t/pelu/bookings', { body: validBooking({ service: 'Corte', zone: null, party: 1, time: '15:00', phone: '611222333' }) });
    expect(overlap.data.error).toBe('full');
    const after = await call(env, '/api/t/pelu/bookings', { body: validBooking({ service: 'Corte', zone: null, party: 1, time: '15:30', phone: '611222333' }) });
    expect(after.status).toBe(201);
    expect((await call(env, '/api/t/pelu/bookings', { body: validBooking({ zone: null, phone: '611222334' }) })).data.field).toBe('service');
  });

  it('returns 404 for unknown businesses and bad slugs', async () => {
    const env = makeEnv();
    expect((await call(env, '/api/t/nope')).status).toBe(404);
    expect((await call(env, '/api/t/..%2Fadmin')).status).toBe(404);
    expect((await call(env, '/api/t/bar-pepe/slots', { method: 'DELETE' })).status).toBe(405);
  });

  it('fails closed when the rate-limit salt is missing', async () => {
    const env = makeEnv({ RL_SALT: undefined });
    await addTenant(env);
    const r = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking() });
    expect(r.status).toBe(500);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM bookings').first<{ n: number }>()).toEqual({ n: 0 });
  });
});

describe('owner panel', () => {
  it('logs in with an HttpOnly, Secure, SameSite=Strict host cookie', async () => {
    const env = makeEnv();
    await addTenant(env);
    const r = await loginAs(env);
    expect(r.status).toBe(200);
    expect(r.setCookie).toMatch(/^__Host-rsv=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=\d+$/);
    const me = await call(env, '/api/admin/me', { cookie: r.cookie });
    expect(me.data.username).toBe('pepe');
    expect(me.data.settings.capacity).toBe(10);
    // Session tokens are stored hashed.
    const s = await env.DB.prepare('SELECT hash FROM sessions').first<{ hash: string }>();
    expect(r.cookie).not.toContain(s!.hash);
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    const env = makeEnv();
    await addTenant(env);
    const a = await loginAs(env, 'bar-pepe', 'pepe', 'wrong password!!');
    const b = await loginAs(env, 'bar-pepe', 'nadie', 'wrong password!!');
    const c = await loginAs(env, 'no-existe', 'pepe', 'wrong password!!');
    expect([a.status, b.status, c.status]).toEqual([401, 401, 401]);
    expect(a.data).toEqual(b.data);
    expect(b.data).toEqual(c.data);
  });

  it('locks the account after repeated failures, and limits failures per IP', async () => {
    const env = makeEnv();
    await addTenant(env);
    for (let i = 0; i < LIMITS.lockAfter; i++) await call(env, '/api/admin/login', { body: { business: 'bar-pepe', username: 'pepe', password: 'nope-nope-nope' }, ip: `198.51.100.${i}` });
    const locked = await loginAs(env);
    expect(locked.status).toBe(401);
    expect(locked.data.error).toBe('bad_credentials');
    const later = await loginAs(env, 'bar-pepe', 'pepe', 'correct horse battery', NOW + LIMITS.lockSeconds + 1);
    expect(later.status).toBe(200);

    const env2 = makeEnv();
    await addTenant(env2);
    let last = 0;
    for (let i = 0; i <= LIMITS.loginPerIp15; i++) last = (await call(env2, '/api/admin/login', { body: { business: 'x', username: `u${i}`, password: 'nope' } })).status;
    expect(last).toBe(429);
  });

  it('rejects cross-site writes and requests without a session', async () => {
    const env = makeEnv();
    await addTenant(env);
    const { cookie } = await loginAs(env);
    expect((await call(env, '/api/admin/bookings')).status).toBe(401);
    expect((await call(env, '/api/admin/bookings', { cookie: '__Host-rsv=' + 'A'.repeat(43) })).status).toBe(401);
    const cross = await call(env, '/api/admin/settings', { method: 'PUT', body: { partyMax: 2 }, cookie, origin: 'https://evil.example' });
    expect(cross.status).toBe(403);
    const noOrigin = await call(env, '/api/admin/settings', { method: 'PUT', body: { partyMax: 2 }, cookie, origin: null });
    expect(noOrigin.status).toBe(403);
    const login = await call(env, '/api/admin/login', { body: { business: 'bar-pepe', username: 'pepe', password: 'correct horse battery' }, origin: 'https://evil.example' });
    expect(login.status).toBe(403);
  });

  it('expires sessions after idle time and at the absolute limit, and on logout', async () => {
    const env = makeEnv();
    await addTenant(env);
    const { cookie } = await loginAs(env);
    expect((await call(env, '/api/admin/me', { cookie, now: NOW + LIMITS.idleSeconds + 10 })).status).toBe(401);
    const s2 = await loginAs(env);
    let t = NOW;
    while (t < NOW + LIMITS.sessionSeconds) {
      t += 3000;
      await call(env, '/api/admin/me', { cookie: s2.cookie, now: t });
    }
    expect((await call(env, '/api/admin/me', { cookie: s2.cookie, now: NOW + LIMITS.sessionSeconds + 1 })).status).toBe(401);
    const s3 = await loginAs(env);
    await call(env, '/api/admin/logout', { body: {}, cookie: s3.cookie });
    expect((await call(env, '/api/admin/me', { cookie: s3.cookie })).status).toBe(401);
  });

  it('forces a password change on first login, then signs out other devices', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', TEST_CONFIG, { mustChange: true });
    const a = await loginAs(env);
    expect(a.data.mustChange).toBe(true);
    expect((await call(env, '/api/admin/bookings', { cookie: a.cookie })).data.error).toBe('must_change_password');
    const b = await loginAs(env);
    const short = await call(env, '/api/admin/password', { body: { current: 'correct horse battery', next: 'short' }, cookie: a.cookie });
    expect(short.data.error).toBe('password_short');
    const weak = await call(env, '/api/admin/password', { body: { current: 'correct horse battery', next: 'pepe-pepe-pepe' }, cookie: a.cookie });
    expect(weak.data.error).toBe('password_weak');
    const wrong = await call(env, '/api/admin/password', { body: { current: 'nope', next: 'a much better passphrase' }, cookie: a.cookie });
    expect(wrong.status).toBe(401);
    const ok = await call(env, '/api/admin/password', { body: { current: 'correct horse battery', next: 'a much better passphrase' }, cookie: a.cookie });
    expect(ok.status).toBe(200);
    // The session is rotated: the old cookie dies, the new one works.
    const fresh = (ok.res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    expect(fresh).not.toBe(a.cookie);
    expect((await call(env, '/api/admin/me', { cookie: a.cookie })).status).toBe(401);
    expect((await call(env, '/api/admin/bookings', { cookie: fresh })).status).toBe(200);
    expect((await call(env, '/api/admin/me', { cookie: b.cookie })).status).toBe(401);
    expect((await loginAs(env, 'bar-pepe', 'pepe', 'a much better passphrase')).status).toBe(200);
  });

  it('lists, confirms, notes, marks no-shows and erases bookings', async () => {
    const env = makeEnv();
    await addTenant(env);
    const b = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking() });
    const { cookie } = await loginAs(env);
    const list = await call(env, '/api/admin/bookings?from=2026-12-22&to=2026-12-24', { cookie });
    expect(list.data.bookings).toHaveLength(1);
    expect(list.data.pendingAhead).toBe(1);
    expect(list.data.bookings[0]).not.toHaveProperty('token_hash');
    const upd = await call(env, `/api/admin/bookings/${b.data.id}`, { method: 'PATCH', body: { status: 'confirmed', ownerNote: 'Mesa 7' }, cookie });
    expect(upd.data.status).toBe('confirmed');
    expect(upd.data.ownerNote).toBe('Mesa 7');
    expect((await call(env, `/api/admin/bookings/${b.data.id}`, { method: 'PATCH', body: { status: 'eaten' }, cookie })).status).toBe(400);
    expect((await call(env, `/api/admin/bookings/${b.data.id}`, { method: 'PATCH', body: { status: 'noshow' }, cookie })).data.status).toBe('noshow');
    expect((await call(env, `/api/admin/bookings/${b.data.id}`, { method: 'DELETE', cookie })).status).toBe(200);
    expect((await call(env, '/api/admin/bookings?from=2026-12-23', { cookie })).data.bookings).toHaveLength(0);
    expect((await call(env, '/api/admin/bookings?from=2026-01-01&to=2026-12-31', { cookie })).status).toBe(400);
  });

  it('adds phone bookings with an optional phone number', async () => {
    const env = makeEnv();
    await addTenant(env);
    const { cookie } = await loginAs(env);
    const r = await call(env, '/api/admin/bookings', { body: { date: '2026-12-22', time: '15:45', party: 12, name: 'Comida empresa', phone: '' }, cookie });
    expect(r.status).toBe(201);
    expect(r.data.status).toBe('confirmed');
    expect(r.data.source).toBe('phone');
  });

  it('keeps businesses apart: an owner cannot see or touch another business', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe');
    await addTenant(env, 'bar-luis');
    const theirs = await call(env, '/api/t/bar-luis/bookings', { body: validBooking() });
    const { cookie } = await loginAs(env, 'bar-pepe');
    expect((await call(env, '/api/admin/bookings?from=2026-12-23', { cookie })).data.bookings).toHaveLength(0);
    expect((await call(env, `/api/admin/bookings/${theirs.data.id}`, { method: 'PATCH', body: { status: 'rejected' }, cookie })).status).toBe(404);
    expect((await call(env, `/api/admin/bookings/${theirs.data.id}`, { method: 'DELETE', cookie })).status).toBe(404);
    const row = await env.DB.prepare('SELECT status FROM bookings WHERE id = ?1').bind(theirs.data.id).first<{ status: string }>();
    expect(row!.status).toBe('pending');
  });

  it('owners can change hours and closed days but nothing else', async () => {
    const env = makeEnv();
    await addTenant(env);
    const { cookie } = await loginAs(env);
    const ok = await call(env, '/api/admin/settings', { method: 'PUT', body: { closed: ['2026-12-24', '2026-12-24', '2020-01-01'], partyMax: 6 }, cookie });
    expect(ok.status).toBe(200);
    expect(ok.data.settings.closed).toEqual(['2026-12-24']);
    expect((await call(env, '/api/t/bar-pepe/slots?date=2026-12-24&party=2')).data.slots).toEqual([]);
    expect((await call(env, '/api/admin/settings', { method: 'PUT', body: { phone: '+34999999999' }, cookie })).status).toBe(400);
    expect((await call(env, '/api/admin/settings', { method: 'PUT', body: { hours: [['25:00-26:00'], [], [], [], [], [], []] }, cookie })).data.field).toBe('hours');
    expect((await call(env, '/api/admin/settings', { method: 'PUT', body: { privacyUrl: 'javascript:alert(1)' }, cookie })).status).toBe(400);
  });
});

describe('calendar feed', () => {
  it('serves confirmed bookings only, behind a secret, rotatable URL', async () => {
    const env = makeEnv();
    await addTenant(env);
    const a = await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ name: 'Ana, López; \\ test' }) });
    await call(env, '/api/t/bar-pepe/bookings', { body: validBooking({ time: '21:00', name: 'Pendiente Pérez', phone: '611000111' }) });
    const { cookie } = await loginAs(env);
    await call(env, `/api/admin/bookings/${a.data.id}`, { method: 'PATCH', body: { status: 'confirmed' }, cookie });
    const link = await call(env, '/api/admin/calendar', { body: { action: 'rotate' }, cookie });
    const path = new URL(link.data.url).pathname;
    const ics = await call(env, path);
    expect(ics.status).toBe(200);
    expect(ics.res.headers.get('Content-Type')).toContain('text/calendar');
    const body = ics.data as string;
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('SUMMARY:Mesa 4 · Ana\\, López\\; \\\\ test');
    expect(body).not.toContain('Pendiente');
    expect(body).toContain('DTSTART:20261223T130000Z'); // 14:00 Madrid in winter
    expect(body.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    // Rotating kills the old URL.
    await call(env, '/api/admin/calendar', { body: { action: 'rotate' }, cookie });
    expect((await call(env, path)).status).toBe(404);
    expect((await call(env, '/api/ics/bar-pepe/' + 'A'.repeat(43) + '.ics')).status).toBe(404);
  });

  it('handles summer time', async () => {
    const { toUtc } = await import('../shared/slots');
    expect(toUtc('2027-07-10', '21:00', 'Europe/Madrid').toISOString()).toBe('2027-07-10T19:00:00.000Z');
    expect(toUtc('2027-03-28', '03:30', 'Europe/Madrid').toISOString()).toBe('2027-03-28T01:30:00.000Z');
    expect(toUtc('2026-10-25', '13:00', 'Europe/Madrid').toISOString()).toBe('2026-10-25T12:00:00.000Z');
  });
});

describe('retention and demo', () => {
  it('deletes bookings older than the retention period, once a day', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', { ...TEST_CONFIG, retentionDays: 30 });
    const { cookie } = await loginAs(env);
    await call(env, '/api/admin/bookings', { body: { date: '2026-12-22', time: '14:00', party: 2, name: 'Viejo', phone: '' }, cookie });
    const later = NOW + 32 * 86_400;
    // Swept flag was set on the first request; a day later the sweep runs.
    const s2 = await loginAs(env, 'bar-pepe', 'pepe', 'correct horse battery', later);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM bookings').first<{ n: number }>();
    expect(n!.n).toBe(0);
    expect(s2.status).toBe(200);
  });

  it('the demo business exists, logs in with the public password and resets daily', async () => {
    const env = makeEnv();
    const pub = await call(env, '/api/t/demo');
    expect(pub.data.demo).toBe(true);
    const s = await loginAs(env, 'demo', 'demo', DEMO_PASSWORD);
    expect(s.status).toBe(200);
    const list = await call(env, '/api/admin/bookings?from=2026-12-22', { cookie: s.cookie });
    expect(list.data.bookings.length).toBeGreaterThan(2);
    const first = list.data.bookings[0];
    await call(env, `/api/admin/bookings/${first.id}`, { method: 'DELETE', cookie: s.cookie });
    await call(env, '/api/admin/settings', { method: 'PUT', body: { partyMax: 2 }, cookie: s.cookie });
    expect((await call(env, '/api/admin/password', { body: { current: DEMO_PASSWORD, next: 'hijacked-the-demo' }, cookie: s.cookie })).data.error).toBe('demo');
    const next = NOW + 86_400;
    const s2 = await loginAs(env, 'demo', 'demo', DEMO_PASSWORD, next);
    const again = await call(env, '/api/admin/bookings?from=2026-12-23', { cookie: s2.cookie, now: next });
    expect(again.data.bookings.length).toBeGreaterThan(2);
    expect((await call(env, '/api/admin/me', { cookie: s2.cookie, now: next })).data.settings.partyMax).toBe(10);
    // Only one reset ran: no duplicated seed rows.
    const ids = await env.DB.prepare('SELECT COUNT(*) AS n FROM bookings').first<{ n: number }>();
    const again2 = await call(env, '/api/admin/bookings?from=2026-12-23', { cookie: s2.cookie, now: next + 60 });
    expect(again2.data.bookings.length).toBe(again.data.bookings.length);
    expect(ids!.n).toBeGreaterThan(0);
  });

  it('rejects oversized and non-JSON bodies', async () => {
    const env = makeEnv();
    await addTenant(env);
    const big = await call(env, '/api/t/bar-pepe/bookings', { body: { ...validBooking(), notes: 'x'.repeat(20_000) } });
    expect(big.status).toBe(400);
    const res = await (await import('../server/router')).route(
      new Request(ORIGIN + '/api/t/bar-pepe/bookings', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain', 'CF-Connecting-IP': '1.2.3.4' }, body: 'hi' }),
      env,
      NOW,
    );
    expect(res.status).toBe(400);
  });
});

describe('global sweep', () => {
  it('health deletes old bookings of businesses with no traffic, once an hour', async () => {
    const env = makeEnv();
    await addTenant(env, 'bar-pepe', { ...TEST_CONFIG, retentionDays: 30 });
    const { cookie } = await loginAs(env);
    await call(env, '/api/admin/bookings', { body: { date: '2026-12-22', time: '14:00', party: 2, name: 'Viejo', phone: '' }, cookie });
    await call(env, '/api/admin/bookings', { body: { date: '2027-01-20', time: '14:00', party: 2, name: 'Nuevo', phone: '' }, cookie });
    const later = NOW + 40 * 86_400;
    expect((await call(env, '/api/health', { now: later })).status).toBe(200);
    const left = await env.DB.prepare('SELECT name FROM bookings WHERE tenant_id = (SELECT id FROM tenants WHERE slug = ?1)').bind('bar-pepe').all<{ name: string }>();
    expect(left.results.map((r) => r.name)).toEqual(['Nuevo']);
  });

  it('rejects protocol-relative privacy links and strips bidi controls', async () => {
    const { configProblems } = await import('../server/config');
    const { cleanText } = await import('../server/util');
    expect(configProblems({ ...TEST_CONFIG, privacyUrl: '//evil.example/x' })).toContain('privacyUrl');
    expect(configProblems({ ...TEST_CONFIG, privacyUrl: '/\\evil.example' })).toContain('privacyUrl');
    expect(configProblems({ ...TEST_CONFIG, privacyUrl: '/privacidad.html' })).toEqual([]);
    expect(cleanText('Ana\u202Egnp.exe', 60)).toBe('Anagnp.exe');
  });
});

describe('username change', () => {
  it('needs the current password, is unique per business, rotates the session', async () => {
    const env = makeEnv();
    await addTenant(env);
    await addTenant(env, 'otro-bar');
    const a = await loginAs(env);
    const b = await loginAs(env);
    const send = (body: object, cookie = a.cookie) => call(env, '/api/admin/username', { body, cookie });
    expect((await send({ current: 'nope', username: 'nuevo' })).status).toBe(401);
    expect((await send({ current: 'correct horse battery', username: 'A B' })).data.error).toBe('username_invalid');
    expect((await send({ current: 'correct horse battery', username: 'pepe' })).data.error).toBe('username_same');
    await env.DB.prepare("INSERT INTO users (tenant_id, username, pw, must_change, created) SELECT id, 'ocupado', 'x', 0, 0 FROM tenants WHERE slug = 'bar-pepe'").run();
    expect((await send({ current: 'correct horse battery', username: 'ocupado' })).status).toBe(409);
    const ok = await send({ current: 'correct horse battery', username: 'Lindero.Admin' });
    expect(ok.status).toBe(200);
    expect(ok.data.username).toBe('lindero.admin');
    const fresh = (ok.res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    expect((await call(env, '/api/admin/me', { cookie: a.cookie })).status).toBe(401);
    expect((await call(env, '/api/admin/me', { cookie: b.cookie })).status).toBe(401);
    expect((await call(env, '/api/admin/me', { cookie: fresh })).data.username).toBe('lindero.admin');
    expect((await loginAs(env, 'bar-pepe', 'pepe', 'correct horse battery')).status).toBe(401);
    expect((await loginAs(env, 'bar-pepe', 'lindero.admin', 'correct horse battery')).status).toBe(200);
  });

  it('is blocked on the demo', async () => {
    const env = makeEnv();
    const a = await loginAs(env, 'demo', 'demo', 'demo-reservas');
    expect((await call(env, '/api/admin/username', { body: { current: 'demo-reservas', username: 'hack' }, cookie: a.cookie })).status).toBe(403);
  });
});

describe('demo origins', () => {
  it('lets the GitHub Pages demos embed the demo widget, also after the daily reset', async () => {
    const env = makeEnv();
    const gh = 'https://hexdrifter0.github.io';
    const a = await call(env, '/api/t/demo', { origin: gh });
    expect(a.res.headers.get('Access-Control-Allow-Origin')).toBe(gh);
    await env.DB.prepare("UPDATE tenants SET origins = '[]' WHERE slug = 'demo'").run();
    const b = await call(env, '/api/t/demo', { origin: gh, now: NOW + 86_400 });
    expect(b.res.headers.get('Access-Control-Allow-Origin')).toBe(gh);
    const evil = await call(env, '/api/t/demo', { origin: 'https://evil.example', now: NOW + 86_400 });
    expect(evil.res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
