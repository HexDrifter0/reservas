import { describe, expect, it } from 'vitest';
import { addDays, isDate, isRange, localNow, slotsFor, weekday } from '../shared/slots';
import { confirmMessage, niceDate, prettyPhone, rejectMessage, smsLink, waLink } from '../shared/format';
import { ipBucket, normalizePhone, cleanText } from '../server/util';
import { configProblems } from '../server/config';
import { DEMO_CONFIG } from '../server/demo';
import { fold, icsText } from '../server/ics';
import { hashPassword, verifyPassword, passwordProblem } from '../server/password';

describe('dates and slots', () => {
  it('validates dates and ranges', () => {
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2026-1-01')).toBe(false);
    expect(isRange('20:00-00:30')).toBe(true);
    expect(isRange('13:00-13:00')).toBe(false);
    expect(isRange('9:00-13:00')).toBe(false);
    expect(weekday('2026-12-21')).toBe(0); // Monday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('cuts ranges after midnight at 24:00 and leaves room for the booking', () => {
    const cfg = { hours: Array(7).fill(['20:00-00:30']), step: 30, lead: 0, ahead: 30, closed: [] };
    const s = slotsFor(cfg, '2026-12-23', 90, { date: '2026-12-22', minutes: 600 });
    expect(s[0]).toBe('20:00');
    expect(s.at(-1)).toBe('22:30');
  });

  it('respects notice across midnight', () => {
    const cfg = { hours: Array(7).fill(['00:00-02:00', '10:00-12:00']), step: 60, lead: 120, ahead: 30, closed: [] };
    // 23:30 now, 2 h notice: tomorrow's 00:00 and 01:00 are too soon.
    const s = slotsFor(cfg, '2026-12-23', 60, { date: '2026-12-22', minutes: 23 * 60 + 30 });
    expect(s).toEqual(['10:00', '11:00']);
  });

  it('reads Madrid local time', () => {
    expect(localNow('Europe/Madrid', new Date(Date.UTC(2026, 11, 21, 23, 30)))).toEqual({ date: '2026-12-22', minutes: 30 });
  });
});

describe('text helpers', () => {
  it('formats Spanish dates and messages', () => {
    expect(niceDate('2026-12-24')).toBe('jueves 24 de diciembre');
    expect(prettyPhone('+34612345678')).toBe('612 34 56 78');
    const m = { business: 'Bar Pepe', businessPhone: '+34910000000', kind: 'mesa' as const, name: 'Ana López', date: '2026-12-24', time: '21:00', party: 4, service: null };
    expect(confirmMessage(m)).toBe('Hola Ana, te confirmamos tu reserva para 4 personas en Bar Pepe el jueves 24 de diciembre a las 21:00. Si no podéis venir, avísanos al 910 00 00 00. ¡Gracias!');
    expect(rejectMessage(m)).toContain('no nos queda sitio');
    expect(waLink('+34612345678', 'a b&c')).toBe('https://wa.me/34612345678?text=a%20b%26c');
    expect(smsLink('+34612345678', 'hola')).toBe('sms:+34612345678?&body=hola');
  });

  it('normalises phones', () => {
    expect(normalizePhone('612 345 678')).toBe('+34612345678');
    expect(normalizePhone('+34 912-345-678')).toBe('+34912345678');
    expect(normalizePhone('0033612345678')).toBe('+33612345678');
    expect(normalizePhone('512345678')).toBeNull();
    expect(normalizePhone('+34512345678')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone(612345678)).toBeNull();
  });

  it('cleans text', () => {
    expect(cleanText('  hola \u0000 mundo\t\t ', 20)).toBe('hola mundo');
    expect(cleanText('x'.repeat(21), 20)).toBeNull();
    expect(cleanText(5, 20)).toBeNull();
  });

  it('groups IPv6 by /64', () => {
    expect(ipBucket('2001:db8:1:2::5')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('203.0.113.7')).toBe('203.0.113.7');
  });

  it('escapes and folds iCalendar text', () => {
    expect(icsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const long = 'DESCRIPTION:' + 'ñ'.repeat(100);
    const folded = fold(long);
    expect(folded.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, '')).toBe(long);
  });
});

describe('config and passwords', () => {
  it('accepts the demo config and rejects bad ones', () => {
    expect(configProblems(DEMO_CONFIG)).toEqual([]);
    expect(configProblems({ ...DEMO_CONFIG, tz: 'Mars/Base' })).toContain('tz');
    expect(configProblems({ ...DEMO_CONFIG, step: 7 })).toContain('step');
    expect(configProblems({ ...DEMO_CONFIG, privacyUrl: 'javascript:alert(1)' })).toContain('privacyUrl');
    expect(configProblems({ ...DEMO_CONFIG, retentionDays: 5000 })).toContain('retentionDays');
    expect(configProblems({ ...DEMO_CONFIG, zones: ['a', 'a'] })).toContain('zones');
  });

  it('hashes passwords with a random salt', async () => {
    const a = await hashPassword('una frase larga', 1000);
    const b = await hashPassword('una frase larga', 1000);
    expect(a).not.toBe(b);
    expect(await verifyPassword('una frase larga', a)).toBe(true);
    expect(await verifyPassword('una frase larga!', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(passwordProblem('restaurante1', 'pepe')).toBe('password_weak');
    expect(passwordProblem('una frase larga', 'pepe')).toBeNull();
  });
});
