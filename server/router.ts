// One router for every /api route. Pages Functions and the tests both call it.
import * as admin from './admin';
import { LIMITS, type Env } from './env';
import { feed } from './ics';
import * as pub from './public';
import { ensureSchema } from './schema';
import { ensureDemo, sweepGlobal } from './tenant';
import { fail, json, nowSec, overLimit } from './util';

type Handler = (req: Request, env: Env, now: number, p: string[]) => Promise<Response>;

/** GET /api/health -> runs the global sweep at most once an hour. For an uptime monitor. */
async function health(_req: Request, env: Env, now: number): Promise<Response> {
  if (!(await overLimit(env, 'sweep:global', 1, 3600, now))) await sweepGlobal(env, now, LIMITS.sessionSeconds, LIMITS.idleSeconds);
  return json(200, { ok: true });
}

const ROUTES: [string, RegExp, Handler][] = [
  ['GET', /^\/api\/health$/, health],
  ['GET', /^\/api\/t\/([^/]+)$/, (r, e, n, p) => pub.getConfig(r, e, p[0]!, n)],
  ['GET', /^\/api\/t\/([^/]+)\/slots$/, (r, e, n, p) => pub.getSlots(r, e, p[0]!, n)],
  ['POST', /^\/api\/t\/([^/]+)\/bookings$/, (r, e, n, p) => pub.createBooking(r, e, p[0]!, n)],
  ['OPTIONS', /^\/api\/t\/([^/]+)(?:\/slots|\/bookings)?$/, (r, e, n, p) => pub.preflight(r, e, p[0]!, n)],
  ['POST', /^\/api\/b\/([^/]+)$/, (r, e, n, p) => pub.viewBooking(r, e, p[0]!, n)],
  ['POST', /^\/api\/b\/([^/]+)\/cancel$/, (r, e, n, p) => pub.cancelBooking(r, e, p[0]!, n)],
  ['GET', /^\/api\/ics\/([^/]+)\/([^/]+)$/, (r, e, n, p) => feed(r, e, p[0]!, p[1]!, n)],
  ['POST', /^\/api\/admin\/login$/, (r, e, n) => admin.login(r, e, n)],
  ['POST', /^\/api\/admin\/logout$/, (r, e) => admin.logout(r, e)],
  ['GET', /^\/api\/admin\/me$/, (r, e, n) => admin.me(r, e, n)],
  ['POST', /^\/api\/admin\/password$/, (r, e, n) => admin.changePassword(r, e, n)],
  ['POST', /^\/api\/admin\/username$/, (r, e, n) => admin.changeUsername(r, e, n)],
  ['GET', /^\/api\/admin\/bookings$/, (r, e, n) => admin.listBookings(r, e, n)],
  ['GET', /^\/api\/admin\/pending$/, (r, e, n) => admin.listPending(r, e, n)],
  ['POST', /^\/api\/admin\/bookings$/, (r, e, n) => admin.addBooking(r, e, n)],
  ['PATCH', /^\/api\/admin\/bookings\/([^/]+)$/, (r, e, n, p) => admin.updateBooking(r, e, p[0]!, n)],
  ['DELETE', /^\/api\/admin\/bookings\/([^/]+)$/, (r, e, n, p) => admin.deleteBooking(r, e, p[0]!, n)],
  ['PUT', /^\/api\/admin\/settings$/, (r, e, n) => admin.putSettings(r, e, n)],
  ['POST', /^\/api\/admin\/calendar$/, (r, e, n) => admin.calendarLink(r, e, n)],
];

export async function route(request: Request, env: Env, now: number = nowSec()): Promise<Response> {
  const path = new URL(request.url).pathname;
  let pathMatched = false;
  for (const [method, re, handler] of ROUTES) {
    const m = re.exec(path);
    if (!m) continue;
    pathMatched = true;
    if (method !== request.method) continue;
    try {
      await ensureSchema(env.DB);
      await ensureDemo(env, now);
      if (Math.random() < 0.02) await sweepGlobal(env, now, LIMITS.sessionSeconds, LIMITS.idleSeconds);
      return await handler(request, env, now, m.slice(1));
    } catch (e) {
      console.error('api error', path, e instanceof Error ? e.message : 'unknown');
      return fail(500, 'server_error');
    }
  }
  return pathMatched ? fail(405, 'method_not_allowed') : fail(404, 'not_found');
}
