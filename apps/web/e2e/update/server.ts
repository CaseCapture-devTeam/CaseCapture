import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { appConfig, authPayload } from '../fixtures/api';

/**
 * The site, the way Cloudflare serves it, for the update test: ONE address whose files can be switched from one deploy (dist-update/A) to the next
 * (dist-update/B) while a browser keeps the app open, exactly like a publish. Runs inside the test process.
 *
 *  - the files: `_headers`-like caching (sw.js, the main file, the text files, heavy-files.json: always asked again; version.json: never kept; the rest:
 *    `max-age=0, must-revalidate` with an ETag, which is what Cloudflare sends by default), `/x.html` -> 307 to `/x`, `/x` -> `x.html` when there is one,
 *    any other unknown address -> index.html (the single-page fallback);
 *  - the server part (/v1): sign-in, the app settings (the pulse every 5 s), and the pulse, which reports the build being served (that is how a real
 *    server announces a deploy, see features/pulse);
 *  - `slow`: every answer waits `latencyMs` and is sent at `bytesPerSec` (a slow phone network; it applies to the service worker's downloads too);
 *  - `workerLagMs`: for this long after a switch, the offline worker's files (sw.js, workbox-*.js, push-sw.js, shell-sw.js) are still the OLD deploy's,
 *    so the browser finds no new worker although the new pages are live (a cache in between, or the two halves of a deploy going live apart).
 */
export interface UpdateServer {
  url: string;
  /** Which deploy is served now. */
  readonly build: 'A' | 'B';
  switchTo(build: 'A' | 'B', opts?: { workerLagMs?: number }): void;
  setSlow(slow: { latencyMs: number; bytesPerSec: number } | null): void;
  /** Every request: "<build served> <path>" (for the report of a failed test). */
  log: string[];
  close(): Promise<void>;
}

const DIST = fileURLToPath(new URL(`../../${process.env.UPDATE_E2E_DIST ?? 'dist-update'}`, import.meta.url));

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

const WORKER_FILE = /^\/(?:sw\.js|workbox-[^/]+\.js|push-sw\.js|shell-sw\.js)$/;

function cacheControl(path: string): string {
  if (path === '/version.json') return 'no-store';
  if (WORKER_FILE.test(path) || path === '/assets/index.js' || path.startsWith('/assets/i18n/') || path === '/heavy-files.json' || path === '/boot-guard.js') return 'no-cache';
  return 'public, max-age=0, must-revalidate';
}

export async function startUpdateServer(): Promise<UpdateServer> {
  if (!existsSync(join(DIST, 'A', 'index.html')) || !existsSync(join(DIST, 'B', 'index.html'))) {
    throw new Error('The two builds are missing: run `node e2e/update/build.mjs` (playwright.update.config.ts does it before the tests).');
  }
  let build: 'A' | 'B' = 'A';
  let switchedAt = 0;
  let workerLagMs = 0;
  let slow: { latencyMs: number; bytesPerSec: number } | null = null;
  const log: string[] = [];
  const t0 = Date.now();
  const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);

  const fileOf = (root: string, path: string): string | null => {
    const full = normalize(join(root, decodeURIComponent(path)));
    if (!full.startsWith(root)) return null;
    return existsSync(full) && statSync(full).isFile() ? full : null;
  };

  async function send(req: IncomingMessage, res: ServerResponse, status: number, headers: Record<string, string>, body: Buffer | string) {
    const buf = typeof body === 'string' ? Buffer.from(body) : body;
    if (slow) await new Promise((r) => setTimeout(r, slow!.latencyMs));
    res.writeHead(status, { ...headers, 'Content-Length': String(buf.length) });
    if (req.method === 'HEAD' || status === 304) return res.end();
    if (!slow) return res.end(buf);
    // a slow network: the body arrives in pieces
    const piece = Math.max(1024, Math.round(slow.bytesPerSec / 10));
    for (let i = 0; i < buf.length; i += piece) {
      if (res.destroyed) return;
      res.write(buf.subarray(i, i + piece));
      await new Promise((r) => setTimeout(r, 100));
    }
    res.end();
  }

  const json = (req: IncomingMessage, res: ServerResponse, body: unknown, status = 200) =>
    send(req, res, status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, JSON.stringify(body));

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const p = path.replace(/^\/v1/, '');
    if (req.method === 'OPTIONS') return send(req, res, 204, {}, '');
    if (p === '/auth/login' || p === '/auth/refresh' || p === '/auth/register') return json(req, res, await authPayload());
    if (p === '/auth/logout' || p === '/content') return send(req, res, 204, {}, '');
    if (p === '/app-config') return json(req, res, { ...appConfig(), pulseEveryMs: 5000 });
    if (p === '/notifications') return json(req, res, { notifications: [], unreadCount: 0 });
    if (p === '/licence') return json(req, res, { licence: (await authPayload()).licence });
    if (p === '/sync') return json(req, res, { accepted: [], licence: (await authPayload()).licence, notifications: [], announcements: [] });
    if (p.startsWith('/announcements')) return json(req, res, { announcements: [] });
    if (p === '/me/pulse') {
      return json(req, res, { build: `e2e-${build}`, prefs: 'p', profile: 'p', licence: 'l', bell: 'b', support: { unread: 0, enabled: false, whatsapp: null }, casesElsewhere: 0 });
    }
    return json(req, res, { error: { code: 'not_found', message: 'Not found (update e2e)' } }, 404);
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      if (path.startsWith('/v1/')) {
        log.push(`${at()} api ${req.method} ${path}`);
        return api(req, res, path);
      }
      if (path === '/health') return json(req, res, { ok: true });
      // the offline worker's files may still be the old deploy's for a while after a switch
      const served = WORKER_FILE.test(path) && build === 'B' && Date.now() - switchedAt < workerLagMs ? 'A' : build;
      const root = join(DIST, served);
      log.push(`${at()} ${served} ${path}${url.search}`);
      if (path.endsWith('.html')) {
        const clean = path === '/index.html' ? '/' : path.slice(0, -'.html'.length);
        return send(req, res, 307, { Location: clean + url.search, 'Cache-Control': 'no-store' }, '');
      }
      let file = path === '/' ? null : fileOf(root, path);
      if (!file && !extname(path) && path !== '/') file = fileOf(root, `${path}.html`);
      if (!file && extname(path) && path !== '/') return send(req, res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
      file ??= join(root, 'index.html');
      const body = readFileSync(file);
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': cacheControl(path), ETag: etag };
      if (req.headers['if-none-match'] === etag) return send(req, res, 304, headers, '');
      return send(req, res, 200, headers, body);
    })().catch((e) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(e));
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    get build() {
      return build;
    },
    switchTo(next, opts = {}) {
      log.push(`${at()} ---- the site now serves ${next}`);
      build = next;
      switchedAt = Date.now();
      workerLagMs = opts.workerLagMs ?? 0;
    },
    setSlow(s) {
      slow = s;
    },
    log,
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections?.();
        server.close(() => ok());
      }),
  };
}
