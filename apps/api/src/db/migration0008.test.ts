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
    // The test database was migrated from empty and then seeded: the seed already says 1, and no engagement row exists.
    expect(await setting(ctx, 'trial_cases')).toBe(1);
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
