import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { generateKeyPair, exportJWK } from 'jose';

const dir = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dir, '../..');
const envPath = path.join(apiRoot, '.env');
const examplePath = path.join(apiRoot, '.env.example');

function setEnvVar(contents: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(contents)) return contents.replace(re, line);
  return `${contents.trimEnd()}\n${line}\n`;
}

async function main() {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  const publicJwk = await exportJWK(publicKey);
  const privateJwk = await exportJWK(privateKey);
  const accessTokenSecret = randomBytes(32).toString('base64url');

  let contents = existsSync(envPath) ? readFileSync(envPath, 'utf8') : existsSync(examplePath) ? readFileSync(examplePath, 'utf8') : '';

  contents = setEnvVar(contents, 'ACCESS_TOKEN_SECRET', accessTokenSecret);
  contents = setEnvVar(contents, 'LICENCE_PRIVATE_JWK', JSON.stringify(privateJwk));
  contents = setEnvVar(contents, 'LICENCE_PUBLIC_JWK', JSON.stringify(publicJwk));

  writeFileSync(envPath, contents, 'utf8');

  // The web app verifies licence cards offline with the PUBLIC key only. Vite reads it from
  // apps/web/.env.local (gitignored). Restart `npm run dev` after regenerating keys.
  const webEnvPath = path.resolve(apiRoot, '../web/.env.local');
  let webContents = existsSync(webEnvPath) ? readFileSync(webEnvPath, 'utf8') : '';
  webContents = setEnvVar(webContents, 'VITE_LICENCE_PUBLIC_JWK', JSON.stringify(publicJwk));
  writeFileSync(webEnvPath, webContents, 'utf8');

  console.log(`Wrote ACCESS_TOKEN_SECRET and LICENCE_PRIVATE_JWK/LICENCE_PUBLIC_JWK to ${envPath}`);
  console.log(`Wrote VITE_LICENCE_PUBLIC_JWK (public key only) to ${webEnvPath}`);
  console.log('Restart `npm run dev` so the web app picks up the new public key.');
}

await main();
