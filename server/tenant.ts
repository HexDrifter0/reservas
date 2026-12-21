// Loading a business, plus the daily housekeeping that runs on the first
// request of the day: data retention and the demo reset.
import { addDays, localNow } from '../shared/slots';
import { parseConfig, type TenantConfig, type TenantRow } from './config';
import { DEMO_CONFIG, DEMO_ORIGINS, DEMO_PASSWORD, DEMO_SLUG, DEMO_USER, demoBookings } from './demo';
import { hashPassword } from './password';
import type { Env } from './env';
import { randomToken } from './util';

const COLS = 'id, slug, name, config, origins, ics_hash, demo, demo_day, swept';

export interface Tenant {
  row: TenantRow;
  cfg: TenantConfig;
  /** Business-local date and minutes for this request. */
  today: { date: string; minutes: number };
}

export async function tenantBySlug(env: Env, slug: string, now: number): Promise<Tenant | null> {
  const row = await env.DB.prepare(`SELECT ${COLS} FROM tenants WHERE slug = ?1`).bind(slug).first<TenantRow>();
  return row ? prepare(env, row, now) : null;
}

export async function tenantById(env: Env, id: number, now: number): Promise<Tenant | null> {
  const row = await env.DB.prepare(`SELECT ${COLS} FROM tenants WHERE id = ?1`).bind(id).first<TenantRow>();
  return row ? prepare(env, row, now) : null;
}

async function prepare(env: Env, row: TenantRow, now: number): Promise<Tenant> {
  let cfg = parseConfig(row);
  const today = localNow(cfg.tz, new Date(now * 1000));
  if (row.demo === 1 && row.demo_day !== today.date) {
    if (await resetDemo(env, row, today.date, now)) {
      row = { ...row, config: JSON.stringify(DEMO_CONFIG), origins: JSON.stringify(DEMO_ORIGINS), demo_day: today.date };
      cfg = DEMO_CONFIG;
    }
  }
  if (row.swept < now - 86_400) await retention(env, row, cfg, today.date, now);
  return { row, cfg, today };
}

/** Deletes bookings older than the business's retention period. Runs at most once a day per business. */
async function retention(env: Env, row: TenantRow, cfg: TenantConfig, today: string, now: number): Promise<void> {
  // Claim the run so concurrent requests don't repeat it.
  const claim = await env.DB.prepare('UPDATE tenants SET swept = ?1 WHERE id = ?2 AND swept = ?3').bind(now, row.id, row.swept).run();
  if ((claim.meta.changes ?? 0) === 0) return;
  const cutoff = addDays(today, -cfg.retentionDays);
  await env.DB.prepare('DELETE FROM bookings WHERE tenant_id = ?1 AND date < ?2').bind(row.id, cutoff).run();
}

/** Puts the demo business back to its starting state. Only the request that wins the claim does it. */
async function resetDemo(env: Env, row: TenantRow, today: string, now: number): Promise<boolean> {
  const claim = await env.DB.prepare('UPDATE tenants SET demo_day = ?1, config = ?2, origins = ?4 WHERE id = ?3 AND demo = 1 AND (demo_day IS NULL OR demo_day <> ?1)')
    .bind(today, JSON.stringify(DEMO_CONFIG), row.id, JSON.stringify(DEMO_ORIGINS))
    .run();
  if ((claim.meta.changes ?? 0) === 0) return false;
  const insert = env.DB.prepare(
    `INSERT INTO bookings (id, tenant_id, date, time, dur, party, name, phone, zone, service, chips, extras, notes, owner_note, status, source, token_hash, created, updated)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11, ?12, ?13, ?14, ?15, NULL, ?16, ?16)`,
  );
  await env.DB.batch([
    env.DB.prepare('DELETE FROM bookings WHERE tenant_id = ?1').bind(row.id),
    ...demoBookings(today).map((b) =>
      insert.bind(randomToken(12), row.id, b.date, b.time, b.dur, b.party, b.name, b.phone, b.zone, b.chips, b.extras, b.notes, b.ownerNote, b.status, b.source, now),
    ),
  ]);
  return true;
}

/**
 * Global housekeeping: expired rate-limit windows and sessions, and retention for
 * every business, including ones that get no traffic. Runs now and then on normal
 * requests and on /api/health (pinged hourly by an uptime monitor).
 * Dates are compared in UTC here, so a booking may live up to one extra day.
 */
export async function sweepGlobal(env: Env, now: number, sessionSeconds: number, idleSeconds: number): Promise<void> {
  const today = new Date(now * 1000).toISOString().slice(0, 10);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM rl WHERE exp < ?1').bind(now),
    env.DB.prepare('DELETE FROM sessions WHERE created < ?1 OR seen < ?2').bind(now - sessionSeconds, now - idleSeconds),
    env.DB.prepare(
      `DELETE FROM bookings WHERE date < date(?1, '-' || (SELECT CAST(json_extract(config, '$.retentionDays') AS INTEGER) + 1 FROM tenants WHERE tenants.id = bookings.tenant_id) || ' days')`,
    ).bind(today),
  ]);
}

const demoReady = new WeakSet<D1Database>();

/** Creates the public demo business and its shared login the first time the API runs. */
export async function ensureDemo(env: Env, now: number): Promise<void> {
  if (demoReady.has(env.DB)) return;
  const have = await env.DB.prepare('SELECT 1 AS x FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.slug = ?1').bind(DEMO_SLUG).first();
  if (!have) {
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO tenants (slug, name, config, origins, demo, created) VALUES (?1, 'Restaurante Demo', ?2, ?4, 1, ?3)`).bind(
        DEMO_SLUG,
        JSON.stringify(DEMO_CONFIG),
        now,
        JSON.stringify(DEMO_ORIGINS),
      ),
      env.DB.prepare(`INSERT OR IGNORE INTO users (tenant_id, username, pw, must_change, created) SELECT id, ?2, ?3, 0, ?4 FROM tenants WHERE slug = ?1`).bind(
        DEMO_SLUG,
        DEMO_USER,
        await hashPassword(DEMO_PASSWORD),
        now,
      ),
    ]);
  }
  demoReady.add(env.DB);
}
