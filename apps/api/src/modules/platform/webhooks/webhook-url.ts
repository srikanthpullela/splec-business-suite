import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_URL_LENGTH = 2048;

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

/** True for loopback, private, link-local, CGNAT, multicast, reserved and unspecified addresses. */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const n = ipv4ToInt(address);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (version === 6) {
    const a = address.toLowerCase().replace(/^\[|\]$/g, '');
    if (a === '::' || a === '::1') return true;
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    const first = parseInt(a.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // multicast
    if (a.startsWith('64:ff9b:') || a.startsWith('2001:db8:')) return true;
    return false;
  }
  return true;
}

/**
 * Validates a webhook target URL. In production only https is allowed and hosts that
 * resolve to private/loopback/link-local ranges are rejected (SSRF guard). Re-checked
 * at send time to defeat DNS rebinding.
 */
export async function assertSafeWebhookUrl(raw: string, opts: { production: boolean; resolve?: (host: string) => Promise<string[]> }): Promise<URL> {
  const fail = (message: string) => new BadRequestException({ message, code: 'INVALID_WEBHOOK_URL' });
  if (raw.length > MAX_URL_LENGTH) throw fail('URL is too long (max 2048 characters)');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw fail('Enter a valid URL');
  }
  if (url.username || url.password) throw fail('URLs with embedded credentials are not allowed');
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw fail('Only http(s) URLs are supported');
  if (!opts.production) return url;
  if (url.protocol !== 'https:') throw fail('Webhook URLs must use https');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw fail('Webhook URLs must point to a public host');
  }
  const resolve = opts.resolve ?? (async (h: string) => (await lookup(h, { all: true, verbatim: true })).map((r) => r.address));
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch {
    throw fail(`Could not resolve host ${host}`);
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) throw fail('Webhook URLs must point to a public host (private and loopback addresses are blocked)');
  return url;
}
