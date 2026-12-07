import type { Request } from 'express';
import { loadEnv } from '../config/env';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * True when the browser reached the app over HTTPS — directly or through a TLS-terminating proxy
 * that sets `X-Forwarded-Proto` (Render, Cloudflare Tunnel; `trust proxy` is enabled). In production
 * every non-loopback host is treated as HTTPS even if the proxy omits that header.
 *
 * Transport-dependent protections (Secure cookies, HSTS, `upgrade-insecure-requests`) use this, so
 * one build works both on plain-HTTP localhost and behind HTTPS without breaking either.
 */
export function isSecureRequest(req: Pick<Request, 'secure' | 'hostname'>): boolean {
  if (req.secure) return true;
  return loadEnv().NODE_ENV === 'production' && !LOOPBACK_HOSTS.has(req.hostname);
}
