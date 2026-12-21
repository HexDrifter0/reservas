import { fakeD1 } from './fakes';
import type { Env } from '../server/env';
import { route } from '../server/router';
import { hashPassword } from '../server/password';
import type { TenantConfig } from '../server/config';
import { DEMO_CONFIG } from '../server/demo';

export const ORIGIN = 'https://reservas.test';
/** Tuesday 22 Dec 2026, 10:00 in Madrid. */
export const NOW = Date.UTC(2026, 11, 22, 9, 0) / 1000;

export function makeEnv(extra: Partial<Env> = {}): Env {
  return { DB: fakeD1(), RL_SALT: 'test-salt', ...extra };
}

export interface CallOpts {
  method?: string;
  body?: unknown;
  ip?: string;
  origin?: string | null;
  cookie?: string;
  now?: number;
  headers?: Record<string, string>;
}

export async function call(env: Env, path: string, o: CallOpts = {}) {
  const headers: Record<string, string> = { 'CF-Connecting-IP': o.ip ?? '203.0.113.7', ...(o.headers ?? {}) };
  if (o.origin !== null) headers.Origin = o.origin ?? ORIGIN;
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  if (o.cookie) headers.Cookie = o.cookie;
  const res = await route(
    new Request(ORIGIN + path, { method: o.method ?? (o.body !== undefined ? 'POST' : 'GET'), headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }),
    env,
    o.now ?? NOW,
  );
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, res };
}

export const TEST_CONFIG: TenantConfig = { ...DEMO_CONFIG, hours: [[], ...DEMO_CONFIG.hours.slice(1)], capacity: 10, partyMax: 8, privacyUrl: 'https://example.com/privacidad' };

/** Adds a real (non-demo) business with an owner who already changed the password. */
export async function addTenant(env: Env, slug = 'bar-pepe', cfg: TenantConfig = TEST_CONFIG, opts: { mustChange?: boolean; origins?: string[] } = {}) {
  await route(new Request(ORIGIN + '/api/t/x'), env, NOW); // creates the schema
  await env.DB.prepare(`INSERT INTO tenants (slug, name, config, origins, demo, created) VALUES (?1, ?2, ?3, ?4, 0, ?5)`)
    .bind(slug, 'Bar Pepe', JSON.stringify(cfg), JSON.stringify(opts.origins ?? ['https://barpepe.es']), NOW)
    .run();
  await env.DB.prepare(`INSERT INTO users (tenant_id, username, pw, must_change, created) SELECT id, 'pepe', ?2, ?3, ?4 FROM tenants WHERE slug = ?1`)
    .bind(slug, await hashPassword('correct horse battery', 1000), opts.mustChange ? 1 : 0, NOW)
    .run();
}

export async function loginAs(env: Env, business = 'bar-pepe', username = 'pepe', password = 'correct horse battery', now = NOW) {
  const r = await call(env, '/api/admin/login', { body: { business, username, password }, now });
  const set = r.res.headers.get('Set-Cookie') ?? '';
  return { ...r, cookie: set.split(';')[0] ?? '', setCookie: set };
}

export const validBooking = (over: Record<string, unknown> = {}) => ({
  date: '2026-12-23',
  time: '14:00',
  party: 4,
  name: 'Ana López',
  phone: '612 345 678',
  zone: 'Terraza',
  chips: ['Celiaco'],
  extras: [],
  notes: 'Ventana si puede ser',
  consent: true,
  website: '',
  ...over,
});
