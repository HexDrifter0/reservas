// Pages Functions entry: every /api/* request goes to the shared router.
import type { Env } from '../../server/env';
import { route } from '../../server/router';

export const onRequest: PagesFunction<Env> = ({ request, env }) => route(request, env);
