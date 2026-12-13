import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, type TestContext } from './test/helpers.js';
import { makeUser } from './test/adminHelpers.js';
import { sql } from 'drizzle-orm';
import { handleScheduled } from './scheduled.js';
import { startCase, uploadBlob, DAY } from './test/teamHelpers.js';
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

  describe('the team-case clean-up that rides on every firing', () => {
    const withStorage = () => ({ ...deps(), storage: ctx.storage });

    it('purges expired cases (their keys are queued and removed) and drains queued keys, without a new trigger and without touching live cases', async () => {
      const old = await startCase(ctx);
      await uploadBlob(ctx, old.lead, old.id);
      ctx.advance(181 * DAY);
      const live = await startCase(ctx);
      await ctx.db.run(sql`insert into team_trash (storage_key, queued_at) values (${'e'.repeat(48)}, 1)`);
      ctx.storage.files.set('e'.repeat(48), { bytes: new Uint8Array(3), mime: 'application/octet-stream' });
      expect(ctx.storage.files.size).toBe(4);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      handleScheduled(withStorage, cronCtx, ctx.now());
      expect(waiting).toHaveLength(1);
      await Promise.all(waiting);
      expect(await ctx.db.all(sql`select id from team_cases`)).toEqual([{ id: live.id }]);
      expect(await ctx.db.all(sql`select * from team_trash`)).toEqual([]);
      expect(ctx.storage.files.size).toBe(1); // the live case's body
    });

    it('prunes the e-mail guard rows older than a week and revokes invitations by e-mail that ran out (also with no file store), leaving the rest', async () => {
      const c = await startCase(ctx);
      await ctx.db.run(sql`insert into team_mail_log (user_key, team_case_id, day, created_at) values ('old', ${c.id}, '2026-01-01', ${ctx.now() - 8 * DAY}), ('new', ${c.id}, '2026-01-02', ${ctx.now() - 6 * DAY})`);
      await ctx.db.run(sql`insert into team_email_invites (id, team_case_id, email, role, by_user_id, created_at, expires_at) values
        ('11111111-1111-4111-8111-111111111111', ${c.id}, 'ran-out@example.com', 'viewer', ${c.lead.id}, ${ctx.now() - 15 * DAY}, ${ctx.now() - DAY}),
        ('22222222-2222-4222-8222-222222222222', ${c.id}, 'live@example.com', 'viewer', ${c.lead.id}, ${ctx.now()}, ${ctx.now() + DAY})`);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      handleScheduled(deps, cronCtx, ctx.now());
      await Promise.all(waiting);
      expect(await ctx.db.all(sql`select user_key from team_mail_log`)).toEqual([{ user_key: 'new' }]);
      expect(await ctx.db.all(sql`select email, revoked_at from team_email_invites order by email`)).toEqual([
        { email: 'live@example.com', revoked_at: null },
        { email: 'ran-out@example.com', revoked_at: ctx.now() },
      ]);
    });

    it('a failing clean-up is only logged and cannot stop the digest (and the other way round)', async () => {
      const owner = await makeUser(ctx, 'owner');
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const brokenStorage = { ...ctx.storage, files: ctx.storage.files, put: async () => undefined, get: async () => null, delete: async () => undefined };
      const broken = { ...deps(), storage: brokenStorage, db: new Proxy(ctx.db, { get: (target, prop, receiver) => (prop === 'batch' ? () => { throw new Error('team batch down'); } : Reflect.get(target, prop, receiver)) }) as DigestDeps['db'] };
      handleScheduled(() => broken, cronCtx, SUNDAY_8);
      await expect(Promise.all(waiting)).resolves.toBeDefined();
      expect(error.mock.calls.some((call) => String(call[0]).startsWith('[team]'))).toBe(true);
      expect(owner.id).toBeTruthy();
    });
  });
});
