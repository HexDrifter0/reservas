// Small helpers shared by the handlers: JSON responses, body parsing,
// hashing, random tokens and fixed-window rate limits stored in D1.
import { LIMITS, type Env } from './env';

export type Json = Record<string, unknown>;

export const BASE_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...BASE_HEADERS, ...extra },
  });
}

export const fail = (status: number, error: string, extra: Json = {}) => json(status, { error, ...extra });

export const nowSec = () => Math.floor(Date.now() / 1000);

/** Parses a small JSON object body. Anything else (too big, not an object) is null. */
export async function readBody(request: Request): Promise<Json | null> {
  const len = request.headers.get('Content-Length');
  if (len !== null && (!/^\d{1,9}$/.test(len) || Number(len) > LIMITS.maxBody)) return null;
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return null;
  // Count real bytes while streaming, so a chunked body without Content-Length can't be big.
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMITS.maxBody) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  const text = new TextDecoder().decode(all);
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
  } catch {
    return null;
  }
}

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

/** Constant-time comparison of two equal-length strings. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** URL-safe random string with `bytes` bytes of entropy. */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const BOOKING_ID = /^[A-Za-z0-9_-]{16}$/;

/** IPv6 clients usually own a whole /64, so they are limited as one. */
export function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, 4).map((g) => (g || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** HMAC of the client IP, so the rate-limit table never stores raw addresses. Fails closed without the salt. */
export async function clientTag(request: Request, env: Env): Promise<string> {
  if (!env.RL_SALT) throw new Error('RL_SALT is not configured');
  const ip = ipBucket(request.headers.get('CF-Connecting-IP') ?? 'unknown');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.RL_SALT), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip))).subarray(0, 12));
}

/** Counts one hit. True when the key is over `max` in the current window. Once over, the row stops growing. */
export async function overLimit(env: Env, key: string, max: number, windowSeconds: number, now: number): Promise<boolean> {
  const start = Math.floor(now / windowSeconds) * windowSeconds;
  const row = await env.DB.prepare(
    'INSERT INTO rl (k, n, exp) VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET n = n + 1 WHERE n <= ?3 RETURNING n',
  )
    .bind(`${key}:${start}`, start + windowSeconds, max)
    .first<{ n: number }>();
  return (row?.n ?? max + 1) > max;
}

/** True when the key already reached `max` in the current window. Doesn't count. */
export async function atLimit(env: Env, key: string, max: number, windowSeconds: number, now: number): Promise<boolean> {
  const start = Math.floor(now / windowSeconds) * windowSeconds;
  const row = await env.DB.prepare('SELECT n FROM rl WHERE k = ?1').bind(`${key}:${start}`).first<{ n: number }>();
  return (row?.n ?? 0) >= max;
}

/** Same-origin check for state-changing admin requests. Browsers always send Origin on fetch POST/PATCH/DELETE. */
export function sameOrigin(request: Request): boolean {
  return request.headers.get('Origin') === new URL(request.url).origin;
}

/** Trims, collapses whitespace, strips control characters and caps the length. */
export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200E\u200F\u2028-\u202E\u2066-\u2069]/g, '').replace(/[ \t]+/g, ' ').trim();
  return s.length <= max ? s : null;
}

/** Normalises a phone number to +<digits>. Spanish numbers without a prefix get +34. */
export function normalizePhone(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 30) return null;
  const raw = v.replace(/[\s().-]/g, '');
  if (!/^(\+|00)?\d{6,15}$/.test(raw)) return null;
  let digits = raw.replace(/^(\+|00)/, '');
  const international = raw.startsWith('+') || raw.startsWith('00');
  if (!international) {
    if (!/^[6789]\d{8}$/.test(digits)) return null;
    digits = '34' + digits;
  }
  if (digits.startsWith('34') && !/^34[6789]\d{8}$/.test(digits)) return null;
  if (digits.length < 8 || digits.length > 15) return null;
  return '+' + digits;
}
