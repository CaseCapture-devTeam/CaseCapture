/* global process, console */
// Measures what a share link (/s/<id>#<key>) downloads on a COLD first open (empty cache, no offline worker): every request, its size on the wire
// (gzip, about what the host sends) and when the case was drawn. Used to compare two builds:
//   node scripts/measure-link-open.mjs dist            (a built app folder; add --path=/p/abc... to try another link page)
// The server's answers are made up (a small encrypted page); nothing leaves the machine.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { resolve, extname, join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { chromium } from '@playwright/test';

const dir = resolve(process.argv[2] ?? 'dist');
const pathArg = (process.argv.find((a) => a.startsWith('--path=')) ?? '--path=/s/AbCdEfGhIjKlMnOp').slice(7);
const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const b64url = (u8) => Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const raw = webcrypto.getRandomValues(new Uint8Array(32));
const key = await webcrypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt']);
const iv = webcrypto.getRandomValues(new Uint8Array(12));
const html = '<!doctype html><html><head><title>Case</title></head><body><h1 class="sec">A case</h1></body></html>';
const cipher = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(html)));
const blob = new Uint8Array(16 + cipher.length);
blob.set([0x43, 0x43, 0x53, 0x31], 0);
blob.set(iv, 4);
blob.set(cipher, 16);

const server = createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(dir, p === '/' ? 'index.html' : p);
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
  } catch {
    file = join(dir, 'index.html');
  }
  const body = await readFile(file);
  res.writeHead(200, { 'content-type': type[extname(file)] ?? 'application/octet-stream' });
  res.end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
await context.route('**/v1/**', (r) => {
  const u = new URL(r.request().url()).pathname;
  if (r.request().method() === 'GET' && /\/v1\/public\/(share|patient-page)\//.test(u) && !/\/(visit|beacon)$/.test(u)) return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(blob) });
  return r.fulfill({ status: 204 });
});
const page = await context.newPage();
const rows = [];
page.on('response', async (res) => {
  try {
    const body = await res.body();
    rows.push({ url: new URL(res.url()).pathname, raw: body.length, wire: gzipSync(body).length });
  } catch {
    /* a response without a body */
  }
});
const t0 = Date.now();
await page.goto(`${base}${pathArg}#${b64url(raw)}`, { waitUntil: 'commit' });
await page.waitForSelector('[data-share-view="ready"], [data-patient-view="ready"], [data-share-view="badKey"], [data-patient-view="badKey"]', { timeout: 60_000 });
const ms = Date.now() - t0;
await page.waitForTimeout(1500);
await browser.close();
server.close();

const sum = (f) => rows.filter(f).reduce((n, r) => n + r.wire, 0);
const sumRaw = (f) => rows.filter(f).reduce((n, r) => n + r.raw, 0);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const js = (r) => /\.m?js$/.test(r.url);
console.log(`requests: ${rows.length}   total gzip: ${kb(sum(() => true))}   total raw: ${kb(sumRaw(() => true))}   reached the case in ${ms} ms (no throttling)`);
console.log(`scripts: ${rows.filter(js).length} files, gzip ${kb(sum(js))}, raw ${kb(sumRaw(js))}`);
console.log(`text chunks (assets/i18n): ${rows.filter((r) => r.url.includes('/assets/i18n/')).length} files, gzip ${kb(sum((r) => r.url.includes('/assets/i18n/')))}`);
for (const r of [...rows].sort((a, b) => b.wire - a.wire).slice(0, 25)) console.log(`${kb(r.wire).padStart(10)}  ${kb(r.raw).padStart(10)}  ${r.url}`);
if (process.argv.includes('--all')) for (const r of rows) console.log(r.url);
