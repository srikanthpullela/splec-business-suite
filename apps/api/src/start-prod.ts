/**
 * Production entrypoint: optionally runs the idempotent seed (SEED_ON_START=true), then starts the API.
 * Migrations run before this via `prisma migrate deploy` (see package.json "start:prod").
 */
async function start() {
  if (process.env.SEED_ON_START === 'true') {
    const { runSeed } = await import('./seed/seed');
    await runSeed().catch((err) => console.error('Seed failed (continuing):', err));
  }
  await import('./main');
}

void start();
