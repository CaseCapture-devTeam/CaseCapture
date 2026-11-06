/* global process, console, fetch, setTimeout */
// Starts the whole app on this computer for the beta-readiness journeys: the real server (Hono + a throw-away SQLite file, mail printed to a
// log file instead of sent) and the real web app (built, then served with `vite preview`, which forwards /v1 to that server).
// Run by playwright.beta.config.ts. Ports: web 5392, api 8822 (BETA_WEB_PORT / BETA_API_PORT). Nothing leaves this machine.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { exportJWK, generateKeyPair } from 'jose';

const require = createRequire(import.meta.url);

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '../../..');
const repoRoot = resolve(webRoot, '../..');
const apiRoot = resolve(repoRoot, 'apps/api');
const stateDir = resolve(webRoot, process.env.BETA_STATE_DIR ?? 'e2e/.generated/beta');
const webPort = process.env.BETA_WEB_PORT ?? '5392';
const apiPort = process.env.BETA_API_PORT ?? '8822';
const outDir = process.env.BETA_OUT_DIR ?? 'dist-beta';

mkdirSync(stateDir, { recursive: true });
const keysFile = resolve(stateDir, 'keys.json');
if (!existsSync(keysFile)) {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  writeFileSync(keysFile, JSON.stringify({ publicJwk: await exportJWK(publicKey), privateJwk: await exportJWK(privateKey) }));
}
const { publicJwk, privateJwk } = JSON.parse(readFileSync(keysFile, 'utf8'));

// a fresh database and mail log on every start
for (const f of ['beta.db', 'beta.db-wal', 'beta.db-shm']) rmSync(resolve(stateDir, f), { force: true });
rmSync(resolve(stateDir, 'uploads'), { recursive: true, force: true });
const logFile = resolve(stateDir, 'api.log');
writeFileSync(logFile, '');
const log = createWriteStream(logFile, { flags: 'a' });

const ownerEmail = 'owner-beta@example.test';
const apiEnv = {
  ...process.env,
  NODE_ENV: 'development',
  ACCESS_TOKEN_SECRET: 'beta-dev-access-token-secret',
  API_PORT: apiPort,
  DATABASE_URL: `file:${resolve(stateDir, 'beta.db').split(String.fromCharCode(92)).join('/')}`,
  UPLOAD_DIR: resolve(stateDir, 'uploads'),
  WEB_ORIGIN: `http://127.0.0.1:${webPort}`,
  APP_URL: `http://127.0.0.1:${webPort}`,
  LICENCE_PRIVATE_JWK: JSON.stringify(privateJwk),
  LICENCE_PUBLIC_JWK: JSON.stringify(publicJwk),
  ADMIN_EMAIL: ownerEmail,
  DEV_ADMIN_PASSWORD: 'Beta-Owner-pass-1',
  DEV_DENTIST_EMAIL: 'demo-beta@example.test',
  DEV_DENTIST_PASSWORD: 'Beta-Dentist-pass-1',
  DEV_SKIP_STAFF_MFA: 'true',
  RESEND_API_KEY: '',
  ANTHROPIC_API_KEY: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
};
delete apiEnv.RESEND_API_KEY;
delete apiEnv.ANTHROPIC_API_KEY;
delete apiEnv.GOOGLE_CLIENT_ID;
delete apiEnv.GOOGLE_CLIENT_SECRET;

const tsx = require.resolve('tsx/cli');
const api = spawn(process.execPath, [tsx, 'src/server.ts'], { cwd: apiRoot, env: apiEnv, stdio: ['ignore', 'pipe', 'pipe'] });
api.stdout.pipe(log);
api.stderr.pipe(log);
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  try {
    api.kill();
  } catch {
    /* already gone */
  }
};
process.on('exit', stop);
process.on('SIGINT', () => (stop(), process.exit(0)));
process.on('SIGTERM', () => (stop(), process.exit(0)));
api.on('exit', (code) => {
  if (!stopping) {
    console.error(`[beta] the api stopped with code ${code}; see ${logFile}`);
    process.exit(1);
  }
});

const run = (args, env = {}) =>
  new Promise((ok, fail) => {
    const p = spawn(process.execPath, [resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js'), ...args], { cwd: webRoot, stdio: 'inherit', env: { ...process.env, ...env } });
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`vite ${args[0]} exited with ${code}`))));
  });

const waitApi = async () => {
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${apiPort}/health`);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the api did not start');
};

if (process.env.BETA_REUSE_BUILD !== '1' || !existsSync(resolve(webRoot, outDir, 'index.html'))) {
  await run(['build', '--outDir', outDir, '--emptyOutDir'], { VITE_LICENCE_PUBLIC_JWK: JSON.stringify(publicJwk) });
}
await waitApi();
await run(['preview', '--config', 'vite.beta.config.ts', '--outDir', outDir, '--host', '127.0.0.1', '--port', webPort, '--strictPort'], { BETA_API_PORT: apiPort });
