// Booking rows, input checking and the capacity rule.
import { durationFor, isDate, isTime } from '../shared/slots';
import type { TenantConfig } from './config';
import type { Env } from './env';
import { cleanText, normalizePhone } from './util';

export const STATUSES = ['pending', 'confirmed', 'rejected', 'cancelled', 'noshow'] as const;
export type Status = (typeof STATUSES)[number];
/** Statuses that hold a place. */
export const ACTIVE: Status[] = ['pending', 'confirmed'];

export interface BookingRow {
  id: string;
  date: string;
  time: string;
  dur: number;
  party: number;
  name: string;
  phone: string;
  zone: string | null;
  service: string | null;
  chips: string;
  extras: string;
  notes: string;
  owner_note: string;
  status: Status;
  source: 'web' | 'phone';
  created: number;
  updated: number;
}

export const BOOKING_COLS = 'id, date, time, dur, party, name, phone, zone, service, chips, extras, notes, owner_note, status, source, created, updated';

/** Shape sent to the owner's panel. */
export function toOwnerView(b: BookingRow) {
  return {
    id: b.id,
    date: b.date,
    time: b.time,
    dur: b.dur,
    party: b.party,
    name: b.name,
    phone: b.phone,
    zone: b.zone,
    service: b.service,
    chips: JSON.parse(b.chips) as string[],
    extras: JSON.parse(b.extras) as { id: string; qty: string }[],
    notes: b.notes,
    ownerNote: b.owner_note,
    status: b.status,
    source: b.source,
    created: b.created,
  };
}

export interface BookingInput {
  date: string;
  time: string;
  party: number;
  name: string;
  phone: string;
  zone: string | null;
  service: string | null;
  chips: string[];
  extras: { id: string; qty: string }[];
  notes: string;
  dur: number;
}

/**
 * Checks booking fields against the business's config. `owner` relaxes what
 * only makes sense for customers (phone can be empty, party up to 100).
 * Returns the cleaned input or the name of the first bad field.
 */
export function parseBooking(body: Record<string, unknown>, cfg: TenantConfig, owner = false): BookingInput | { bad: string } {
  const { date, time, party } = body;
  if (!isDate(date)) return { bad: 'date' };
  if (!isTime(time)) return { bad: 'time' };
  const maxParty = owner ? 100 : cfg.partyMax;
  if (typeof party !== 'number' || !Number.isInteger(party) || party < 1 || party > maxParty) return { bad: 'party' };
  const name = cleanText(body.name, 60);
  if (!name || name.length < 2) return { bad: 'name' };
  let phone: string | null;
  if (owner && (body.phone === '' || body.phone == null)) phone = '';
  else phone = normalizePhone(body.phone);
  if (phone === null) return { bad: 'phone' };
  const zone = body.zone == null || body.zone === '' ? null : typeof body.zone === 'string' && cfg.zones.includes(body.zone) ? body.zone : undefined;
  if (zone === undefined) return { bad: 'zone' };
  let service: string | null = null;
  if (cfg.services.length) {
    if (typeof body.service !== 'string' || !cfg.services.some((s) => s.n === body.service)) return { bad: 'service' };
    service = body.service;
  } else if (body.service != null && body.service !== '') return { bad: 'service' };
  const chips = body.chips ?? [];
  if (!Array.isArray(chips) || chips.length > cfg.chips.length || !chips.every((c) => typeof c === 'string' && cfg.chips.includes(c)) || new Set(chips).size !== chips.length) {
    return { bad: 'chips' };
  }
  const extras = body.extras ?? [];
  if (
    !Array.isArray(extras) ||
    extras.length > cfg.extras.length ||
    !extras.every((e) => {
      const o = e as Record<string, unknown>;
      const def = o && typeof o === 'object' ? cfg.extras.find((x) => x.id === o.id) : undefined;
      return def !== undefined && typeof o.qty === 'string' && def.qty.includes(o.qty);
    }) ||
    new Set(extras.map((e) => (e as { id: string }).id)).size !== extras.length
  ) {
    return { bad: 'extras' };
  }
  const notes = body.notes == null ? '' : cleanText(body.notes, 300);
  if (notes === null) return { bad: 'notes' };
  return {
    date,
    time,
    party,
    name,
    phone,
    zone,
    service,
    chips: chips as string[],
    extras: (extras as { id: string; qty: string }[]).map((e) => ({ id: e.id, qty: e.qty })),
    notes,
    dur: durationFor(cfg, service),
  };
}

const START = "(CAST(substr(time, 1, 2) AS INTEGER) * 60 + CAST(substr(time, 4, 2) AS INTEGER))";

/** SQL condition true while capacity has room for a new booking (?a = tenant, ?b = date, ?c = start, ?d = end, ?e = load, ?f = capacity). */
export function roomSql(kind: 'mesa' | 'cita', p: { t: number; d: number; s: number; e: number; load: number; cap: number }): string {
  const used = kind === 'mesa' ? 'COALESCE(SUM(party), 0)' : 'COUNT(*)';
  return `(?${p.cap} = 0 OR (SELECT ${used} FROM bookings WHERE tenant_id = ?${p.t} AND date = ?${p.d} AND status IN ('pending', 'confirmed')
    AND ${START} < ?${p.e} AND ${START} + dur > ?${p.s}) + ?${p.load} <= ?${p.cap})`;
}

/** Places in use at each minute range on a day, for hiding full times. */
export async function dayLoad(env: Env, tenantId: number, date: string): Promise<{ start: number; end: number; party: number }[]> {
  const rows = await env.DB.prepare(`SELECT time, dur, party FROM bookings WHERE tenant_id = ?1 AND date = ?2 AND status IN ('pending', 'confirmed')`)
    .bind(tenantId, date)
    .all<{ time: string; dur: number; party: number }>();
  return (rows.results ?? []).map((r) => {
    const [h, m] = r.time.split(':').map(Number) as [number, number];
    return { start: h * 60 + m, end: h * 60 + m + r.dur, party: r.party };
  });
}

export function hasRoom(cfg: TenantConfig, load: { start: number; end: number; party: number }[], start: number, dur: number, party: number): boolean {
  if (cfg.capacity === 0) return true;
  const end = start + dur;
  const overlapping = load.filter((b) => b.start < end && b.end > start);
  const used = cfg.kind === 'mesa' ? overlapping.reduce((n, b) => n + b.party, 0) : overlapping.length;
  return used + (cfg.kind === 'mesa' ? party : 1) <= cfg.capacity;
}
