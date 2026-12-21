// Business hours, dates and bookable times. Shared by the server (which
// enforces them) and the booking widget (which shows them), so both always
// agree. All dates are local to the business (Europe/Madrid by default).

export type Kind = 'mesa' | 'cita';

export interface Extra {
  id: string;
  /** Label shown to the customer, e.g. "Encargar arroz con bogavante". */
  n: string;
  /** Allowed quantities, e.g. ["2","3","4"]. */
  qty: string[];
}

export interface Service {
  /** Label, e.g. "Corte de mujer". */
  n: string;
  /** Minutes the appointment takes. */
  dur: number;
}

/** Public part of a business's configuration. Safe to send to browsers. */
export interface PublicConfig {
  slug: string;
  name: string;
  kind: Kind;
  tz: string;
  /** Seven entries, Monday first. Each is a list of "HH:MM-HH:MM" ranges; empty = closed. */
  hours: string[][];
  /** Minutes between bookable start times. */
  step: number;
  /** Default minutes a booking lasts (tables) when no service is chosen. */
  dur: number;
  /** Minimum notice before a booking starts, in minutes. */
  lead: number;
  /** How many days ahead customers can book. */
  ahead: number;
  /** Largest party bookable online; above it the customer is asked to call. */
  partyMax: number;
  zones: string[];
  chips: string[];
  extras: Extra[];
  services: Service[];
  /** Dates (YYYY-MM-DD) when the business is closed. */
  closed: string[];
  phone: string;
  whatsapp: string | null;
  address: string;
  /** Link to the business's privacy notice. */
  privacyUrl: string;
  demo: boolean;
  turnstileSiteKey: string | null;
}

const RANGE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]|24):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const pad = (n: number) => (n < 10 ? '0' : '') + n;

export function toMinutes(t: string): number {
  const [h = '0', m = '0'] = t.split(':');
  return Number(h) * 60 + Number(m);
}

export const hhmm = (m: number) => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);

export function isRange(r: string): boolean {
  const m = RANGE.exec(r);
  if (!m) return false;
  const a = toMinutes(`${m[1]}:${m[2]}`);
  const b = toMinutes(`${m[3]}:${m[4]}`);
  return b > a || b < a; // b < a means it closes after midnight
}

export function isDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export const isTime = (s: unknown): s is string => typeof s === 'string' && TIME.test(s);

/** Day of week for a YYYY-MM-DD date, Monday = 0. */
export function weekday(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** Wall-clock date and minutes-past-midnight right now in a time zone. */
export function localNow(tz: string, at: Date = new Date()): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

/** UTC instant for a wall-clock time in a time zone (handles summer time). */
export function toUtc(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Offset of the zone at that moment; two passes settle DST edges.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const local = localNow(tz, new Date(t));
    const [ly, lm, ld] = local.date.split('-').map(Number) as [number, number, number];
    const asUtc = Date.UTC(ly, lm - 1, ld, Math.floor(local.minutes / 60), local.minutes % 60);
    t = guess - (asUtc - t);
  }
  return new Date(t);
}

/**
 * Start times a customer can pick on a date, as "HH:MM".
 * Ranges that end after midnight are cut at midnight (the next day's list starts fresh).
 * `now` is the business's local date and minutes, so "today" respects the notice period.
 */
export function slotsFor(cfg: Pick<PublicConfig, 'hours' | 'step' | 'lead' | 'ahead' | 'closed'>, date: string, dur: number, now: { date: string; minutes: number }): string[] {
  const offset = daysBetween(now.date, date);
  if (offset < 0 || offset > cfg.ahead || cfg.closed.includes(date)) return [];
  const ranges = cfg.hours[weekday(date)] ?? [];
  const earliest = offset === 0 ? now.minutes + cfg.lead : offset === 1 ? cfg.lead - (1440 - now.minutes) : -Infinity;
  const out = new Set<string>();
  for (const r of ranges) {
    if (!isRange(r)) continue;
    const [a, b] = r.split('-') as [string, string];
    const start = toMinutes(a);
    let end = toMinutes(b);
    if (end <= start) end = 1440;
    // The last start leaves room for a full booking before closing.
    const last = end - Math.min(dur, end - start);
    for (let m = start; m <= last; m += cfg.step) if (m >= earliest) out.add(hhmm(m));
  }
  return [...out].sort();
}

/** Minutes a booking takes, from the chosen service or the default. */
export function durationFor(cfg: Pick<PublicConfig, 'services' | 'dur'>, service: string | null): number {
  if (service) {
    const s = cfg.services.find((x) => x.n === service);
    if (s) return s.dur;
  }
  return cfg.dur;
}
