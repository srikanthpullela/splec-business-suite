#!/usr/bin/env node
/**
 * Run Splec Business Suite on this computer and share it with a temporary public HTTPS link.
 *
 *   npm run demo                    local (http://localhost:4000) + public link (Cloudflare quick tunnel)
 *   npm run demo -- --local         local only
 *   npm run demo -- --build         rebuild everything before starting
 *   npm run demo -- --allow-sleep   macOS: let the computer sleep while the demo runs
 *   npm run demo -- --no-demo-login hide "Explore the demo company" on the sign-in page
 *   DEMO_PORT=4100 npm run demo     use another port
 *
 * It starts the embedded PostgreSQL (unless one is already running), builds the app if needed,
 * applies migrations, runs the idempotent seed (platform admin + demo company), snapshots the build
 * into .local/demo-<port>/ (so later rebuilds don't disturb a running demo), starts the server and
 * opens a Cloudflare quick tunnel (no account needed). Crashed processes are restarted.
 * Keep the window open — Ctrl+C stops everything this command started.
 *
 * The public link only works while this command runs and the computer is awake and online, and it
 * changes whenever the tunnel restarts. For a permanent link, deploy to Render (docs/12-deployment.md).
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = new Set(process.argv.slice(2));
if (argv.has('--help') || argv.has('-h')) {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

const LOCAL_ONLY = argv.has('--local');
const PORT = Number(process.env.DEMO_PORT || 4000);
const DB_PORT = Number(process.env.DEV_PG_PORT || 54329);
const LOCAL_DIR = path.join(root, '.local');
const LOG_DIR = path.join(LOCAL_DIR, 'logs');
const logPath = (name) => path.join(LOG_DIR, `${name}-${PORT}.log`);
const logLabel = (name) => `.local/logs/${name}-${PORT}.log`;
const API_DIR = path.join(root, 'apps', 'api');
const SNAPSHOT = path.join(LOCAL_DIR, `demo-${PORT}`);
const LOCAL_URL = `http://localhost:${PORT}`;
const DEV_ENCRYPTION_KEY = 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM=';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const c = { dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m` };
const step = (msg) => console.log(`${c.cyan('▸')} ${msg}`);
const warn = (msg) => console.warn(`\x1b[33m!\x1b[0m ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────── helpers ───────────────────────────

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(1000, () => done(false));
  });
}

async function waitFor(check, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function runStep(title, cmd, args, opts = {}) {
  step(title);
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32', ...opts });
  if (r.status !== 0) throw new Error(`${title.replace(/…$/, '')} failed (exit code ${r.status})`);
}

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Ensures apps/api/.env exists and never runs a public demo with the well-known development JWT secret. */
function ensureEnvFile() {
  const envPath = path.join(API_DIR, '.env');
  if (!fs.existsSync(envPath)) {
    fs.copyFileSync(path.join(API_DIR, '.env.example'), envPath);
    step('Created apps/api/.env from .env.example');
  }
  let text = fs.readFileSync(envPath, 'utf8');
  const jwt = parseEnv(text).JWT_ACCESS_SECRET ?? '';
  if (jwt.length < 32 || jwt.includes('change-me')) {
    const value = crypto.randomBytes(48).toString('base64url');
    text = /^JWT_ACCESS_SECRET=.*$/m.test(text)
      ? text.replace(/^JWT_ACCESS_SECRET=.*$/m, `JWT_ACCESS_SECRET=${value}`)
      : `${text.trimEnd()}\nJWT_ACCESS_SECRET=${value}\n`;
    fs.writeFileSync(envPath, text);
    step('Generated a private JWT_ACCESS_SECRET in apps/api/.env (existing sign-ins were reset)');
  }
  return { ...parseEnv(text), ...process.env };
}

function needsBuild() {
  return (
    argv.has('--build') ||
    !fs.existsSync(path.join(root, 'packages', 'shared', 'dist', 'index.js')) ||
    !fs.existsSync(path.join(API_DIR, 'dist', 'src', 'main.js')) ||
    !fs.existsSync(path.join(root, 'apps', 'web', 'dist', 'index.html'))
  );
}

/** Copies the current build aside so rebuilding the repo never changes a running demo mid-flight. */
function snapshotBuild() {
  fs.rmSync(SNAPSHOT, { recursive: true, force: true });
  fs.mkdirSync(SNAPSHOT, { recursive: true });
  fs.cpSync(path.join(API_DIR, 'dist'), path.join(SNAPSHOT, 'api'), { recursive: true });
  fs.cpSync(path.join(root, 'apps', 'web', 'dist'), path.join(SNAPSHOT, 'web'), { recursive: true });
}

async function ensureCloudflared() {
  if (process.env.CLOUDFLARED_BIN) return process.env.CLOUDFLARED_BIN;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim().split(/\r?\n/)[0];
  const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const local = path.join(LOCAL_DIR, 'bin', exe);
  if (fs.existsSync(local)) return local;

  const arch = { arm64: 'arm64', x64: 'amd64' }[os.arch()];
  const asset = {
    darwin: `cloudflared-darwin-${arch}.tgz`,
    linux: `cloudflared-linux-${arch}`,
    win32: `cloudflared-windows-${arch}.exe`,
  }[process.platform];
  if (!arch || !asset) throw new Error('Install cloudflared (https://github.com/cloudflare/cloudflared) or run with --local');
  step(`Downloading cloudflared (${asset})…`);
  const res = await fetch(`https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`);
  if (!res.ok) throw new Error(`Could not download cloudflared (HTTP ${res.status}) — install it or run with --local`);
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const buf = Buffer.from(await res.arrayBuffer());
  if (asset.endsWith('.tgz')) {
    const tgz = `${local}.tgz`;
    fs.writeFileSync(tgz, buf);
    const r = spawnSync('tar', ['-xzf', tgz, '-C', path.dirname(local)]);
    fs.rmSync(tgz, { force: true });
    if (r.status !== 0) throw new Error('Could not unpack cloudflared');
  } else {
    fs.writeFileSync(local, buf);
  }
  fs.chmodSync(local, 0o755);
  return local;
}

// ─────────────────────────── supervised processes ───────────────────────────

/** name → { proc, expectedExit } */
const procs = new Map();
const crashes = new Map();
let stopping = false;
let publicUrl = null;
let cloudflared = null;
let apiEnvBase = {};

function launch(name, cmd, args, { cwd = root, env = process.env, onData, onUnexpectedExit } = {}) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const logFile = fs.createWriteStream(logPath(name), { flags: 'a' });
  const proc = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const entry = { proc, expectedExit: false };
  procs.set(name, entry);
  const pipe = (chunk) => {
    logFile.write(chunk);
    onData?.(chunk.toString());
  };
  proc.stdout.on('data', pipe);
  proc.stderr.on('data', pipe);
  proc.on('exit', (code, signal) => {
    logFile.end();
    if (stopping || entry.expectedExit) return;
    warn(`${name} stopped unexpectedly (${signal ?? `exit ${code}`}) — see ${logLabel(name)}`);
    onUnexpectedExit?.();
  });
  return entry;
}

function stop(name) {
  const entry = procs.get(name);
  if (!entry || entry.proc.exitCode !== null || entry.proc.signalCode !== null) return Promise.resolve();
  entry.expectedExit = true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      entry.proc.kill('SIGKILL');
      resolve();
    }, 10_000);
    entry.proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    entry.proc.kill('SIGTERM');
  });
}

/** Restarts a crashed process, giving up after 5 crashes in 5 minutes. */
async function recover(name, start) {
  if (stopping) return;
  const now = Date.now();
  const recent = (crashes.get(name) ?? []).filter((t) => now - t < 5 * 60_000);
  recent.push(now);
  crashes.set(name, recent);
  if (recent.length > 5) {
    warn(`${name} keeps crashing — stopping the demo.`);
    return shutdown(1);
  }
  await sleep(2000);
  try {
    await start();
  } catch (err) {
    warn(`Could not restart ${name}: ${err.message}`);
    return recover(name, start);
  }
}

async function startDatabase() {
  if (await portOpen(DB_PORT)) return;
  launch('postgres', process.execPath, [path.join(root, 'scripts', 'dev-db.mjs')], {
    onUnexpectedExit: () => recover('postgres', startDatabase),
  });
  await waitFor(() => portOpen(DB_PORT), 120_000, 'PostgreSQL to start');
}

async function startApi() {
  const env = {
    ...apiEnvBase,
    APP_URL: publicUrl ?? LOCAL_URL,
    CORS_ORIGINS: [publicUrl, LOCAL_URL].filter(Boolean).join(','),
  };
  launch('api', process.execPath, [path.join(SNAPSHOT, 'api', 'src', 'main.js')], {
    cwd: API_DIR,
    env,
    onUnexpectedExit: () => recover('api', startApi),
  });
  const healthy = async () => {
    try {
      return (await fetch(`http://127.0.0.1:${PORT}/api/v1/health`)).ok;
    } catch {
      return false;
    }
  };
  await waitFor(healthy, 90_000, 'the app server to start');
}

function startTunnel() {
  return new Promise((resolve, reject) => {
    let url = null;
    let registered = false;
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(url);
    };
    const entry = launch('tunnel', cloudflared, ['tunnel', '--no-autoupdate', '--url', LOCAL_URL], {
      onData: (text) => {
        url ??= text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null;
        registered ||= /Registered tunnel connection/.test(text);
        if (url && registered) finish();
      },
      onUnexpectedExit: () => {
        if (!settled) return finish(new Error(`cloudflared exited before the link was ready — see ${logLabel('tunnel')}`));
        // A new tunnel means a new address: restart the server so links in emails use it.
        void recover('tunnel', async () => {
          publicUrl = await startTunnel();
          await stop('api');
          await startApi();
          announce('The public link changed');
        });
      },
    });
    const timer = setTimeout(() => {
      entry.expectedExit = true;
      entry.proc.kill('SIGTERM');
      finish(new Error('Timed out creating the public link — check your internet connection or run with --local'));
    }, 90_000);
  });
}

async function verifyPublicLink(url) {
  for (let i = 0; i < 30; i++) {
    try {
      if ((await fetch(`${url}/api/v1/health`)).ok) return true;
    } catch {
      // DNS for a brand-new tunnel can take a few seconds to propagate.
    }
    await sleep(2000);
  }
  return false;
}

function keepAwake() {
  if (process.platform !== 'darwin' || argv.has('--allow-sleep')) return false;
  const caffeinate = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
  caffeinate.on('error', () => {});
  return true;
}

function announce(title = 'Splec Business Suite is running') {
  const lines = [
    c.bold(title),
    '',
    `Local:   ${c.cyan(LOCAL_URL)}`,
    publicUrl ? `Public:  ${c.green(publicUrl)}   ← share this link` : 'Public:  (off — started with --local)',
    '',
    argv.has('--no-demo-login')
      ? 'Sign in with your account.'
      : 'Try it:  click “Explore the demo company” on the sign-in page.',
    `Logs:    ${logLabel('api')}${publicUrl ? `, ${logLabel('tunnel')}` : ''}`,
    'Keep this window open. Press Ctrl+C to stop.',
  ];
  console.log(`\n${lines.map((l) => `  ${l}`).join('\n')}\n`);
  fs.writeFileSync(
    path.join(LOCAL_DIR, `demo-${PORT}.json`),
    JSON.stringify({ localUrl: LOCAL_URL, publicUrl, pid: process.pid, startedAt: new Date().toISOString() }, null, 2),
  );
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping…');
  await stop('tunnel');
  await stop('api');
  await stop('postgres');
  fs.rmSync(path.join(LOCAL_DIR, `demo-${PORT}.json`), { force: true });
  process.exit(code);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void shutdown(0));

// ─────────────────────────── main ───────────────────────────

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 19)) throw new Error(`Node.js 20.19+ is required (you have ${process.version}). Run "nvm use 22".`);
  if (await portOpen(PORT)) {
    throw new Error(`Port ${PORT} is already in use — is another Splec server running? Stop it, or use DEMO_PORT=4100 npm run demo`);
  }

  const env = ensureEnvFile();
  const embeddedDb = /@(localhost|127\.0\.0\.1):54329\//.test(env.DATABASE_URL ?? '');
  if (embeddedDb) {
    step(
      (await portOpen(DB_PORT))
        ? `Using the local database already running on port ${DB_PORT}`
        : `Starting the local database (port ${DB_PORT})…`,
    );
    await startDatabase();
  }
  if (needsBuild()) runStep('Building the app (the first build takes about a minute)…', npm, ['run', 'build']);
  snapshotBuild();
  runStep('Applying database migrations…', npm, ['run', 'db:migrate', '-w', '@splec/api']);
  runStep('Preparing the platform admin and demo company (safe to repeat)…', process.execPath, [path.join(SNAPSHOT, 'api', 'src', 'seed', 'seed.js')], { cwd: API_DIR });

  // Production mode needs a real encryption key; keep development mode (same security headers and
  // cookies, chosen per request) when the development key is still in use.
  const production = !!env.ENCRYPTION_KEY && env.ENCRYPTION_KEY !== DEV_ENCRYPTION_KEY;
  if (!production) warn('ENCRYPTION_KEY is still the development key — set a real one in apps/api/.env before storing real credentials.');
  apiEnvBase = {
    ...process.env,
    NODE_ENV: production ? 'production' : 'development',
    PORT: String(PORT),
    WEB_DIST_DIR: path.join(SNAPSHOT, 'web'),
    DEMO_LOGIN_ENABLED: argv.has('--no-demo-login') ? 'false' : 'true',
  };

  if (!LOCAL_ONLY) {
    cloudflared = await ensureCloudflared();
    step('Opening a public link (Cloudflare quick tunnel)…');
    publicUrl = await startTunnel();
  }
  step('Starting the app server…');
  await startApi();
  const awake = keepAwake();
  announce();
  if (awake) console.log(c.dim('  This Mac stays awake while the demo runs (closing the lid still puts it to sleep).\n'));
  if (publicUrl && !(await verifyPublicLink(publicUrl))) {
    warn(`The public link is not reachable yet — it can take a minute. Check ${logLabel('tunnel')} if it stays down.`);
  }
}

main().catch(async (err) => {
  console.error(`\n✖ ${err.message}`);
  await shutdown(1);
});
