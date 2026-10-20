/* global process, console */
// Builds the app TWICE, as two deploys that follow each other: build A (dist-update/A) and build B (dist-update/B), each with its own build id
// (VITE_BUILD_ID e2e-A / e2e-B) and the throw-away test licence key, so the update test (e2e/update) can serve A, then switch the server to B.
//
// The two builds come from the same code, so their main file (assets/index.js) would be the same file. To be able to tell which CODE is running (not only
// which page), a one-line mark is added to the end of each build's main file (globalThis.__ccE2EBuild = "A" / "B") and to one text file, and the offline
// worker's list (sw.js) gets their new content revision, exactly as a real deploy that changed them would. The page's build id (the cc-build tag) is untouched.
//
//   node e2e/update/build.mjs            builds both (about two minutes)
//   UPDATE_E2E_REUSE=1 node e2e/update/build.mjs   keeps builds that are already there
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { exportJWK, generateKeyPair } from 'jose';

const here = dirname(fileURLToPath(import.meta.url));
const viteBin = resolve(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js');
const webRoot = resolve(here, '../..');
const keysFile = resolve(webRoot, 'e2e/.generated/keys.json');
// UPDATE_E2E_DIST=<folder> builds somewhere else (for example the code before a fix, to show that the test fails on it)
export const UPDATE_DIST = resolve(webRoot, process.env.UPDATE_E2E_DIST ?? 'dist-update');

if (!existsSync(keysFile)) {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  mkdirSync(dirname(keysFile), { recursive: true });
  writeFileSync(keysFile, JSON.stringify({ publicJwk: await exportJWK(publicKey), privateJwk: await exportJWK(privateKey) }));
}
const { publicJwk } = JSON.parse(readFileSync(keysFile, 'utf8'));

const run = (args, env) =>
  new Promise((ok, fail) => {
    const p = spawn(process.execPath, [viteBin, ...args], { cwd: webRoot, stdio: 'inherit', env: { ...process.env, ...env } });
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`vite ${args[0]} exited with ${code}`))));
  });

const md5 = (buf) => createHash('md5').update(buf).digest('hex');

/** Adds the code mark to a file of the build and gives the worker's precache list the file's new revision. */
function mark(dir, file, line) {
  const path = resolve(dir, file);
  const body = `${readFileSync(path, 'utf8')}\n${line}\n`;
  writeFileSync(path, body);
  const swPath = resolve(dir, 'sw.js');
  const sw = readFileSync(swPath, 'utf8');
  const re = new RegExp(`(\\{url:"${file.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}",revision:")[0-9a-f]+(")`);
  if (!re.test(sw)) throw new Error(`${file} is not in the precache list of ${swPath}`);
  writeFileSync(swPath, sw.replace(re, `$1${md5(body)}$2`));
}

for (const name of ['A', 'B']) {
  const out = resolve(UPDATE_DIST, name);
  if (process.env.UPDATE_E2E_REUSE === '1' && existsSync(resolve(out, 'index.html'))) continue;
  console.log(`[update e2e] building ${name}…`);
  await run(['build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], { VITE_BUILD_ID: `e2e-${name}`, VITE_LICENCE_PUBLIC_JWK: JSON.stringify(publicJwk) });
  mark(out, 'assets/index.js', `globalThis.__ccE2EBuild = ${JSON.stringify(name)};`);
  const text = readdirSync(resolve(out, 'assets/i18n')).find((f) => f.startsWith('i18n-en'));
  if (text) mark(out, `assets/i18n/${text}`, `// e2e build ${name}`);
}
console.log('[update e2e] builds ready in', UPDATE_DIST);
