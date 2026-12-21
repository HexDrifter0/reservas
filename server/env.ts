// Bindings and secrets configured in the Cloudflare Pages project.
export interface Env {
  DB: D1Database;
  /** Long random string. Keys the HMAC of client IPs in the rate-limit table. Required. */
  RL_SALT?: string;
  /** Cloudflare Turnstile secret. When set, businesses with turnstile on require a token. */
  TURNSTILE_SECRET?: string;
  /** Public Turnstile site key that pairs with the secret. */
  TURNSTILE_SITE_KEY?: string;
}

export const LIMITS = {
  /** Valid calendar-feed fetches per business per hour. */
  icsPerTenantHour: 120,
  /** Request body cap (bytes). */
  maxBody: 16 * 1024,
  /** Online bookings per IP per hour. */
  bookPerIpHour: 8,
  /** Online bookings per business per day (keeps D1 in the free tier under a flood). */
  bookPerTenantDay: 300,
  /** Future pending/confirmed bookings per phone number per business. */
  activePerPhone: 3,
  /** Failed logins per IP per 15 minutes. */
  loginPerIp15: 20,
  /** Failed logins on one account before it locks. */
  lockAfter: 8,
  /** Account lock length (seconds). */
  lockSeconds: 15 * 60,
  /** Session lifetime (seconds), absolute. */
  sessionSeconds: 12 * 3600,
  /** Session idle timeout (seconds). */
  idleSeconds: 4 * 3600,
  /** Wrong booking-link tokens per IP per hour. */
  badTokenPerIpHour: 30,
  /** Admin writes per session per minute. */
  adminWritesPerMinute: 120,
  /** Longest date range the panel can list at once (days). */
  maxRangeDays: 62,
  /** Default and allowed retention after the booking date (days). */
  retentionDefault: 90,
  retentionMin: 30,
  retentionMax: 365,
  /** Minimum owner password length. */
  minPassword: 12,
  /** PBKDF2-SHA256 iterations (Workers caps this at 100k). */
  pbkdf2Iterations: 100_000,
} as const;
