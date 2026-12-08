import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import fs from 'node:fs';
import path from 'node:path';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { loadEnv } from './core/config/env';

/** Minimal .env loader: never overrides variables already set by the environment. */
function loadDotEnv(file = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

/** Starts the HTTP server and resolves once it is listening. */
export async function bootstrap() {
  loadDotEnv();
  const env = loadEnv();
  // rawBody: lets webhook receivers verify provider signatures over the exact bytes received.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  configureApp(app);
  await app.listen(env.PORT, '0.0.0.0');
  console.log(`🚀 Elqyra API listening on http://localhost:${env.PORT}/api/v1  (docs: /api/docs)`);
  return app;
}

if (require.main === module) void bootstrap();
