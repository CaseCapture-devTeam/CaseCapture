import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CREDITS_SETTINGS, DEFAULT_ENGAGEMENT_SETTINGS, ledgerBalance } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser } from '../test/adminHelpers.js';
import { BASIC_PLAN } from '../db/seed.js';
import { adminAuditLog, appSettings, notifications, packs, plans, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS, offersBilling, priceFor, yearlyOf } from '../lib/billingMath.js';
import { applySimplifyCatalog, simplifyCatalogStatements } from '../services/simplifyCatalog.js';
import { getEntitlement } from '../services/entitlement.js';
import { DEFAULT_TRIAL_CASES, getAppSettings } from '../services/settings.js';

const charge = (ctx: TestContext, token: string, caseRef = randomUUID()) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

async function setEngagement(ctx: TestContext, value: unknown) {
  await ctx.db.insert(appSettings).values({ key: 'engagement', value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

const fastLevels = (giftCredits = 2) => ({
  celebrations: true,
  levels: {
    enabled: true,
    tiers: [
      { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, minCases: 0, giftCredits: 0 },
      { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 3, giftCredits },
      { id: 'gold', name: { en: 'Gold', ar: 'ذهبي' }, minCases: 5, giftCredits: 1 },
    ],
  },
});

describe('the Egypt price list (the development seed)', () => {
  it('is Basic and Pro with a yearly price, no packs; credits are 20 EGP with a 500 EGP bonus tier and 3 free cases', async () => {
    const ctx = await createTestContext({ egyptCatalogue: true });
    const body = await json(await ctx.app.request('/v1/plans'));
    expect(body.plans).toHaveLength(2);
    expect(body.plans[0]).toMatchObject({ code: 'basic', priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, badge: null, name: { en: 'Basic', ar: 'أساسي' } });
    expect(body.plans[1]).toMatchObject({ code: 'pro', priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, badge: 'popular', name: { en: 'Pro', ar: 'احترافي' } });
    expect(body.packs).toEqual([]);
    const dentist = await makeUser(ctx, 'user');
    expect(await json(await api(ctx, dentist.token, '/v1/wallet'))).toMatchObject({ pricePerCase: 2000, tiers: [{ pay: 50_000, bonus: 5000 }], minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000] });
    expect(DEFAULT_CREDITS_SETTINGS).toMatchObject({ pricePerCase: 2000, minTopup: 10_000, topupAmounts: [10_000, 20_000, 50_000], tiers: [{ pay: 50_000, bonus: 5000 }] });
    expect(DEFAULT_TRIAL_CASES).toBe(3);
    expect((await getAppSettings(ctx.db)).trialCases).toBe(3);
    await ctx.close();
  });
});

describe('settings validation: topup amounts and engagement', () => {
  it('topupAmounts: 1-6 ascending amounts, none below the minimum', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const put = (group: string, body: unknown) => api(ctx, owner.token, `/v1/admin/settings/${group}`, { method: 'PUT', body });
    const ok = { ...DEFAULT_CREDITS_SETTINGS, tiers: [], minTopup: 5000, topupAmounts: [5000, 7500] };
    expect((await put('credits', ok)).status).toBe(200);
    for (const topupAmounts of [[], [10_000, 5000], [5000, 5000], [4000, 6000], [5000, 6000, 7000, 8000, 9000, 10_000, 11_000]]) {
      const res = await put('credits', { ...ok, topupAmounts });
      expect(res.status, JSON.stringify(topupAmounts)).toBe(422);
      expect(JSON.stringify((await json(res)).error.fields)).toContain('topupAmounts');
    }
    // The minimum may rise only together with the amounts.
    expect((await put('credits', { ...ok, minTopup: 6000 })).status).toBe(422);
    await ctx.close();
  });

  it('engagement: defaults, audited save, public subset, bad values refused', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    expect((await json(await api(ctx, viewer.token, '/v1/admin/settings'))).engagement).toEqual(DEFAULT_ENGAGEMENT_SETTINGS);
    const next = { ...DEFAULT_ENGAGEMENT_SETTINGS, celebrations: false, levels: { enabled: true, tiers: DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers.map((t) => (t.id === 'silver' ? { ...t, minCases: 30, giftCredits: 3 } : t)) } };
    expect((await api(ctx, viewer.token, '/v1/admin/settings/engagement', { method: 'PUT', body: next })).status).toBe(403);
    const saved = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: next });
    expect(saved.status).toBe(200);
    expect((await json(saved)).engagement).toEqual(next);
    expect((await json(await ctx.app.request('/v1/app-config'))).engagement).toEqual(next);
    const audits = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.targetId, 'engagement'));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: 'settings.update', before: DEFAULT_ENGAGEMENT_SETTINGS, after: next });

    const t = DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers;
    const bad: [unknown, string][] = [
      [{ ...next, celebrations: 'yes' }, 'celebrations'],
      [{ ...next, levels: { enabled: true, tiers: [] } }, 'tiers'],
      [{ ...next, levels: { enabled: true, tiers: [{ ...t[0]!, minCases: 1 }] } }, 'tiers'],
      [{ ...next, levels: { enabled: true, tiers: [t[0]!, t[2]!, t[1]!] } }, 'tiers'],
      [{ ...next, levels: { enabled: true, tiers: [t[0]!, { ...t[1]!, id: 'bronze' }] } }, 'tiers'],
      [{ ...next, levels: { enabled: true, tiers: [t[0]!, { ...t[1]!, giftCredits: -1 }] } }, 'giftCredits'],
      [{ ...next, extra: 1 }, ''],
    ];
    for (const [body, path] of bad) {
      const res = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body });
      expect(res.status, path).toBe(422);
      if (path) expect(JSON.stringify((await json(res)).error.fields), path).toContain(path);
    }
    await ctx.close();
  });
});

describe('yearly price is optional', () => {
  it('a plan without a yearly price is created, shown as null, and refuses yearly checkout', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const body = { code: 'solo', nameEn: 'Solo', nameAr: 'فردي', priceMonthly: 5000, casesPerMonth: 5, features: { formats: ['pdf'], watermark: true, branding: false, driveBackup: false, templates: false, maxDevices: 1, prioritySupport: false } };
    const created = await api(ctx, owner.token, '/v1/admin/plans', { body });
    expect(created.status).toBe(201);
    expect((await json(created)).plan.priceYearly).toBeNull();
    expect((await api(ctx, owner.token, '/v1/admin/plans', { body: { ...body, code: 'solo2', priceYearly: 0 } })).status).toBe(422);
    const patched = await api(ctx, owner.token, '/v1/admin/plans/solo', { method: 'PATCH', body: { priceYearly: 50_000 } });
    expect((await json(patched)).plan.priceYearly).toBe(50_000);
    expect((await json(await api(ctx, owner.token, '/v1/admin/plans/solo', { method: 'PATCH', body: { priceYearly: null } }))).plan.priceYearly).toBeNull();

    const preview = (planCode: string, billing: string) => api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode, billing } });
    const monthly = await preview('solo', 'monthly');
    expect(monthly.status).toBe(200);
    expect((await json(monthly)).preview.amount).toBe(5000);
    const yearly = await preview('solo', 'yearly');
    expect(yearly.status).toBe(422);
    expect(JSON.stringify((await json(yearly)).error.fields)).toContain('yearly_not_offered');
    expect((await preview('monthly', 'yearly')).status).toBe(422);
    await ctx.close();
  });

  it('billing maths: yearly needs a positive price, 0 is how the database says "none"', () => {
    expect(yearlyOf(0)).toBeNull();
    expect(yearlyOf(null)).toBeNull();
    expect(yearlyOf(12_000)).toBe(12_000);
    expect(offersBilling({ priceMonthly: 100, priceYearly: 0 }, 'yearly')).toBe(false);
    expect(offersBilling({ priceMonthly: 100, priceYearly: 0 }, 'monthly')).toBe(true);
    expect(() => priceFor({ priceMonthly: 100, priceYearly: null }, 'yearly')).toThrow('yearly_not_offered');
    expect(priceFor({ priceMonthly: 100, priceYearly: 900 }, 'yearly')).toBe(900);
  });
});

describe('loyalty levels', () => {
  it('reaching a level pays its gift once (wallet bonus row + notice), and /v1/wallet and the licence show the level', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setEngagement(ctx, fastLevels(2));
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await charge(ctx, dentist.token, cases[0]);
    await charge(ctx, dentist.token, cases[1]);
    expect(await json(await api(ctx, dentist.token, '/v1/wallet'))).toMatchObject({ balance: 0, level: { id: 'bronze', cases: 2, next: { id: 'silver', minCases: 3, giftCredits: 2 } } });
    await charge(ctx, dentist.token, cases[2]);
    let rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'bonus', amount: 2 * 1000, reason: 'level:silver', paymentRequestId: null });
    const [u] = await ctx.db.select().from(users).where(eq(users.id, dentist.id));
    expect(u!.walletBalance).toBe(2000);
    // A repeat of the same charge and later charges below the next level pay nothing more.
    await charge(ctx, dentist.token, cases[2]);
    await charge(ctx, dentist.token, cases[3]);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id))).toHaveLength(1);
    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet.level).toMatchObject({ id: 'silver', cases: 4, next: { id: 'gold', minCases: 5 } });
    expect(wallet.ledger[0]).toMatchObject({ kind: 'bonus', levelId: 'silver' });
    expect((await licenceOf(ctx, dentist.token)).level).toMatchObject({ id: 'silver', cases: 4 });
    await charge(ctx, dentist.token, cases[4]);
    rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));
    expect(rows.map((r) => r.reason).sort()).toEqual(['level:gold', 'level:silver']);
    expect(ledgerBalance(rows)).toBe(3000);
    const notes = await ctx.db.select().from(notifications).where(and(eq(notifications.userId, dentist.id), eq(notifications.type, 'level_reached')));
    expect(notes.map((n) => (n.data as { level: string }).level).sort()).toEqual(['gold', 'silver']);
    expect(notes.find((n) => (n.data as { level: string }).level === 'silver')!.data).toEqual({ level: 'silver', giftCredits: 2 });
    await ctx.close();
  });

  it('charges that cross the thresholds at the same moment pay each gift ONCE', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await setEngagement(ctx, fastLevels(2));
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    await charge(ctx, dentist.token);
    await charge(ctx, dentist.token);
    // Cases 3, 4 and 5 arrive together: silver (3) and gold (5) are each paid exactly once.
    const results = await Promise.all([charge(ctx, dentist.token), charge(ctx, dentist.token), charge(ctx, dentist.token)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));
    expect(rows.map((r) => r.reason).sort()).toEqual(['level:gold', 'level:silver']);
    const [u] = await ctx.db.select().from(users).where(eq(users.id, dentist.id));
    expect(u!.walletBalance).toBe(ledgerBalance(rows));
    const notes = await ctx.db.select().from(notifications).where(and(eq(notifications.userId, dentist.id), eq(notifications.type, 'level_reached')));
    expect(notes).toHaveLength(2);
    await ctx.close();
  });

  it('a level gift cannot be inserted twice at database level, and switching levels off pays nothing and hides the level', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 50 });
    const row = { userId: dentist.id, kind: 'bonus', amount: 1000, reason: 'level:silver', createdAt: new Date() };
    await ctx.db.insert(walletLedger).values(row);
    await expect(ctx.db.insert(walletLedger).values(row)).rejects.toThrow();
    // An adjustment with the same text is not a level gift and is not blocked.
    await ctx.db.insert(walletLedger).values({ ...row, kind: 'adjustment' });

    const off = await createTestContext({ simpleCatalogue: true });
    await setEngagement(off, { ...fastLevels(2), levels: { ...fastLevels(2).levels, enabled: false } });
    const d2 = await makeUser(off, 'user', { trialLimitOverride: 50 });
    for (let i = 0; i < 4; i++) await charge(off, d2.token);
    expect(await off.db.select().from(walletLedger).where(eq(walletLedger.userId, d2.id))).toHaveLength(0);
    expect((await json(await api(off, d2.token, '/v1/wallet'))).level).toBeNull();
    expect((await licenceOf(off, d2.token)).level).toBeUndefined();
    await off.close();
    await ctx.close();
  });
});

describe('simplifyCatalog (one-off script)', () => {
  it('brings the old catalogue to Basic and Pro, archives the rest, keeps current subscribers, and is idempotent', async () => {
    const ctx = await createTestContext(); // legacy: basic 300 EGP, pro 600 EGP, +5 pack, old credits (5 EGP, tiers) and a stored credits setting
    const dentist = await makeUser(ctx, 'user');
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    await ctx.db.insert(subscriptions).values({ userId: dentist.id, planId: basic!.id, billing: 'monthly', status: 'active', startsAt: new Date(ctx.now() - DAY_MS), endsAt: new Date(ctx.now() + 29 * DAY_MS), pricePaid: 30_000 });
    await ctx.db.insert(plans).values({ ...BASIC_PLAN, code: 'monthly', nameEn: 'Monthly', nameAr: 'شهري', sort: 3, features: BASIC_PLAN.features });
    await ctx.db.update(appSettings).set({ value: { ...DEFAULT_CREDITS_SETTINGS, enabled: false, pricePerCase: 500, tiers: [{ pay: 10_000, bonus: 1000 }], freeWindowDays: 45 } }).where(eq(appSettings.key, 'credits'));

    await applySimplifyCatalog(ctx.db, ctx.now());

    const live = await ctx.db.select().from(plans).where(and(isNull(plans.removedAt), eq(plans.active, true)));
    expect(live.map((p) => p.code).sort()).toEqual(['basic', 'pro']);
    const byCode = Object.fromEntries(live.map((p) => [p.code, p]));
    expect(byCode.basic).toMatchObject({ priceMonthly: 15_000, priceYearly: 150_000, casesPerMonth: 10, yearlyBonusCases: 0, badge: null, nameEn: 'Basic', nameAr: 'أساسي', sort: 1 });
    expect(byCode.pro).toMatchObject({ priceMonthly: 30_000, priceYearly: 300_000, casesPerMonth: 25, yearlyBonusCases: 0, badge: 'popular', nameEn: 'Pro', nameAr: 'احترافي', sort: 2 });
    // The old Monthly is archived the way the console does it: hidden from dentists, still there, not removed for good.
    const [monthly] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
    expect(monthly).toMatchObject({ active: false, removedAt: null });
    expect((await ctx.db.select().from(packs)).every((p) => p.removedAt !== null && !p.active)).toBe(true);
    const publicPlans = await json(await ctx.app.request('/v1/plans'));
    expect(publicPlans.plans.map((p: { code: string }) => p.code)).toEqual(['basic', 'pro']);
    expect(publicPlans.packs).toEqual([]);
    const [credits] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'credits'));
    expect(credits!.value).toEqual({ ...DEFAULT_CREDITS_SETTINGS, enabled: false, freeWindowDays: 45 });
    // The dentist keeps the plan they have (the same row, now at the new price for newcomers).
    const ent = await getEntitlement(ctx.db, dentist.id, ctx.now(), await getAppSettings(ctx.db));
    expect(ent.plan.id).toBe('basic');

    // Running it again changes nothing.
    const snapshot = async () => JSON.stringify([await ctx.db.select().from(plans), await ctx.db.select().from(packs), await ctx.db.select().from(appSettings)]);
    const before = await snapshot();
    await applySimplifyCatalog(ctx.db, ctx.now() + 60_000);
    expect(await snapshot()).toBe(before);
    await ctx.close();
  });

  it('creates Basic and Pro on a database that has neither and adds the credits setting when none is stored; the --remote SQL is plain statements', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await ctx.db.delete(appSettings).where(eq(appSettings.key, 'credits'));
    await ctx.db.update(plans).set({ priceMonthly: 12_345, casesPerMonth: 9, priceYearly: 99_000 }).where(eq(plans.code, 'monthly'));
    await applySimplifyCatalog(ctx.db, ctx.now());
    const live = await ctx.db.select().from(plans).where(and(isNull(plans.removedAt), eq(plans.active, true)));
    expect(live.map((p) => [p.code, p.priceMonthly, p.casesPerMonth]).sort()).toEqual([['basic', 15_000, 10], ['pro', 30_000, 25]]);
    const [m] = await ctx.db.select().from(plans).where(eq(plans.code, 'monthly'));
    expect(m).toMatchObject({ active: false, removedAt: null });
    const [credits] = await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'credits'));
    expect(credits!.value).toEqual(DEFAULT_CREDITS_SETTINGS);
    const statements = simplifyCatalogStatements(1);
    expect(statements).toHaveLength(5);
    expect(statements.every((s) => s.trim().endsWith(';'))).toBe(true);
    await ctx.close();
  });
});
