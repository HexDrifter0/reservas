// /r/<slug>: serve the static booking page (src/r.ts reads the slug from the URL).
// Done here because Pages' _redirects rewrite to /r/index.html wasn't applied.
interface Ctx { request: Request; env: { ASSETS: { fetch: (r: Request | string) => Promise<Response> } } }
export const onRequestGet = ({ request, env }: Ctx) => env.ASSETS.fetch(new URL('/r/', request.url).toString());
