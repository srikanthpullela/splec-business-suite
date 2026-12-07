// Environment for e2e tests: separate database (splec_test), no outbox polling, no SMTP.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://splec_app:splec_app@localhost:54329/splec_test';
process.env.DIRECT_DATABASE_URL = process.env.DATABASE_URL;
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.OUTBOX_POLL_MS = '0';
process.env.SMTP_URL = '';
process.env.SWAGGER_ENABLED = 'false';
process.env.APP_URL = 'http://localhost:5173';
// Prisma Client auto-loads apps/api/.env for unset variables — pin everything tests depend on.
process.env.DEMO_LOGIN_ENABLED = 'false';
process.env.REGISTRATION_ENABLED = 'true';
process.env.SEED_ON_START = 'false';
