import { randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK } from 'jose';
import { onTestFinished } from 'vitest';
import type { Config } from '../config.js';
import type { DbHandle } from '../db/client.js';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';
import { createApp } from '../app.js';
import { createD1Db, type D1Meter } from '../db/d1.js';
import type { Client } from '@libsql/client';
import { fakeD1 } from './fakeD1.js';
import { CapturingMailer } from '../services/mailer.js';
import { MemoryFileStorage } from '../services/files.js';
import { MeteredFileStorage, UsageCollector, d1UsageHook } from '../services/meter.js';
import { MemoryCache } from '../services/cache.js';
import { seedLegacyTestCatalog } from './legacyCatalog.js';
import { seedSimpleTestCatalog } from './simpleCatalog.js';
import type { LineNamespaceLike } from '../ports.js';
import type { ReceiptReader } from '../services/receiptReader/types.js';

export const ADMIN_EMAIL = 'admin@casecapture.test';

export interface TestContext {
  app: ReturnType<typeof createApp>;
  db: DbHandle['db'];
  mailer: CapturingMailer;
  storage: MemoryFileStorage;
  /** The usage meter's tally, when the test switched the meter on (`meter: true`). */
  meter?: UsageCollector;
  /** The short-lived answer cache (Insights). */
  cache: MemoryCache;
  config: Config;
  /** Read the fake clock's current time (ms epoch). */
  now: () => number;
  /** Move the fake clock forward (or set it) for testing expiry/rollback. */
  setNow: (ms: number) => void;
  advance: (ms: number) => void;
  close: () => Promise<void>;
}

export interface TestContextOptions {
  /** Staff log in without two-step login (default true, so most tests need no authenticator). */
  skipStaffMfa?: boolean;
  /** The small sample catalogue (one Monthly plan of 100 EGP / 15 cases, 10 EGP per case, no bonuses, 2 free cases) instead of the richer legacy test catalogue. See test/simpleCatalog.ts. */
  simpleCatalogue?: boolean;
  /** The real development seed = the Egypt price list (Basic 150 EGP, Pro 300 EGP, 20 EGP per case, 3 free cases). Wins over the other two. */
  egyptCatalogue?: boolean;
  /** Settings to override (e.g. the Google client id and secret). */
  config?: Partial<Config>;
  /** Replaces the global fetch for outgoing calls (Google). */
  fetch?: typeof fetch;
  /** Serve the app through a fake Cloudflare D1 (the same in-memory database) and count its calls. `ctx.db` stays the plain libsql handle for seeding and reading. */
  d1Meter?: D1Meter;
  /**
   * Switch the usage meter ON (off in every other test): the app then runs over the fake Cloudflare D1 (with row counts in its answers) and a metered file store, and `ctx.meter`
   * is the tally. `ctx.storage` stays the plain memory store, so a test can read what a route kept. Flushes go to the same in-memory database (`ctx.db`).
   */
  meter?: boolean;
  /** Receives the tasks routes hand over to run after the answer (phone notifications), so a test can wait for them. */
  defer?: (task: Promise<unknown>) => void;
  /** Let a fake push service live on a private name. */
  allowPrivatePushEndpoints?: boolean;
  /** A fake live-line namespace (see test/fakeLine.ts); without it nudges are not sent. */
  line?: LineNamespaceLike;
  /** A scripted reader for the payment screenshots (services/receiptReader/fake.ts). Without it no reader exists and every screenshot is held for a person. Tests never call a real AI. */
  receiptReader?: ReceiptReader;
}

export async function createTestContext(options: TestContextOptions = {}): Promise<TestContext> {
  // Each call creates its own isolated in-memory SQLite database (nothing is shared between tests).
  const handle = await createDb(':memory:');
  await runMigrations(handle);
  if (options.egyptCatalogue !== true) await (options.simpleCatalogue === true ? seedSimpleTestCatalog(handle) : seedLegacyTestCatalog(handle));

  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  const LICENCE_PUBLIC_JWK = await exportJWK(publicKey);
  const LICENCE_PRIVATE_JWK = await exportJWK(privateKey);

  const config: Config = {
    NODE_ENV: 'test',
    PORT: 8787,
    D1_QUERY_BUDGET: 1000,
    D1_BUDGET_MODE: 'off',
    DATABASE_URL: undefined,
    WEB_ORIGIN: 'http://localhost:5173',
    APP_URL: 'http://localhost:5173',
    ACCESS_TOKEN_SECRET: randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, ''),
    LICENCE_PRIVATE_JWK,
    LICENCE_PUBLIC_JWK,
    ADMIN_EMAIL,
    RESEND_API_KEY: undefined,
    UPLOAD_DIR: './.data/uploads-test',
    MAIL_FROM: 'CaseCapture <no-reply@casecapture.test>',
    BUILD_ID: 'test-build',
    DEV_SKIP_STAFF_MFA: options.skipStaffMfa ?? true,
    METER_ENABLED: false,
    ...options.config,
  };

  // Base the fake clock on the real current time (not an arbitrary fixed date):
  // jose validates JWT iat/exp against the real system clock unless told
  // otherwise, so access tokens and licences signed with a far-off fake "now"
  // would fail verification even though the app's own logic is correct.
  let currentTime = Date.now();
  const now = () => currentTime;

  const mailer = new CapturingMailer();
  const storage = new MemoryFileStorage();
  const cache = new MemoryCache(now);
  const metered = options.meter === true;
  const meter = metered ? new UsageCollector({ db: handle.db, now }) : undefined;
  const d1Meter = options.d1Meter ?? (metered ? { calls: 0 } : undefined);
  const appDb = d1Meter ? createD1Db(fakeD1(handle.client as Client, { withMeta: metered }), d1Meter, metered ? d1UsageHook : undefined) : handle.db;
  const app = createApp({
    db: appDb,
    mailer,
    config,
    storage: metered ? new MeteredFileStorage(storage) : storage,
    cache,
    now,
    fetch: options.fetch,
    defer: options.defer,
    allowPrivatePushEndpoints: options.allowPrivatePushEndpoints,
    line: options.line,
    meter,
    receiptReader: options.receiptReader,
  });

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await handle.close();
  };

  try {
    onTestFinished(async () => {
      await close();
    });
  } catch {
    // Called outside a test (e.g. beforeAll): the caller is responsible for close().
  }

  return {
    app,
    db: handle.db,
    mailer,
    storage,
    meter,
    cache,
    config,
    now,
    setNow: (ms: number) => {
      currentTime = ms;
    },
    advance: (ms: number) => {
      currentTime += ms;
    },
    close,
  };
}

/** Extract the `cc_refresh=...` value from a Set-Cookie response header. */
export function extractRefreshCookie(res: Response): string | undefined {
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) return undefined;
  const match = /cc_refresh=([^;]+)/.exec(setCookie);
  return match?.[1];
}
