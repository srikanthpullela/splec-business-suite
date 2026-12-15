import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  /** 32 random bytes as base64 (preferred) or any high-entropy secret of ≥32 chars (SHA-256 derived). */
  ENCRYPTION_KEY: z.string().min(32, 'ENCRYPTION_KEY must be at least 32 characters (32 random bytes, base64)'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  SMTP_URL: z.string().optional().default(''),
  MAIL_FROM: z.string().default('Elqyra <no-reply@elqyra.com>'),
  WEB_DIST_DIR: z.string().optional(),
  OUTBOX_POLL_MS: z.coerce.number().int().min(0).default(2000),
  /** Most file storage (uploaded images and attachments, kept in the database) one company may use. */
  FILE_STORAGE_LIMIT_MB: z.coerce.number().int().min(1).default(500),
  /** Size of the database plan (Neon free: 1 GB); only shown on the platform overview. */
  DATABASE_STORAGE_LIMIT_MB: z.coerce.number().int().min(1).default(1024),
  LOG_EMAILS: bool,
  DEMO_LOGIN_ENABLED: bool,
  DEMO_LOGIN_EMAIL: z.string().default('demo@demo.elqyra.com'),
  REGISTRATION_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
  SWAGGER_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v !== 'false'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

/** Parses and validates process.env once. Fails fast with a readable message. */
export function loadEnv(): AppEnv {
  if (cached) return cached;
  // Render (and similar hosts) expose the public URL; use it for links/CORS when not set explicitly.
  const external = process.env.RENDER_EXTERNAL_URL;
  if (external) {
    process.env.APP_URL ??= external;
    process.env.CORS_ORIGINS ??= external;
  }
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === 'production') {
    if (parsed.data.JWT_ACCESS_SECRET.includes('change-me')) throw new Error('Set a real JWT_ACCESS_SECRET in production');
    if (parsed.data.ENCRYPTION_KEY === 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM=')
      throw new Error('Set a real ENCRYPTION_KEY in production');
  }
  cached = parsed.data;
  return cached;
}

export function resetEnvCache() {
  cached = null;
}
