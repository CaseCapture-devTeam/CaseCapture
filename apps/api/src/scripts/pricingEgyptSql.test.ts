import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, eq, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser } from '../test/adminHelpers.js';
import { appSettings, packs, plans } from '../db/schema.js';
import { DEFAULT_TRIAL_CASES, getAppSettings } from '../services/settings.js';

/** The SQL file the owner applies to the TEST database (apps/api/scripts/pricing-egypt-2026-10.sql), run here on a copy of the old catalogue. */
const FILE = fileURLToPath(new URL('../../scripts/pricing-egypt-2026-10.sql', import.meta.url));

function statementsOf(text: string): string[] {
  const body = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return body
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s};`.replace(/;;$/, ';'));
}

async function runFile(ctx: TestContext): Promise<void> {
  for (const s of statementsOf(readFileSync(FILE, 'utf8'))) await ctx.db.run(sql.raw(s));
}

const snapshot = async (ctx: TestContext) => {
  const rows = (await ctx.db.select().from(plans)).map(({ updatedAt: _u, ...rest }) => rest);
  const settings = (await ctx.db.select().from(appSettings)).map(({ updatedAt: _u, ...rest }) => rest);
  const packRows = (await ctx.db.select().from(packs)).map(({ updatedAt: _u, removedAt: _r, ...rest }) => rest);
  return JSON.stringify([rows, settings, packRows]);
};

describe('pricing-egypt-2026-10.sql (the test-database price change)', () => {
  it('turns the old catalogue (Basic 300 / Pro 600 / Monthly / a pack, 5 EGP credits, 2 free cases) into the Egypt price list, and a second run changes nothing', async () => {
    const ctx = await createTestContext(); // legacy sample: basic, pro, +5 pack, 5 EGP credits with bonus tiers, 3 free cases
    await ctx.db.insert(plans).values({ code: 'monthly', nameEn: 'Monthly', nameAr: 'شهري', priceMonthly: 10_000, priceYearly: 0, casesPerMonth: 15, features: { formats: ['pdf'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false }, sort: 3 });
    await ctx.db.update(appSettings).set({ value: { ...DEFAULT_CREDITS_SETTINGS, enabled: false, pricePerCase: 500, freeWindowDays: 45, tiers: [{ pay: 10_000, bonus: 1000 }] } }).where(eq(appSettings.key, 'credits'));

    await runFile(ctx);

    // Plans: exactly Basic and Pro for dentists, in this order, with the decided numbers.
    const body = await json(await ctx.app.request('/v1/plans'));
    expect(body.plans).toHaveLength(2);
    expect(body.plans[0]).toMatchObject({ code: 'basic', name: { en: 'Basic', ar: 'أساسي' }, priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, badge: null });
    expect(body.plans[1]).toMatchObject({ code: 'pro', name: { en: 'Pro', ar: 'احترافي' }, priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, badge: 'popular' });
    expect(body.plans[0].features).toMatchObject({ formats: ['pptx', 'pdf', 'html'], watermark: false });
    expect(body.packs).toEqual([]);
    // The old Monthly is archived like the console does: not offered, not deleted.
    const [monthly] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
    expect(monthly).toMatchObject({ active: false, removedAt: null });
    const live = await ctx.db.select().from(plans).where(and(isNull(plans.removedAt), eq(plans.active, true)));
    expect(live.map((p) => p.code).sort()).toEqual(['basic', 'pro']);

    // Credits and free start, read through the real code.
    const [credits] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'credits'));
    expect(credits!.value).toEqual({ ...DEFAULT_CREDITS_SETTINGS, enabled: false, freeWindowDays: 45 });
    const dentist = await makeUser(ctx, 'user');
    await ctx.db.update(appSettings).set({ value: { ...(credits!.value as object), enabled: true } }).where(eq(appSettings.key, 'credits'));
    expect(await json(await api(ctx, dentist.token, '/v1/wallet'))).toMatchObject({ pricePerCase: 2000, minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], tiers: [{ pay: 50_000, bonus: 5000 }] });
    expect((await getAppSettings(ctx.db)).trialCases).toBe(3);
    expect(DEFAULT_TRIAL_CASES).toBe(3);

    const before = await snapshot(ctx);
    await runFile(ctx);
    expect(await snapshot(ctx)).toBe(before);
    await ctx.close();
  });

  it('works on a database with no credits setting and no trial setting yet (it creates them), and brings back a removed Basic', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ctx.db.delete(appSettings).where(eq(appSettings.key, 'credits'));
    await ctx.db.delete(appSettings).where(eq(appSettings.key, 'trial_cases'));
    await ctx.db.insert(plans).values({ code: 'basic', nameEn: 'Old', nameAr: 'قديم', priceMonthly: 1, priceYearly: 0, casesPerMonth: 1, features: { formats: ['pdf'] }, active: false, removedAt: new Date(1) });
    await runFile(ctx);
    const [credits] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'credits'));
    expect(credits!.value).toEqual(DEFAULT_CREDITS_SETTINGS);
    const [trial] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'trial_cases'));
    expect(trial!.value).toBe(3);
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    expect(basic).toMatchObject({ nameEn: 'Basic', priceMonthly: 15_000, active: true, removedAt: null });
    await ctx.close();
  });
});
