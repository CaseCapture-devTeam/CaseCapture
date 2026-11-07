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
import { D1Budget, runWithD1Budget } from './lib/d1Budget.js';
import { KvJsonCache, type KvTextNamespaceLike } from './services/cache.js';
import { handleScheduled } from './scheduled.js';
import { runMaintenanceJob, type MaintenanceJobDeps } from './services/maintenanceJobs.js';
import { claimMaintenanceJob, completeMaintenanceJob, failMaintenanceJob } from './services/maintenanceJobs.js';
import { createReaderSource } from './services/receiptReader/source.js';
import { connectLine, type LineNamespaceLike } from './services/live.js';
import { runWithRateLimitNamespace, type RateLimitNamespace } from './lib/rateLimit.js';

// The live line's Durable Object class must be exported from the Worker's main file (wrangler.jsonc: durable_objects + migrations).
export { AccountLine } from './live/accountLine.js';

export class RateLimitWindow {
  ctx: { storage: { get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void> } };

  constructor(ctx: { storage: { get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void> } }) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => ({}))) as { windowMs?: number; max?: number; now?: number };
    const windowMs = typeof body.windowMs === 'number' && body.windowMs > 0 ? body.windowMs : 60_000;
    const max = typeof body.max === 'number' && body.max > 0 ? body.max : 1;
    const now = typeof body.now === 'number' ? body.now : Date.now();
    const hits = ((await this.ctx.storage.get<number[]>('hits')) ?? []).filter((t) => t > now - windowMs);
    let allowed = false;
    if (hits.length < max) {
      hits.push(now);
      allowed = true;
    }
    await this.ctx.storage.put('hits', hits);
    return Response.json({ allowed });
  }
}

setWASMModules({ argon2WASM, blake2bWASM });

/** Cloudflare bindings and settings of the Worker (secrets and vars arrive as plain strings). */
export interface Env {
  DB: unknown;
  FILES: KvNamespaceLike;
  /** The live line: one Durable Object per account (see src/live/accountLine.ts). */
  ACCOUNT_LINE?: LineNamespaceLike;
  /** Background maintenance queue (optional; inline mode is used when absent). */
  MAINTENANCE_QUEUE?: { send: (msg: unknown) => Promise<void> };
  MAINTENANCE_DELIVERY?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Workers AI (wrangler.jsonc `ai`): the model runner behind the payment-screenshot reader. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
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
    // The AI that reads payment screenshots: Cloudflare's (the `ai` binding) or Anthropic's (only with its key), by the owner's choice in Settings -> Payments.
    const receiptReaders = createReaderSource({ ai: env.AI, anthropicKey: config.ANTHROPIC_API_KEY });
    cachedApp = createApp({ db, meterDb, mailer, config, storage, cache, now: () => Date.now(), line: env.ACCOUNT_LINE, receiptReaders, rateLimitNamespace: env.RATE_LIMIT as RateLimitNamespace | undefined });
  }
  return cachedApp;
}

export default {
  async fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    // A WebSocket upgrade for the live line goes straight to its handler: the app's header middleware would copy the 101 answer and lose its socket.
    if (url.pathname === '/v1/me/live' && request.method === 'GET' && (request.headers.get('upgrade') ?? '').toLowerCase() === 'websocket') {
      return connectLine({ cache: getDeps(env).cache, line: env.ACCOUNT_LINE }, request);
    }
    if (isApiPath(url.pathname)) {
      const { config } = getDeps(env);
      const budget = new D1Budget(config.D1_QUERY_BUDGET ?? 45, config.D1_BUDGET_MODE ?? 'observe', Math.min(30, config.D1_QUERY_BUDGET ?? 45));
      const run = async () => getApp(env).fetch(request, env, ctx as never);
      const response = env.RATE_LIMIT
        ? await runWithRateLimitNamespace(env.RATE_LIMIT as RateLimitNamespace, async () => runWithD1Budget(budget, run))
        : await runWithD1Budget(budget, run);
      // Cloudflare's free plan allows 50 D1 calls per request: log the count when it gets close (or when asked).
      if (budget.calls >= 30 || env.LOG_DB_CALLS === '1') console.log(`[d1] ${request.method} ${url.pathname}: ${budget.calls} calls`);
      return response;
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
  async scheduled(event: { cron?: string }, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<void> {
    const { config } = getDeps(env);
    const budget = new D1Budget(config.D1_QUERY_BUDGET ?? 45, config.D1_BUDGET_MODE ?? 'observe', Math.min(30, config.D1_QUERY_BUDGET ?? 45));
    await runWithD1Budget(budget, async () => handleScheduled(() => ({ ...getDeps(env), queue: env.MAINTENANCE_QUEUE, maintenanceDelivery: env.MAINTENANCE_DELIVERY === 'queue' ? 'queue' : 'inline' }), ctx, Date.now(), () => budget.calls, event.cron));
  },
  async queue(batch: { messages: Array<{ body: unknown; ack(): void; retry(opts?: { delaySeconds?: number }): void }> }, env: Env): Promise<void> {
    const { db, mailer, config, storage } = getDeps(env);
    for (const message of batch.messages) {
      const body = message.body as { jobId?: string; kind?: string; dedupeKey?: string; scheduledAt?: number };
      const now = Date.now();
      const budget = new D1Budget(config.D1_QUERY_BUDGET ?? 45, config.D1_BUDGET_MODE ?? 'observe', Math.min(30, config.D1_QUERY_BUDGET ?? 45));
      try {
        await runWithD1Budget(budget, async () => {
          if (!body.jobId || !body.kind) throw new Error('invalid maintenance job message');
          const claimed = await claimMaintenanceJob(db, body.jobId, now);
          if (!claimed) {
            message.ack();
            return;
          }
          const result = await runMaintenanceJob(db, body.kind as never, now, { db, mailer, config, storage, now: () => now, fetch });
          await completeMaintenanceJob(db, body.jobId, result, now);
          message.ack();
        });
      } catch (error) {
        const messageText = error instanceof Error ? error.message : 'unknown error';
        try { await failMaintenanceJob(db, body.jobId ?? '', messageText, now); } catch { /* ignore */ }
        message.retry({ delaySeconds: 60 });
      }
    }
  },
};
