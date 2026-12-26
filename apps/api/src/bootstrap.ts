import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './core/config/env';
import { requestContextStorage } from './core/context/request-context';
import { isSecureRequest } from './core/http/secure-request';

/** Locates the built web app (apps/web/dist) for single-service deployments. */
function resolveWebDist(): string | null {
  const env = loadEnv();
  const candidates = [env.WEB_DIST_DIR, path.resolve(process.cwd(), '../web/dist'), path.resolve(__dirname, '../../../web/dist')];
  for (const c of candidates) if (c && fs.existsSync(path.join(c, 'index.html'))) return c;
  return null;
}

/** CSP hashes for inline <script> blocks in index.html (e.g. the no-flash theme script). */
function inlineScriptHashes(indexHtml: string): string[] {
  const hashes: string[] = [];
  for (const m of indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (m[1].trim()) hashes.push(`'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  }
  return hashes;
}

/** Shared HTTP setup for main.ts and e2e tests. */
export function configureApp(app: NestExpressApplication) {
  const env = loadEnv();
  const logger = new Logger('Bootstrap');
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Request context (request id, ip, user agent; auth is attached by the AuthGuard).
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', requestId);
    requestContextStorage.run({ requestId, ip: req.ip, userAgent: req.headers['user-agent'] }, () => next());
  });
  app.use('/api/v1/integrations/where/members', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/v1/integrations/where', (req: Request, res: Response, next: NextFunction) => {
    const isCredentialWrite = (req.method === 'POST' && /^\/connect\/?$/i.test(req.path)) ||
      (req.method === 'PUT' && /^\/members\/configuration\/?$/i.test(req.path));
    if (isCredentialWrite && (req.get('Origin') || req.get('Sec-Fetch-Site'))) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({ statusCode: 403, error: 'Forbidden', message: 'Provision WHERE credentials from a trusted backend client.' });
      return;
    }
    next();
  });

  const webDist = resolveWebDist();
  const indexHtmlPath = webDist ? path.join(webDist, 'index.html') : null;
  const scriptHashes = indexHtmlPath ? inlineScriptHashes(fs.readFileSync(indexHtmlPath, 'utf8')) : [];
  const csp = {
    // Razorpay Checkout (client payments) loads its script and an iframe from razorpay.com.
    'script-src': ["'self'", 'https://checkout.razorpay.com', ...scriptHashes],
    'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", 'https://*.razorpay.com'],
    'frame-ancestors': ["'none'"],
  };
  // Transport-dependent headers are chosen per request: HTTPS visitors get HSTS and
  // upgrade-insecure-requests; plain-HTTP localhost (local demo/dev) must not, or it breaks.
  const strictHttps = helmet({
    contentSecurityPolicy: { useDefaults: true, directives: { ...csp, 'upgrade-insecure-requests': [] } },
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: { maxAge: 15552000, includeSubDomains: true },
  });
  const strictHttp = helmet({
    contentSecurityPolicy: { useDefaults: true, directives: { ...csp, 'upgrade-insecure-requests': null } },
    crossOriginEmbedderPolicy: false,
    strictTransportSecurity: false,
  });
  const relaxed = helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false });
  app.use((req: Request, res: Response, next: NextFunction) =>
    (req.path.startsWith('/api/docs') ? relaxed : isSecureRequest(req) ? strictHttps : strictHttp)(req, res, next),
  );

  app.use(cookieParser());
  // Inbound provider webhooks (GitHub pushes can be large) get a bigger limit and keep the raw
  // bytes for signature verification; every other route stays at 1 MB.
  app.use(
    '/api/v1/webhooks',
    json({ limit: '10mb', verify: (req: Request & { rawBody?: Buffer }, _res, buf) => { req.rawBody = buf; } }),
  );
  app.useBodyParser('json', { limit: '1mb' });
  const origins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  app.enableCors({ origin: origins, credentials: true, allowedHeaders: ['Content-Type', 'Authorization', 'X-Splec-CSRF', 'X-Request-Id', 'Idempotency-Key'] });
  app.setGlobalPrefix('api/v1');

  if (env.SWAGGER_ENABLED) {
    const config = new DocumentBuilder()
      .setTitle('Elqyra Business Suite API')
      .setDescription(
        'REST API for Elqyra Business Suite. Authenticate with `POST /api/v1/auth/login`, then send `Authorization: Bearer <accessToken>`. All business data is scoped to the company in the access token.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, { jsonDocumentUrl: 'api/docs/openapi.json' });
  }

  if (webDist && indexHtmlPath) {
    app.useStaticAssets(webDist, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } });
    app.use((req: Request, res: Response, next: NextFunction) => {
      if ((req.method === 'GET' || req.method === 'HEAD') && !req.path.startsWith('/api/') && req.accepts('html')) {
        res.setHeader('Cache-Control', 'no-cache');
        // `root` keeps the dotfile check relative to the build dir, so builds under e.g. .local/ work.
        return res.sendFile('index.html', { root: webDist });
      }
      next();
    });
    logger.log(`Serving web app from ${webDist}`);
  }
  app.enableShutdownHooks();
}
