// Prints the SQL that adds a business and its owner login to D1.
//   npm run tenant -- tenants/bar-pepe.json > /tmp/bar-pepe.sql
//   npm run tenant -- tenants/bar-pepe.json --reset   (forgotten password: new temporary one)
// Paste the SQL in Cloudflare → D1 → reservas → Console (or `wrangler d1 execute`).
// The owner's first password is printed to stderr once; they must change it on first login.
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const file = process.argv[2];
if (!file) {
  console.error('usage: npm run tenant -- tenants/<slug>.json');
  process.exit(1);
}
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
const { configProblems, SLUG } = await vite.ssrLoadModule('/server/config.ts');
const { hashPassword } = await vite.ssrLoadModule('/server/password.ts');
await vite.close();

const t = JSON.parse(readFileSync(file, 'utf8'));
const errors = [];
if (typeof t.slug !== 'string' || !SLUG.test(t.slug) || t.slug === 'demo') errors.push('slug (a-z, 0-9, guiones; "demo" está reservado)');
if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 80) errors.push('name');
if (typeof t.username !== 'string' || !/^[a-z0-9._-]{3,40}$/.test(t.username)) errors.push('username (3-40, minúsculas)');
if (!Array.isArray(t.origins) || !t.origins.every((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(o))) errors.push('origins (https://dominio, sin barra final)');
errors.push(...configProblems(t.config).map((p) => `config.${p}`));
if (errors.length) {
  console.error('Config no válida:\n - ' + errors.join('\n - '));
  process.exit(1);
}

// 4 groups of 5 letters/digits without look-alikes: easy to dictate by phone.
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const bytes = randomBytes(20);
const password = Array.from({ length: 4 }, (_, g) => Array.from({ length: 5 }, (_, i) => alphabet[bytes[g * 5 + i] % alphabet.length]).join('')).join('-');
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const now = Math.floor(Date.now() / 1000);

const reset = process.argv.includes('--reset');
const hash = await hashPassword(password);
if (reset) {
  const user = `(SELECT id FROM users WHERE username = ${q(t.username)} AND tenant_id = (SELECT id FROM tenants WHERE slug = ${q(t.slug)}))`;
  console.log(`-- New first password for ${t.username} (${t.slug})`);
  console.log(`UPDATE users SET pw = ${q(hash)}, must_change = 1, fails = 0, locked_until = 0 WHERE id = ${user};`);
  console.log(`DELETE FROM sessions WHERE user_id = ${user};`);
  console.error(`\nContraseña temporal de ${t.username}: ${password}\n(La cambia al entrar.)`);
  process.exit(0);
}
console.log(`-- ${t.name} (${t.slug})`);
console.log(
  `INSERT INTO tenants (slug, name, config, origins, demo, created) VALUES (${q(t.slug)}, ${q(t.name)}, ${q(JSON.stringify(t.config))}, ${q(JSON.stringify(t.origins))}, 0, ${now});`,
);
console.log(
  `INSERT INTO users (tenant_id, username, pw, must_change, created) SELECT id, ${q(t.username)}, ${q(hash)}, 1, ${now} FROM tenants WHERE slug = ${q(t.slug)};`,
);
console.error(`\nPrimera contraseña de ${t.username}: ${password}\n(Dísela en persona o por teléfono. La cambia al entrar.)`);
