import { CryptoService } from './crypto.service';
import { resetEnvCache } from '../config/env';

describe('CryptoService', () => {
  beforeAll(() => {
    process.env.DATABASE_URL ??= 'postgresql://x@localhost/x';
    process.env.JWT_ACCESS_SECRET ??= 'unit-test-secret-unit-test-secret-1234';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
    resetEnvCache();
  });

  it('round-trips secrets with AES-256-GCM and random IVs', () => {
    const c = new CryptoService();
    const a = c.encrypt('xoxb-secret-token');
    const b = c.encrypt('xoxb-secret-token');
    expect(a).not.toEqual(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(c.decrypt(a)).toBe('xoxb-secret-token');
  });

  it('rejects tampered ciphertext', () => {
    const c = new CryptoService();
    const enc = c.encrypt('payload');
    const raw = Buffer.from(enc.slice(3), 'base64');
    raw[raw.length - 1] ^= 0xff;
    expect(() => c.decrypt(`v1:${raw.toString('base64')}`)).toThrow();
  });

  it('derives a 32-byte key from non-base64 secrets', () => {
    process.env.ENCRYPTION_KEY = 'a-long-high-entropy-secret-that-is-not-base64!!';
    resetEnvCache();
    const c = new CryptoService();
    expect(c.decrypt(c.encrypt('ok'))).toBe('ok');
  });

  it('hashes tokens deterministically and compares in constant time', () => {
    const c = new CryptoService();
    expect(c.sha256('abc')).toBe(c.sha256('abc'));
    expect(c.safeEqual('abc', 'abc')).toBe(true);
    expect(c.safeEqual('abc', 'abd')).toBe(false);
    expect(c.randomToken().length).toBeGreaterThanOrEqual(43);
  });
});
