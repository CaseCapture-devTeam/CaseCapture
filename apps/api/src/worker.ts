import { setWASMModules } from 'argon2-wasm-edge';
// Workers only run WebAssembly that is imported as a module at build time (wrangler bundles these files).
import argon2WASM from 'argon2-wasm-edge/wasm/argon2.wasm';
import blake2bWASM from 'argon2-wasm-edge/wasm/blake2b.wasm';
import { createApp } from './app.js';
import { parseConfig } from './config.js';
import { createD1Db, type D1Meter } from './db/d1.js';
import { ConsoleMailer, ResendMailer } from './services/mailer.js';
import { KvFileStorage, type FileStorage, type KvNamespaceLike } from './services/files.js';
import { MeteredFileStorage, d1UsageHook } from './services/meter.js';
import { KvJsonCache, type KvTextNamespaceLike } from './services/cache.js';
import { handleScheduled } from './scheduled.js';

setWASMModules({ argon2WASM, blake2bWASM });

/** Cloudflare bindings and settings of the Worker (secrets and vars arrive as plain strings). */
export interface Env {
  DB: unknown;
  FILES: KvNamespaceLike;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Google Drive backup: the public OAuth client id (a var) and its secret (`wrangler secret put GOOGLE_CLIENT_SECRET`). Both optional. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** The id of this deployment ("<git sha>-<time>"), put there by scripts/deploy.mjs (`wrangler deploy --var BUILD_ID:...`). The pulse tells every open app. */
  BUILD_ID?: string;
  [setting: string]: unknown;
}

/** Only these paths go to the API; everything else is the web app (served by the static assets binding). */
const isApiPath = (path: string) => path === '/health' || path.startsWith('/v1/');

/** What one Worker isolate builds once from its bindings: the settings, the database, the mailer, the cache and the file store. Both `fetch` and `scheduled` use it. */
interface Deps {
  config: ReturnType<typeof parseConfig>;
  db: ReturnType<typeof createD1Db>;
  /** The same database without the usage hook: the meter writes its flushes with it, so they do not count themselves. */
  meterDb: ReturnType<typeof createD1Db>;
  mailer: ConsoleMailer | ResendMailer;
  cache: KvJsonCache;
  storage: FileStorage;
}

let cachedDeps: Deps | undefined;
let cachedApp: ReturnType<typeof createApp> | undefined;
const meter: D1Meter = { calls: 0 };

function getDeps(env: Env): Deps {
  if (!cachedDeps) {
    const config = parseConfig(env);
    // The usage meter (services/meter.ts) hears about every database statement and file-store operation of a request through these two wrappers; switched off with METER_ENABLED=false.
    const db = createD1Db(env.DB as Parameters<typeof createD1Db>[0], meter, config.METER_ENABLED ? d1UsageHook : undefined);
    const meterDb = createD1Db(env.DB as Parameters<typeof createD1Db>[0]);
    const mailer = config.RESEND_API_KEY ? new ResendMailer(config.RESEND_API_KEY, config.MAIL_FROM) : new ConsoleMailer();
    // The same KV namespace also holds short-lived cached answers (Insights), under keys that start with "cache:".
    const cache = new KvJsonCache(env.FILES as unknown as KvTextNamespaceLike);
    const kvStorage = new KvFileStorage(env.FILES);
    cachedDeps = { config, db, meterDb, mailer, cache, storage: config.METER_ENABLED ? new MeteredFileStorage(kvStorage) : kvStorage };
  }
  return cachedDeps;
}

function getApp(env: Env): ReturnType<typeof createApp> {
  if (!cachedApp) {
    const { config, db, meterDb, mailer, cache, storage } = getDeps(env);
    cachedApp = createApp({ db, meterDb, mailer, config, storage, cache, now: () => Date.now() });
  }
  return cachedApp;
}

export default {
  async fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    if (isApiPath(url.pathname)) {
      meter.calls = 0;
      const response = await getApp(env).fetch(request, env, ctx as never);
      // Cloudflare's free plan allows 50 D1 calls per request: log the count when it gets close (or when asked).
      if (meter.calls >= 30 || env.LOG_DB_CALLS === '1') console.log(`[d1] ${request.method} ${url.pathname}: ${meter.calls} calls`);
      return response;
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
  async scheduled(event: { cron?: string }, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void> {
    meter.calls = 0;
    handleScheduled(() => getDeps(env), ctx, Date.now(), () => meter.calls, event.cron);
  },
};
