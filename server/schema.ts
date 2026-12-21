// D1 schema, created on first use. schema.sql mirrors this (a test keeps them equal).
const ready = new WeakSet<D1Database>();

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tenants (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  config TEXT NOT NULL,
  origins TEXT NOT NULL DEFAULT '[]',
  ics_hash TEXT,
  demo INTEGER NOT NULL DEFAULT 0,
  demo_day TEXT,
  swept INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  pw TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  UNIQUE (tenant_id, username)
)`,
  `CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL,
  created INTEGER NOT NULL,
  seen INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  dur INTEGER NOT NULL,
  party INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  zone TEXT,
  service TEXT,
  chips TEXT NOT NULL DEFAULT '[]',
  extras TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  owner_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  token_hash TEXT,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS bookings_tenant_date ON bookings (tenant_id, date, time)`,
  `CREATE TABLE IF NOT EXISTS rl (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  exp INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS rl_exp ON rl (exp)`,
];

export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  ready.add(db);
}
