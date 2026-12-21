// Per-business configuration: what's stored, how it's checked, and the
// public view sent to browsers.
import { isDate, isRange, type Extra, type Kind, type PublicConfig, type Service } from '../shared/slots';
import { LIMITS } from './env';

/** Stored config. Everything in PublicConfig except computed fields, plus private settings. */
export interface TenantConfig {
  kind: Kind;
  tz: string;
  hours: string[][];
  step: number;
  dur: number;
  lead: number;
  ahead: number;
  partyMax: number;
  /** Tables: people per start time. Appointments: appointments at the same time. 0 = no limit. */
  capacity: number;
  /** Confirm online bookings automatically (otherwise they wait for the owner). */
  autoConfirm: boolean;
  zones: string[];
  chips: string[];
  extras: Extra[];
  services: Service[];
  closed: string[];
  phone: string;
  whatsapp: string | null;
  address: string;
  privacyUrl: string;
  /** Days bookings are kept after their date. */
  retentionDays: number;
  turnstile: boolean;
}

export interface TenantRow {
  id: number;
  slug: string;
  name: string;
  config: string;
  origins: string;
  ics_hash: string | null;
  demo: number;
  demo_day: string | null;
  swept: number;
}

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const list = (v: unknown, maxItems: number, maxLen: number): v is string[] =>
  Array.isArray(v) && v.length <= maxItems && v.every((x) => typeof x === 'string' && x.trim().length > 0 && x.length <= maxLen) && new Set(v).size === v.length;

function validTz(tz: unknown): tz is string {
  if (!str(tz, 64)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Returns a list of problems; empty means the config is valid. */
export function configProblems(c: unknown): string[] {
  const p: string[] = [];
  if (!c || typeof c !== 'object') return ['config'];
  const x = c as Record<string, unknown>;
  if (x.kind !== 'mesa' && x.kind !== 'cita') p.push('kind');
  if (!validTz(x.tz)) p.push('tz');
  if (!Array.isArray(x.hours) || x.hours.length !== 7 || !x.hours.every((d) => Array.isArray(d) && d.length <= 4 && d.every((r) => typeof r === 'string' && isRange(r)))) p.push('hours');
  if (!int(x.step, 5, 240) || 1440 % (x.step as number) !== 0) p.push('step');
  if (!int(x.dur, 5, 600)) p.push('dur');
  if (!int(x.lead, 0, 7 * 1440)) p.push('lead');
  if (!int(x.ahead, 1, 365)) p.push('ahead');
  if (!int(x.partyMax, 1, 100)) p.push('partyMax');
  if (!int(x.capacity, 0, 1000)) p.push('capacity');
  if (typeof x.autoConfirm !== 'boolean') p.push('autoConfirm');
  if (!list(x.zones, 10, 40)) p.push('zones');
  if (!list(x.chips, 16, 40)) p.push('chips');
  if (
    !Array.isArray(x.extras) ||
    x.extras.length > 6 ||
    !x.extras.every((e: unknown) => {
      const o = e as Record<string, unknown>;
      return o && typeof o === 'object' && str(o.id, 24) && /^[a-z0-9-]+$/.test(o.id) && str(o.n, 80) && (o.n as string).length > 0 && list(o.qty, 12, 8);
    })
  )
    p.push('extras');
  if (
    !Array.isArray(x.services) ||
    x.services.length > 30 ||
    !x.services.every((s: unknown) => {
      const o = s as Record<string, unknown>;
      return o && typeof o === 'object' && str(o.n, 60) && (o.n as string).trim().length > 0 && int(o.dur, 5, 600);
    }) ||
    new Set((x.services as Service[]).map((s) => s.n)).size !== x.services.length
  )
    p.push('services');
  if (!Array.isArray(x.closed) || x.closed.length > 120 || !x.closed.every(isDate)) p.push('closed');
  if (!str(x.phone, 20) || !/^\+\d{8,15}$/.test(x.phone)) p.push('phone');
  if (x.whatsapp !== null && (!str(x.whatsapp, 20) || !/^\+\d{8,15}$/.test(x.whatsapp))) p.push('whatsapp');
  if (!str(x.address, 160)) p.push('address');
  if (!str(x.privacyUrl, 300) || !/^(https:\/\/[^\s"'<>\/]|\/(?![\/\\]))[^\s"'<>\\]*$/.test(x.privacyUrl)) p.push('privacyUrl');
  if (!int(x.retentionDays, LIMITS.retentionMin, LIMITS.retentionMax)) p.push('retentionDays');
  if (typeof x.turnstile !== 'boolean') p.push('turnstile');
  return p;
}

export function parseConfig(row: TenantRow): TenantConfig {
  return JSON.parse(row.config) as TenantConfig;
}

export function publicConfig(row: TenantRow, cfg: TenantConfig, turnstileSiteKey: string | null): PublicConfig {
  return {
    slug: row.slug,
    name: row.name,
    kind: cfg.kind,
    tz: cfg.tz,
    hours: cfg.hours,
    step: cfg.step,
    dur: cfg.dur,
    lead: cfg.lead,
    ahead: cfg.ahead,
    partyMax: cfg.partyMax,
    zones: cfg.zones,
    chips: cfg.chips,
    extras: cfg.extras,
    services: cfg.services,
    closed: cfg.closed,
    phone: cfg.phone,
    whatsapp: cfg.whatsapp,
    address: cfg.address,
    privacyUrl: cfg.privacyUrl,
    demo: row.demo === 1,
    turnstileSiteKey: cfg.turnstile && turnstileSiteKey ? turnstileSiteKey : null,
  };
}

/** Settings the owner can change from the panel. Everything else is set up by the developer. */
export const OWNER_EDITABLE = ['hours', 'closed', 'partyMax', 'capacity', 'lead', 'ahead', 'autoConfirm'] as const;

/** Origins allowed to call the public booking API from the browser (the business's own website). */
export function parseOrigins(row: TenantRow): string[] {
  try {
    const v = JSON.parse(row.origins) as unknown;
    return Array.isArray(v) ? v.filter((o): o is string => typeof o === 'string' && /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o)) : [];
  } catch {
    return [];
  }
}
