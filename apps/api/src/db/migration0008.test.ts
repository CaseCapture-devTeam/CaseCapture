import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { makeUser } from '../test/adminHelpers.js';
import { appSettings, users } from './schema.js';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle/0008_invite_on_first_export.sql');

/** Run the data steps of migration 0008 again, the way `runMigrations` does (statement by statement). */
async function runMigration0008(ctx: TestContext) {
  const statements = readFileSync(FILE, 'utf8')
    .split('--> statement-breakpoint')
    .map((part) => part.trim())
    .filter(Boolean);
  const items = statements.map((statement) => ctx.db.run(sql.raw(statement)));
  await ctx.db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
}

const setting = async (ctx: TestContext, key: string) => (await ctx.db.select().from(appSettings).where(eq(appSettings.key, key)))[0]?.value;
const put = (ctx: TestContext, key: string, value: unknown) => ctx.db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
const overrideOf = async (ctx: TestContext, id: string) => (await ctx.db.select({ o: users.trialLimitOverride }).from(users).where(eq(users.id, id)))[0]!.o;

describe('migration 0008 (invite on first export, trial of 1 case)', () => {
  it('runs on a database that already ran it (empty of the settings it changes) without error', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    // The test database was migrated from empty and then seeded: the seed now says 2 (the product default), and no engagement row exists.
    expect(await setting(ctx, 'trial_cases')).toBe(2);
    expect(await setting(ctx, 'engagement')).toBeUndefined();
    await runMigration0008(ctx);
    expect(await setting(ctx, 'engagement')).toBeUndefined();
    await ctx.close();
  });

  it('keeps existing accounts at their current trial size, sets the setting to 1 and the invite defaults, and leaves the rest alone', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    // The world before the migration: a stored trial size of 4, three accounts, saved invite settings.
    await put(ctx, 'trial_cases', 4);
    const plain = await makeUser(ctx, 'user');
    const own = await makeUser(ctx, 'user', { trialLimitOverride: 7 });
    const staff = await makeUser(ctx, 'owner');
    const before = { celebrations: false, checklist: true, monthlySummary: false, levels: { enabled: false, tiers: [] }, referrals: { enabled: false, inviterCredits: 3, inviteeCredits: 3 } };
    await put(ctx, 'engagement', before);
    const credits = { enabled: true, pricePerCase: 1000 };
    await put(ctx, 'credits', credits);

    await runMigration0008(ctx);

    expect(await overrideOf(ctx, plain.id)).toBe(4); // today's trial size, kept
    expect(await overrideOf(ctx, own.id)).toBe(7); // a personal limit is never changed
    expect(await overrideOf(ctx, staff.id)).toBe(4);
    expect(await setting(ctx, 'trial_cases')).toBe(1);
    expect(await setting(ctx, 'engagement')).toEqual({ ...before, referrals: { enabled: false, inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10 } });
    expect(await setting(ctx, 'credits')).toEqual(credits);

    // Accounts created from now on follow the new setting (1); the grandfathered ones keep 4.
    const fresh = await makeUser(ctx, 'user');
    expect(await overrideOf(ctx, fresh.id)).toBeNull();
    await ctx.close();
  });

  it('uses 3 for existing accounts when no trial size was ever stored, and skips engagement settings without a referrals object', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ctx.db.delete(appSettings).where(eq(appSettings.key, 'trial_cases'));
    const plain = await makeUser(ctx, 'user');
    await put(ctx, 'engagement', { celebrations: true });
    await runMigration0008(ctx);
    expect(await overrideOf(ctx, plain.id)).toBe(3);
    expect(await setting(ctx, 'trial_cases')).toBeUndefined();
    expect(await setting(ctx, 'engagement')).toEqual({ celebrations: true });
    await ctx.close();
  });

  it('does not write an override when the stored trial size is below 1 (the column only allows values above 0)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await put(ctx, 'trial_cases', 0);
    const plain = await makeUser(ctx, 'user');
    await runMigration0008(ctx);
    expect(await overrideOf(ctx, plain.id)).toBeNull();
    await ctx.close();
  });
});

describe('migration 0009 (stop switch and the reason an inviter was not paid)', () => {
  it('adds the two columns to a database that already has dentists and rewards, with safe defaults', async () => {
    const { createDb } = await import('./node.js');
    const handle = await createDb(':memory:');
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
    const journal = JSON.parse(readFileSync(path.join(dir, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    const run = async (tag: string) => {
      const statements = readFileSync(path.join(dir, `${tag}.sql`), 'utf8')
        .split('--> statement-breakpoint')
        .map((p) => p.trim())
        .filter(Boolean);
      for (const statement of statements) await handle.db.run(sql.raw(statement));
    };
    const tags = [...journal.entries].sort((a, b) => a.idx - b.idx).map((e) => e.tag);
    const index9 = tags.findIndex((t) => t.startsWith('0009_'));
    expect(index9).toBeGreaterThan(0);
    for (const tag of tags.slice(0, index9)) await run(tag);

    // A database as it is today: two dentists, one invited by the other, with a reward row.
    await handle.db.run(sql`insert into users (id, name, email, phone, password_hash, role, referral_code) values ('u1', 'A', 'a@x.test', '+201000000001', 'x', 'user', 'AAAAAAA'), ('u2', 'B', 'b@x.test', '+201000000002', 'x', 'user', 'BBBBBBB')`);
    await handle.db.run(sql`update users set referred_by = 'u1' where id = 'u2'`);
    await handle.db.run(sql`insert into referral_rewards (id, inviter_id, invitee_id, inviter_amount, invitee_amount) values ('r1', 'u1', 'u2', 2000, 1000)`);

    await run(tags[index9]!);

    const users9 = await handle.db.all<{ id: string; referral_blocked: number }>(sql`select id, referral_blocked from users order by id`);
    expect(users9).toEqual([
      { id: 'u1', referral_blocked: 0 },
      { id: 'u2', referral_blocked: 0 },
    ]);
    const rewards9 = await handle.db.all<{ inviter_amount: number; inviter_hold: string | null }>(sql`select inviter_amount, inviter_hold from referral_rewards`);
    expect(rewards9).toEqual([{ inviter_amount: 2000, inviter_hold: null }]);
    await handle.close();
  });
});
