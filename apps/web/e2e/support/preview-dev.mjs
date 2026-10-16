/* global process */
// The app's development server with the TEST licence key (the same throw-away key serve.mjs makes), for the picture specs that import the app's own modules by their source address.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { exportJWK, generateKeyPair } from 'jose';

const here = dirname(fileURLToPath(import.meta.url));
const viteBin = resolve(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js');
const webRoot = resolve(here, '../..');
const keysFile = resolve(webRoot, 'e2e/.generated/keys.json');
const port = process.env.OTHER_PORT ?? '5198';
if (!existsSync(keysFile)) {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  mkdirSync(dirname(keysFile), { recursive: true });
  writeFileSync(keysFile, JSON.stringify({ publicJwk: await exportJWK(publicKey), privateJwk: await exportJWK(privateKey) }));
}
const { publicJwk } = JSON.parse(readFileSync(keysFile, 'utf8'));
spawn(process.execPath, [viteBin, '--config', 'e2e/support/story-preview.vite.config.ts', '--port', port, '--strictPort', '--host', '127.0.0.1'], {
  cwd: webRoot,
  stdio: 'inherit',
  env: { ...process.env, VITE_LICENCE_PUBLIC_JWK: JSON.stringify(publicJwk) },
});
