// Owner passwords: PBKDF2-SHA256 with a per-user random salt.
// Stored as "pbkdf2$<iterations>$<salt b64url>$<hash b64url>".
import { LIMITS } from './env';
import { b64url, safeEqual } from './util';

const enc = new TextEncoder();

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return b64url(new Uint8Array(bits));
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function hashPassword(password: string, iterations: number = LIMITS.pbkdf2Iterations): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64url(salt)}$${await derive(password, salt, iterations)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, it, salt, hash] = stored.split('$');
  if (alg !== 'pbkdf2' || !it || !salt || !hash || !/^\d{4,7}$/.test(it)) return false;
  return safeEqual(await derive(password, fromB64url(salt), Number(it)), hash);
}

/** A stored hash for a password nobody knows; used so unknown usernames cost the same time. */
export const DUMMY_HASH = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Why a new password is not acceptable, or null when it is. */
export function passwordProblem(pw: unknown, username: string): string | null {
  if (typeof pw !== 'string') return 'bad_request';
  if (pw.length < LIMITS.minPassword) return 'password_short';
  if (pw.length > 128) return 'password_long';
  const lower = pw.toLowerCase();
  if (lower.includes(username.toLowerCase()) || /^(.)\1+$/.test(pw) || COMMON.has(lower)) return 'password_weak';
  return null;
}

const COMMON = new Set([
  '123456789012', '1234567890123', 'contraseña123', 'contrasena123', 'password1234', 'qwertyuiop12', 'restaurante1', 'reservas1234', 'abcdefghijkl',
]);
