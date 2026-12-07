import { createHmac, timingSafeEqual } from 'node:crypto';

/** `X-Hub-Signature-256` value GitHub sends: `sha256=` + hex HMAC-SHA256 of the raw request body. */
export function githubSignature(secret: string, rawBody: Buffer | string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

/** Constant-time check of a GitHub webhook signature over the exact bytes received. */
export function verifyGithubSignature(rawBody: Buffer | string, secret: string | null | undefined, header: string | null | undefined): boolean {
  if (!secret || !header) return false;
  const expected = Buffer.from(githubSignature(secret, rawBody), 'utf8');
  const received = Buffer.from(header.trim(), 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
