/**
 * Production entrypoint (Render, Docker): starts the server, then — when SEED_ON_START=true — runs the
 * idempotent seed in the background. Listening first keeps the host's port/health checks happy even on
 * very small instances where creating the demo company takes a while.
 * Migrations run before this via `prisma migrate deploy` (see render.yaml / Dockerfile).
 */
import { bootstrap } from './main';

async function start() {
  await bootstrap();
  if (process.env.SEED_ON_START === 'true') {
    const { runSeed } = await import('./seed/seed');
    runSeed().catch((err) => console.error('Seed failed (the server keeps running):', err));
  }
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
