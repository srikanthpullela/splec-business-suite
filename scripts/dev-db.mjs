// Local development PostgreSQL without Docker or a system install.
// Starts an embedded PostgreSQL 17 server (binaries from the `embedded-postgres` npm package)
// with data in .local/pgdata, and ensures the non-superuser app role + databases exist.
// The app role is NOT a superuser and has NOBYPASSRLS, so Row-Level Security is enforced
// exactly as it is on managed Postgres (Neon / Supabase / Render).
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, '.local', 'pgdata');
const port = Number(process.env.DEV_PG_PORT || 54329);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  onLog: () => {},
  onError: (err) => console.error('[postgres]', String(err).trim()),
});

const fresh = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));
if (fresh) {
  fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  await pg.initialise();
}
await pg.start();

const client = pg.getPgClient('postgres', 'localhost');
await client.connect();
const role = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'splec_app'");
if (!role.rowCount) {
  await client.query("CREATE ROLE splec_app LOGIN PASSWORD 'splec_app' NOSUPERUSER NOBYPASSRLS CREATEDB");
}
for (const db of ['splec', 'splec_test']) {
  const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
  if (!exists.rowCount) await client.query(`CREATE DATABASE ${db} OWNER splec_app`);
}
await client.end();

console.log(`\n✔ PostgreSQL ready on localhost:${port}`);
console.log(`  DATABASE_URL=postgresql://splec_app:splec_app@localhost:${port}/splec`);
console.log('  Press Ctrl+C to stop.\n');

const stop = async () => {
  try {
    await pg.stop();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
