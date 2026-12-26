import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

class ProvisionError extends Error {}

function originFrom(value) {
  let url;
  try { url = new URL(value); } catch { throw new ProvisionError('Enter a valid Elqyra origin.'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new ProvisionError('Use an HTTPS origin without a path, credentials, query, or fragment (HTTP is allowed only on localhost).');
  }
  return url.origin;
}

function display(value) {
  return String(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '?').slice(0, 120);
}

export async function provision({ ask, secret, write, request = fetch }) {
  const origin = originFrom((await ask('Elqyra origin (for example https://example.com): ')).trim());
  if (origin.startsWith('https:') && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new ProvisionError('TLS certificate verification must be enabled.');
  }
  write(`Connecting to ${origin}\n`);
  if ((await ask('Type TRUST to confirm this is your Elqyra server: ')).trim() !== 'TRUST') throw new ProvisionError('Configuration cancelled.');
  const email = (await ask('Owner email: ')).trim();
  let password = await secret('Owner password (hidden): ');
  let cookie;
  let token;
  let completed = false;
  let failed = false;

  async function call(path, { method = 'GET', body, authorization, refreshCookie } = {}) {
    let response;
    try {
      response = await request(`${origin}/api/v1${path}`, {
        method,
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(authorization ? { authorization: `Bearer ${authorization}` } : {}),
          ...(refreshCookie ? { cookie: refreshCookie, 'x-splec-csrf': '1' } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ProvisionError('The Elqyra request failed. Check the origin and network; no server details were printed.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProvisionError(`Elqyra rejected the request (HTTP ${response.status}).`);
    }
    const refresh = response.headers.getSetCookie().find((item) => item.startsWith('splec_rt='));
    if (refresh) cookie = refresh.split(';', 1)[0];
    if (response.status === 204 || response.status === 205) return null;
    const reader = response.body?.getReader();
    if (!reader) throw new ProvisionError('Elqyra returned an invalid response.');
    const parts = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1_000_000) {
        await reader.cancel();
        throw new ProvisionError('Elqyra returned an oversized response.');
      }
      parts.push(value);
    }
    const text = Buffer.concat(parts).toString('utf8');
    try { return JSON.parse(text); } catch { throw new ProvisionError('Elqyra returned an invalid response.'); }
  }

  try {
    const login = await call('/auth/login', { method: 'POST', body: { email, password } });
    password = '';
    if (login?.mfaRequired) {
      const code = await secret('Six-digit MFA code (hidden): ');
      if (!/^\d{6}$/.test(code)) throw new ProvisionError('MFA code must contain six digits.');
      const result = await call('/auth/mfa/login', { method: 'POST', body: { mfaToken: login.mfaToken, code } });
      token = result?.accessToken;
    } else {
      token = login?.accessToken;
    }
    if (typeof token !== 'string' || !cookie) throw new ProvisionError('Elqyra did not provide a complete authenticated session.');

    let session = await call('/auth/me', { authorization: token });
    const memberships = Array.isArray(session?.memberships) ? session.memberships.filter((m) => m.status === 'ACTIVE') : [];
    if (!memberships.length) throw new ProvisionError('No active company memberships are available.');
    write('Active companies:\n');
    memberships.forEach((m, i) => write(`${i + 1}. ${display(m.tenantName)} (${display(m.tenantId)})\n`));
    const selected = (await ask('Company number: ')).trim();
    if (!/^[1-9]\d*$/.test(selected) || Number(selected) > memberships.length) throw new ProvisionError('Invalid company selection.');
    const company = memberships[Number(selected) - 1];
    if (session?.tenant?.id !== company.tenantId) {
      const switched = await call('/auth/switch-tenant', { method: 'POST', body: { tenantId: company.tenantId }, authorization: token });
      token = switched?.accessToken;
      if (typeof token !== 'string') throw new ProvisionError('Company switch failed.');
      session = await call('/auth/me', { authorization: token });
    }
    if (session?.tenant?.id !== company.tenantId || session.membership?.isOwner !== true ||
        !session.permissions?.includes('integrations.manage')) {
      throw new ProvisionError('The selected company requires an active owner with integration-management permission.');
    }

    const action = (await ask('Configure metrics or members? Type metrics or members: ')).trim();
    if (action !== 'metrics' && action !== 'members') throw new ProvisionError('Invalid configuration choice.');
    let projectRef;
    if (action === 'metrics') {
      projectRef = (await ask('WHERE Supabase project reference: ')).trim();
      if (!/^[a-z0-9]{20}$/.test(projectRef)) throw new ProvisionError('Invalid WHERE project reference.');
    }
    write(`Target: ${origin}; company: ${display(company.tenantName)} (${display(company.tenantId)}); action: ${action}${projectRef ? `; project: ${projectRef}` : ''}.\n`);
    if ((await ask('Type CONFIRM to continue: ')).trim() !== 'CONFIRM') throw new ProvisionError('Configuration cancelled.');
    let value = await secret(`WHERE ${action} secret (hidden): `);
    if (!/^[a-f0-9]{64}$/.test(value)) throw new ProvisionError('The WHERE secret must be 64 lowercase hexadecimal characters.');
    try {
      if (action === 'members') {
        await call('/integrations/where/members/configuration', { method: 'PUT', body: { secret: value }, authorization: token });
      } else {
        await call('/integrations/where/connect', { method: 'POST', body: { projectRef, secret: value }, authorization: token });
      }
    } finally {
      value = '';
    }
    completed = true;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    password = '';
    token = '';
    if (cookie) {
      try {
        await call('/auth/logout', { method: 'POST', refreshCookie: cookie });
      } catch {
        if (!failed) throw new ProvisionError(completed
          ? 'Configuration succeeded, but the temporary session could not be revoked. Sign out the session in account settings.'
          : 'The temporary session could not be revoked. Sign out the session in account settings.');
        write('Warning: the temporary session could not be revoked; sign it out in account settings.\n');
      }
      cookie = '';
    }
  }
  write('WHERE configuration saved.\n');
}

export function readHidden(input, output, prompt) {
  return new Promise((resolve, reject) => {
    const wasRaw = input.isRaw;
    let value = '';
    const finish = (error) => {
      input.off('data', onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write('\n');
      if (error) reject(error); else resolve(value);
      value = '';
    };
    const onData = (chunk) => {
      const chars = String(chunk);
      for (let i = 0; i < chars.length; i++) {
        const char = chars[i];
        if (char === '\u0003' || char === '\u0004') return finish(new ProvisionError('Input cancelled.'));
        if (char === '\r' || char === '\n') {
          if (i !== chars.length - 1 && !(char === '\r' && chars.slice(i) === '\r\n')) return finish(new ProvisionError('Unexpected extra input.'));
          return finish();
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ' && char !== '\u007f') value += char;
        if (value.length > 512) return finish(new ProvisionError('Input is too long.'));
      }
    };
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.on('data', onData);
    input.resume();
    output.write(prompt);
  });
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new ProvisionError('Run this command directly in a trusted interactive terminal; pipes and redirected output are not supported.');
  const ask = async (prompt) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { return await rl.question(prompt); } finally { rl.close(); }
  };
  await provision({ ask, secret: (prompt) => readHidden(process.stdin, process.stdout, prompt), write: (text) => process.stdout.write(text) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof ProvisionError ? error.message : 'Provisioning failed. No server details were printed.');
    process.exitCode = 1;
  });
}
