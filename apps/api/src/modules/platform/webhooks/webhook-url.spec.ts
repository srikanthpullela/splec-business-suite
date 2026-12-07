import { assertSafeWebhookUrl, isPrivateAddress } from './webhook-url';
import { signWebhookPayload } from './webhook-signature';
import { createHmac } from 'node:crypto';

describe('webhook URL guard', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1'])(
    'flags %s as private',
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111'])('allows public %s', (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it('allows http outside production', async () => {
    await expect(assertSafeWebhookUrl('http://127.0.0.1:3000/hook', { production: false })).resolves.toBeInstanceOf(URL);
  });

  it('requires https and public hosts in production', async () => {
    const resolve = async (h: string) => (h === 'evil.example' ? ['10.0.0.5'] : ['93.184.216.34']);
    await expect(assertSafeWebhookUrl('http://example.com/hook', { production: true, resolve })).rejects.toThrow(/https/);
    await expect(assertSafeWebhookUrl('https://evil.example/hook', { production: true, resolve })).rejects.toThrow(/public host/);
    await expect(assertSafeWebhookUrl('https://169.254.169.254/latest', { production: true, resolve })).rejects.toThrow(/public host/);
    await expect(assertSafeWebhookUrl('https://localhost/hook', { production: true, resolve })).rejects.toThrow(/public host/);
    await expect(assertSafeWebhookUrl('https://example.com/hook', { production: true, resolve })).resolves.toBeInstanceOf(URL);
  });

  it('signs payloads as t=<ts>,v1=<hmac>', () => {
    const sig = signWebhookPayload('whsec_abc', '{"a":1}', 1700000000);
    const expected = createHmac('sha256', 'whsec_abc').update('1700000000.{"a":1}').digest('hex');
    expect(sig).toBe(`t=1700000000,v1=${expected}`);
  });
});
