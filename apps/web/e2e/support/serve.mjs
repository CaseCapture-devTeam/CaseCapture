/* global process */
// Starts the app for the browser tests: builds it with a TEST licence key baked in, then serves the build with `vite preview`.
// Run by Playwright's `webServer` (see ../../playwright.config.ts). Nothing here talks to a real server: the tests answer the /v1 calls themselves.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { exportJWK, generateKeyPair } from 'jose';

const here = dirname(fileURLToPath(import.meta.url));
// vite is found the way Node finds it (a git worktree has no node_modules of its own beside the repository root)
const viteBin = resolve(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js');
const webRoot = resolve(here, '../..');
const keysFile = resolve(webRoot, 'e2e/.generated/keys.json');
const outDir = 'dist-e2e';
const port = process.env.E2E_PORT ?? '4789';

// A throw-away signing key for the licence card, made once per checkout (git-ignored). The public half is built into the app (the
// same way the real app gets its public key); the private half only lets the tests sign a card the app will accept.
if (!existsSync(keysFile)) {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  mkdirSync(dirname(keysFile), { recursive: true });
  writeFileSync(keysFile, JSON.stringify({ publicJwk: await exportJWK(publicKey), privateJwk: await exportJWK(privateKey) }));
}
const { publicJwk } = JSON.parse(readFileSync(keysFile, 'utf8'));

const run = (args, env = {}) =>
  new Promise((ok, fail) => {
    const p = spawn(process.execPath, [viteBin, ...args], {
      cwd: webRoot,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`vite ${args[0]} exited with ${code}`))));
  });

if (process.env.E2E_REUSE_BUILD !== '1' || !existsSync(resolve(webRoot, outDir, 'index.html'))) {
  await run(['build', '--outDir', outDir, '--emptyOutDir'], { VITE_LICENCE_PUBLIC_JWK: JSON.stringify(publicJwk) });
}
await run(['preview', '--outDir', outDir, '--host', '127.0.0.1', '--port', port, '--strictPort']);
