import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from './test/helpers.js';
import { makeUser } from './test/adminHelpers.js';
import { handleScheduled } from './scheduled.js';
import type { DigestDeps } from './services/insightsDigest.js';

/** Sunday 4 Oct 2026, 05:00 UTC = 08:00 in Cairo (summer time). */
const SUNDAY_8 = Date.UTC(2026, 9, 4, 5, 0, 0);

/** The Worker's `scheduled` handler is this function plus two lines of wiring (worker.ts imports WebAssembly, which a test cannot load). */
describe('the cron entry', () => {
  let ctx: TestContext;
  const waiting: Promise<unknown>[] = [];
  const cronCtx = { waitUntil: (p: Promise<unknown>) => void waiting.push(p) };

  beforeEach(async () => {
    ctx = await createTestContext({ simpleCatalogue: true });
    waiting.length = 0;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
  });

  const deps = (): DigestDeps => ({ db: ctx.db, mailer: ctx.mailer, config: ctx.config });

  it('runs the weekly digest under waitUntil', async () => {
    const owner = await makeUser(ctx, 'owner');
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    handleScheduled(deps, cronCtx, SUNDAY_8, () => 5);
    expect(waiting).toHaveLength(1);
    await Promise.all(waiting);
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual([owner.email]);
    expect(log).toHaveBeenCalledWith('[digest] sent=1 skipped=no delivered=true d1calls=5');
  });

  it('does nothing at the wrong time (the second firing of the Sunday, or any other day)', async () => {
    await makeUser(ctx, 'owner');
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    handleScheduled(deps, cronCtx, SUNDAY_8 + 3_600_000);
    await Promise.all(waiting);
    expect(ctx.mailer.sent).toEqual([]);
  });

  it('swallows an error while the settings are read (and says so in the log)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() =>
      handleScheduled(() => {
        throw new Error('bad settings');
      }, cronCtx, SUNDAY_8),
    ).not.toThrow();
    await expect(Promise.all(waiting)).resolves.toBeDefined();
    expect(error).toHaveBeenCalledWith('[digest] the weekly e-mail failed:', 'bad settings');
  });

  it('swallows an error from the database or the mail service', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { ...deps(), db: new Proxy(ctx.db, {
        get: () => {
          throw new Error('database is down');
        },
      }) as DigestDeps['db'] };
    handleScheduled(() => broken, cronCtx, SUNDAY_8);
    await expect(Promise.all(waiting)).resolves.toBeDefined();
    expect(error).toHaveBeenCalledWith('[digest] the weekly e-mail failed:', 'database is down');
    expect(ctx.mailer.sent).toEqual([]);
  });
});
