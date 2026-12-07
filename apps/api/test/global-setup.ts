import { execSync } from 'node:child_process';
import path from 'node:path';

/** Applies migrations (incl. RLS policies) to the test database once per run. */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://splec_app:splec_app@localhost:54329/splec_test';
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url, DIRECT_DATABASE_URL: url },
    stdio: 'pipe',
  });
}
