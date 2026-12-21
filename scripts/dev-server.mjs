// Local preview: serves the built site from dist/ and the real API router on an
// in-memory SQLite D1. Run `npm run build` first. Not deployed.
import { createServer as createVite } from 'vite';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const port = Number(process.env.RSV_PORT ?? 5299);
const vite = await createVite({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { route } = await vite.ssrLoadModule('/server/router.ts');
const { fakeD1 } = await vite.ssrLoadModule('/test/fakes.ts');
const env = { DB: fakeD1(), RL_SALT: 'dev-only-salt' };
// RSV_SQL=/path/file.sql loads extra businesses (output of `npm run tenant`).
if (process.env.RSV_SQL) {
  await route(new Request('http://localhost/api/health'), env);
  env.DB.exec(await readFile(process.env.RSV_SQL, 'utf8'));
}
const dist = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = { ...req.headers, 'cf-connecting-ip': String(req.headers['x-ip'] ?? '127.0.0.1') };
    const r = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks) });
    const out = await route(r, env);
    res.statusCode = out.status;
    out.headers.forEach((v, k) => res.setHeader(k, v));
    return res.end(Buffer.from(await out.arrayBuffer()));
  }
  // Same rewrite as public/_redirects on Cloudflare Pages.
  const path = /^\/r\/[^/.]+\/?$/.test(url.pathname) ? '/r/index.html' : url.pathname;
  let file = normalize(join(dist, decodeURIComponent(path)));
  if (!file.startsWith(dist)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`ready on http://127.0.0.1:${port}`));
