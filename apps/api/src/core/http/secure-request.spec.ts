import { resetEnvCache } from '../config/env';
import { isSecureRequest } from './secure-request';

describe('isSecureRequest', () => {
  const original = { ...process.env };

  const useEnv = (nodeEnv: 'development' | 'production') => {
    process.env.NODE_ENV = nodeEnv;
    process.env.DATABASE_URL = 'postgresql://x@localhost/x';
    process.env.JWT_ACCESS_SECRET = 'unit-test-secret-unit-test-secret-1234';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    resetEnvCache();
  };

  afterAll(() => {
    process.env = original;
    resetEnvCache();
  });

  it('trusts HTTPS reported by the connection or a trusted proxy', () => {
    useEnv('development');
    expect(isSecureRequest({ secure: true, hostname: 'localhost' })).toBe(true);
    expect(isSecureRequest({ secure: true, hostname: 'demo.example.com' })).toBe(true);
  });

  it('treats plain-HTTP localhost as insecure in every mode (local demos keep working)', () => {
    useEnv('production');
    expect(isSecureRequest({ secure: false, hostname: 'localhost' })).toBe(false);
    expect(isSecureRequest({ secure: false, hostname: '127.0.0.1' })).toBe(false);
  });

  it('assumes HTTPS for public hosts in production even without proxy headers', () => {
    useEnv('production');
    expect(isSecureRequest({ secure: false, hostname: 'elqyra.onrender.com' })).toBe(true);
    useEnv('development');
    expect(isSecureRequest({ secure: false, hostname: 'elqyra.onrender.com' })).toBe(false);
  });
});
