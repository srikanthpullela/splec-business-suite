import { githubSignature, verifyGithubSignature } from './github-signature';

describe('GitHub webhook signature', () => {
  const secret = 'It\'s a Secret to Everybody';
  const body = 'Hello, World!';

  it('matches the example published in the GitHub docs', () => {
    expect(githubSignature(secret, body)).toBe('sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17');
  });

  it('verifies the exact raw bytes with the shared secret', () => {
    const header = githubSignature(secret, Buffer.from(body));
    expect(verifyGithubSignature(Buffer.from(body), secret, header)).toBe(true);
    expect(verifyGithubSignature(body, secret, ` ${header} `)).toBe(true);
  });

  it('rejects a wrong secret, a modified body, other formats and missing values', () => {
    const header = githubSignature(secret, body);
    expect(verifyGithubSignature(body, 'other secret', header)).toBe(false);
    expect(verifyGithubSignature(`${body} `, secret, header)).toBe(false);
    expect(verifyGithubSignature(body, secret, header.replace('sha256=', 'sha1='))).toBe(false);
    expect(verifyGithubSignature(body, secret, header.slice(0, -2))).toBe(false);
    expect(verifyGithubSignature(body, secret, header.toUpperCase())).toBe(false);
    expect(verifyGithubSignature(body, secret, undefined)).toBe(false);
    expect(verifyGithubSignature(body, null, header)).toBe(false);
  });
});
