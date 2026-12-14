/**
 * Database seed (idempotent).
 *
 *   npm run db:seed -w @splec/api
 *
 * 1. Ensures SaaS plans exist.
 * 2. Ensures the Platform Super Admin (SEED_ADMIN_EMAIL) exists and owns the real
 *    "Elqyra" company (created empty — it's a real tenant, not demo data). If no user has
 *    SEED_ADMIN_EMAIL but a platform admin already exists, that admin is used instead, so
 *    changing either email never creates a second admin and company (see seed-admin.ts).
 * 3. When SEED_DEMO_DATA=true, creates the clearly-labelled demo company
 *    "Nimbus Digital (Demo)" (tenants.is_demo = true) with realistic sample data and
 *    demo users that share SEED_DEMO_PASSWORD, so people you share the app with can
 *    explore every role.
 * 4. Gives the platform admin's companies and the demo company an open-ended plan
 *    instead of a trial (see complimentary-plans.ts).
 */
import 'reflect-metadata';

import { Logger, type LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppModule } from '../app.module';
import { resetEnvCache } from '../core/config/env';
import { PasswordService } from '../core/auth/password.service';
import { Db } from '../core/db/db.service';
import { CompaniesService } from '../modules/companies/companies.service';
import { ensureComplimentaryPlans } from './complimentary-plans';
import { seedDemoData } from './demo-data';
import { findSeedAdmin } from './seed-admin';

function loadDotEnv(file = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

function strongPassword() {
  return `Sp-${randomBytes(9).toString('base64url')}9a`;
}

export async function runSeed() {
  loadDotEnv();
  // The seed's own app context must not poll the outbox; restore the setting afterwards so a server
  // running in the same process (start-prod) keeps dispatching events.
  const previousPoll = process.env.OUTBOX_POLL_MS;
  process.env.OUTBOX_POLL_MS = '0';
  resetEnvCache();
  try {
    await seed();
  } finally {
    if (previousPoll === undefined) delete process.env.OUTBOX_POLL_MS;
    else process.env.OUTBOX_POLL_MS = previousPoll;
    resetEnvCache();
  }
}

const DEFAULT_LOG_LEVELS: LogLevel[] = ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'];

/**
 * Nest applies the `logger` option process-wide and never restores it, so without the reset below a
 * server running in this process (start-prod) would silently drop every info-level log (such as
 * "SMTP accepted sprint ticket email") once the seed had run.
 */
async function createQuietContext() {
  try {
    return await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  } finally {
    Logger.overrideLogger(DEFAULT_LOG_LEVELS);
  }
}

async function seed() {
  const app = await createQuietContext();
  const db = app.get(Db);
  const passwords = app.get(PasswordService);
  const companies = app.get(CompaniesService);
  await companies.ensurePlans();

  // ── Platform admin + real company ──────────────────────────────
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || 'admin@elqyra.com').toLowerCase();
  const found = await findSeedAdmin(db.prisma, adminEmail);
  let admin = found.admin;
  let generatedAdminPassword: string | null = null;
  if (admin && found.fallback) {
    console.warn(
      `⚠ No user has SEED_ADMIN_EMAIL (${adminEmail}), so the seed uses the existing platform admin ${admin.email} instead of creating another admin and company. Make the two emails match to silence this warning.`,
    );
  } else if (!admin) {
    const pwd = process.env.SEED_ADMIN_PASSWORD || (generatedAdminPassword = strongPassword());
    admin = await db.prisma.user.create({
      data: {
        email: adminEmail,
        firstName: 'Elqyra',
        lastName: 'Admin',
        passwordHash: await passwords.hash(pwd),
        platformRole: 'SUPER_ADMIN',
        emailVerifiedAt: new Date(),
      },
    });
  } else if (admin.platformRole !== 'SUPER_ADMIN') {
    admin = await db.prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'SUPER_ADMIN' } });
  }
  const adminMemberships = await db.user(admin.id, (tx) => tx.membership.count({ where: { userId: admin!.id } }));
  if (adminMemberships === 0) {
    await db.transaction(async (tx) => {
      const { tenant } = await companies.provisionTenant(tx, {
        userId: admin!.id,
        company: { name: 'Elqyra', businessType: 'SOFTWARE_DEVELOPMENT', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata' },
      });
      await tx.companyProfile.update({
        where: { tenantId: tenant.id },
        data: {
          legalName: 'Elqyra',
          email: 'info@elqyra.com',
          website: 'https://elqyra.com',
          logoUrl: 'https://elqyra.com/assets/elqyra-mark-512.png',
          brandColor: '#0f3b45',
          state: 'Karnataka',
          stateCode: '29',
          city: 'Bengaluru',
          invoicePrefix: 'ELQ',
        },
      });
      await tx.user.update({ where: { id: admin!.id }, data: { lastTenantId: tenant.id } });
    }, { timeoutMs: 120_000 });
  }

  // ── Demo company ───────────────────────────────────────────────
  let demoSummary: string | null = null;
  if ((process.env.SEED_DEMO_DATA ?? 'true') === 'true') {
    demoSummary = await seedDemoData(app, process.env.SEED_DEMO_PASSWORD || 'ElqyraDemo@2026');
  }

  // ── Open-ended plans for the operator's and demo companies ─────
  const complimentary = await ensureComplimentaryPlans(db, admin.id);

  await app.close();

  console.log('\n✔ Seed complete');
  console.log(`  Platform admin: ${admin.email}${generatedAdminPassword ? `  password: ${generatedAdminPassword}  (shown once — change it after signing in)` : ''}`);
  if (complimentary.length) console.log(`  Trial replaced with an open-ended plan: ${complimentary.join(', ')}`);
  if (demoSummary) console.log(demoSummary);
}

if (require.main === module) {
  runSeed().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
