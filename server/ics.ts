// Private calendar feed (iCalendar) of confirmed bookings. The owner adds the
// secret URL to Google Calendar "From URL"; no Google account access needed.
import { addDays, toUtc } from '../shared/slots';
import { BOOKING_COLS, type BookingRow } from './bookings';
import { LIMITS, type Env } from './env';
import { SLUG } from './config';
import { tenantBySlug } from './tenant';
import { atLimit, clientTag, fail, overLimit, safeEqual, sha256Hex, TOKEN } from './util';

/** RFC 5545 text escaping. */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds a content line at 75 octets, without splitting UTF-8 characters. */
const enc = new TextEncoder();

export function fold(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function buildIcs(name: string, tz: string, host: string, rows: BookingRow[], now: number, kind: 'mesa' | 'cita'): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HexDrifter//Reservas//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText('Reservas · ' + name)}`, 'X-PUBLISHED-TTL:PT15M', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M'];
  for (const b of rows) {
    const start = toUtc(b.date, b.time, tz);
    const end = new Date(start.getTime() + b.dur * 60_000);
    const what = b.service ?? (kind === 'mesa' ? `Mesa ${b.party}` : 'Cita');
    const desc = [
      `${b.party} ${b.party === 1 ? 'persona' : 'personas'}`,
      b.phone ? `Tel: ${b.phone}` : '',
      b.zone ? `Zona: ${b.zone}` : '',
      (JSON.parse(b.chips) as string[]).join(', '),
      b.notes ? `Nota del cliente: ${b.notes}` : '',
      b.owner_note ? `Nota interna: ${b.owner_note}` : '',
    ].filter(Boolean);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${b.id}@${host}`,
      `DTSTAMP:${stamp(new Date(now * 1000))}`,
      `LAST-MODIFIED:${stamp(new Date(b.updated * 1000))}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${icsText(`${what} · ${b.name}`)}`,
      `DESCRIPTION:${icsText(desc.join('\n'))}`,
      'STATUS:CONFIRMED',
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** GET /api/ics/:slug/:token.ics */
export async function feed(request: Request, env: Env, slug: string, file: string, now: number): Promise<Response> {
  const tag = await clientTag(request, env);
  if (await atLimit(env, `badtok:${tag}`, LIMITS.badTokenPerIpHour, 3600, now)) return fail(429, 'rate_limited');
  const token = file.endsWith('.ics') ? file.slice(0, -4) : file;
  const t = SLUG.test(slug) ? await tenantBySlug(env, slug, now) : null;
  const ok = t !== null && t.row.ics_hash !== null && TOKEN.test(token) && safeEqual(await sha256Hex(token), t.row.ics_hash);
  if (!ok || !t) {
    await overLimit(env, `badtok:${tag}`, LIMITS.badTokenPerIpHour, 3600, now);
    return fail(404, 'not_found');
  }
  // Calendar apps poll every few minutes to hours; anything far beyond that is abuse.
  if (await overLimit(env, `ics:${t.row.id}`, LIMITS.icsPerTenantHour, 3600, now)) return fail(429, 'rate_limited');
  const rows = await env.DB.prepare(
    `SELECT ${BOOKING_COLS}
     FROM bookings WHERE tenant_id = ?1 AND status = 'confirmed' AND date >= ?2 ORDER BY date, time LIMIT 3000`,
  )
    .bind(t.row.id, addDays(t.today.date, -14))
    .all<BookingRow>();
  const body = buildIcs(t.row.name, t.cfg.tz, new URL(request.url).hostname, rows.results ?? [], now, t.cfg.kind);
  return new Response(body, {
    headers: {
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
