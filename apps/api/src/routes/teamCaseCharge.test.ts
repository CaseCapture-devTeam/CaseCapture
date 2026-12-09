import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, PATIENT_PAGE_WALLET_CYCLE, TEAM_CASE_WALLET_CYCLE, ledgerBalance } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { BOTH_SIDES_PAID, api, json, licenceOf, makeUser } from '../test/adminHelpers.js';
import {
  appSettings,
  bonusCredits,
  notifications,
  plans,
  quotaLedger,
  referralRewards,
  subscriptions,
  users,
  walletLedger,
} from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';
import { ensureReferralCode } from '../services/referrals.js';

/**
 * Sharing a case with colleagues (a team case) costs one case, once per case; the dentist's first N team cases (owner setting, default 2) are free. It is
 * charged from the same sources, in the same order, as an export: trial, plan allowance, extra pack, wallet (the test context prices a case at 500 piasters).
 * It earns no level, weekly-goal, streak or invite reward, and its wallet row carries cycle -1.
 */

const teamCharge = (ctx: TestContext, token: string | null, caseRef: string, extra: Record<string, unknown> = {}) =>
  api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'team_case', ...extra } });
const pageCharge = (ctx: TestContext, token: string, caseRef: string) =>
  api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first', kind: 'patient_page' } });
const exportCharge = (ctx: TestContext, token: string, caseRef: string) =>
  api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

const setSetting = (ctx: TestContext, key: string, value: unknown) =>
  value === null
    ? ctx.db.delete(appSettings).where(eq(appSettings.key, key))
    : ctx.db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
const setFree = (ctx: TestContext, value: number | null) => setSetting(ctx, 'team_case_free', value);

async function subscribe(ctx: TestContext, userId: string, casesPerMonth: number | null) {
  const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
  await ctx.db.update(plans).set({ casesPerMonth }).where(eq(plans.id, basic!.id));
  await ctx.db
    .insert(subscriptions)
    .values({
      userId,
      planId: basic!.id,
      billing: 'monthly',
      status: 'active',
      startsAt: new Date(ctx.now() - DAY_MS),
      endsAt: new Date(ctx.now() + 29 * DAY_MS),
      pricePaid: 30_000,
    });
}

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

const rowsOf = (ctx: TestContext, userId: string) =>
  ctx.db
    .select()
    .from(quotaLedger)
    .where(eq(quotaLedger.userId, userId))
    .orderBy(sql`rowid`);
const teamsOf = async (ctx: TestContext, userId: string) => (await rowsOf(ctx, userId)).filter((r) => r.kind === 'team_case');
const balanceOf = async (ctx: TestContext, userId: string) =>
  (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;

/** A dentist whose one free-trial case is already used (so only the wallet, a plan or a pack can pay). */
async function walletDentist(ctx: TestContext) {
  const d = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
  await ctx.db
    .insert(quotaLedger)
    .values({
      userId: d.id,
      caseUuid: randomUUID(),
      eventId: randomUUID(),
      source: 'trial',
      countedAt: new Date(ctx.now() - 5000),
      cycle: 1,
      reason: 'first',
    });
  return d;
}

/** A dentist with `trial` free-trial cases and nothing else. */
const trialDentist = (ctx: TestContext, trial: number) => makeUser(ctx, 'user', { trialLimitOverride: trial });

describe('POST /v1/charges with kind "team_case": the request', () => {
  it('refuses a team case that is not cycle 1 / reason first, legacy, an unknown kind and extra keys; an old app (no kind) still charges an export', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    expect(
      (await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'window_expired', kind: 'team_case' } })).status,
    ).toBe(422);
    expect(
      (await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'photos_replaced', kind: 'team_case' } })).status,
    ).toBe(422);
    expect((await teamCharge(ctx, d.token, c, { legacy: true })).status).toBe(422);
    expect((await teamCharge(ctx, d.token, c, { price: 0 })).status).toBe(422);
    expect((await teamCharge(ctx, d.token, 'not-a-uuid')).status).toBe(422);
    expect((await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 1, reason: 'first', kind: 'team' } })).status).toBe(422);
    expect((await teamCharge(ctx, null, c)).status).toBe(401);
    expect(await rowsOf(ctx, d.id)).toHaveLength(0);

    const old = await exportCharge(ctx, d.token, c);
    expect(old.status).toBe(200);
    expect((await rowsOf(ctx, d.id)).map((r) => [r.kind, r.source])).toEqual([['export', 'trial']]);
    await ctx.close();
  });
});

describe('the free first team cases', () => {
  it('the first 2 team cases of a dentist are free (counted, in the ledger), and the answer says how many are left; then the normal sources pay', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 2);
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push(await teamCharge(ctx, d.token, randomUUID()));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 402]);
    const bodies = await Promise.all(answers.slice(0, 4).map((r) => json(r)));
    expect(bodies.map((b) => [b.source, b.freeTeamCasesLeft, b.alreadyCharged, b.cycle, b.reason, b.charged])).toEqual([
      ['free_team', 1, false, 1, 'first', 0],
      ['free_team', 0, false, 1, 'first', 0],
      ['trial', 0, false, 1, 'first', 0],
      ['trial', 0, false, 1, 'first', 0],
    ]);
    // A team charge never reports the page counter.
    expect(bodies.every((b) => b.freePagesLeft === undefined)).toBe(true);
    expect((await teamsOf(ctx, d.id)).map((r) => [r.source, r.kind, r.cycle, r.reason, r.charged, r.overage])).toEqual([
      ['free_team', 'team_case', 1, 'first', 0, false],
      ['free_team', 'team_case', 1, 'first', 0, false],
      ['trial', 'team_case', 1, 'first', 0, false],
      ['trial', 'team_case', 1, 'first', 0, false],
    ]);
    // The free ones used no trial case; the others did.
    expect((await licenceOf(ctx, d.token)).quota.trialUsed).toBe(2);
    await ctx.close();
  });

  it('the free team cases come before the plan, the packs and the wallet, and a free one touches none of them', async () => {
    const ctx = await createTestContext();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 3);
    await ctx.db.insert(bonusCredits).values({ userId: d.id, cases: 2, source: 'test' });
    await credit(ctx, d.id, 1000);
    const a = await json(await teamCharge(ctx, d.token, randomUUID()));
    const b = await json(await teamCharge(ctx, d.token, randomUUID()));
    expect([a.source, b.source]).toEqual(['free_team', 'free_team']);
    const licence = await licenceOf(ctx, d.token);
    expect(licence.quota.usedThisPeriod).toBe(0);
    expect(licence.quota.bonusRemaining).toBe(2);
    expect(licence.wallet?.balance).toBe(1000);
    expect(licence.teamCases).toEqual({ free: 2, freeLeft: 0 });
    await ctx.close();
  });

  it('the free team cases and the free patient pages are two separate allowances', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 5);
    expect((await json(await pageCharge(ctx, d.token, randomUUID()))).source).toBe('free_page');
    expect((await json(await pageCharge(ctx, d.token, randomUUID()))).source).toBe('free_page');
    expect((await json(await pageCharge(ctx, d.token, randomUUID()))).source).toBe('trial');
    expect((await licenceOf(ctx, d.token)).teamCases).toEqual({ free: 2, freeLeft: 2 });
    expect(await json(await teamCharge(ctx, d.token, randomUUID()))).toMatchObject({ source: 'free_team', freeTeamCasesLeft: 1 });
    expect(await json(await teamCharge(ctx, d.token, randomUUID()))).toMatchObject({ source: 'free_team', freeTeamCasesLeft: 0 });
    const licence = await licenceOf(ctx, d.token);
    expect(licence.teamCases).toEqual({ free: 2, freeLeft: 0 });
    expect(licence.patientPages).toEqual({ free: 2, freeLeft: 0 });
    await ctx.close();
  });

  it('is the owner setting: 0 = no free ones, 5 = five; lowering it below what was used leaves none (never negative); a bad stored value means 2', async () => {
    const ctx = await createTestContext();
    const none = await trialDentist(ctx, 3);
    await setFree(ctx, 0);
    const first = await json(await teamCharge(ctx, none.token, randomUUID()));
    expect(first).toMatchObject({ source: 'trial', freeTeamCasesLeft: 0 });
    expect((await licenceOf(ctx, none.token)).teamCases).toEqual({ free: 0, freeLeft: 0 });

    await setFree(ctx, 5);
    const five = await trialDentist(ctx, 1);
    const sources: string[] = [];
    for (let i = 0; i < 6; i++) sources.push((await json(await teamCharge(ctx, five.token, randomUUID()))).source);
    expect(sources).toEqual(['free_team', 'free_team', 'free_team', 'free_team', 'free_team', 'trial']);
    expect((await licenceOf(ctx, five.token)).teamCases).toEqual({ free: 5, freeLeft: 0 });

    await setFree(ctx, 1);
    expect((await licenceOf(ctx, five.token)).teamCases).toEqual({ free: 1, freeLeft: 0 });
    const fresh = await trialDentist(ctx, 1);
    expect((await licenceOf(ctx, fresh.token)).teamCases).toEqual({ free: 1, freeLeft: 1 });

    for (const bad of [99, -1, 2.5, 'two']) {
      await setSetting(ctx, 'team_case_free', bad);
      expect([bad, (await licenceOf(ctx, fresh.token)).teamCases]).toEqual([bad, { free: 2, freeLeft: 2 }]);
    }
    await setFree(ctx, null);
    expect((await licenceOf(ctx, fresh.token)).teamCases).toEqual({ free: 2, freeLeft: 2 });
    // A bad stored value also means 2 for the charge itself.
    await setSetting(ctx, 'team_case_free', 99);
    expect(await json(await teamCharge(ctx, fresh.token, randomUUID()))).toMatchObject({ source: 'free_team', freeTeamCasesLeft: 1 });
    await ctx.close();
  });
});

describe('a team case costs one case, once per case', () => {
  async function paying() {
    const ctx = await createTestContext();
    await setFree(ctx, 0);
    return ctx;
  }

  it('is charged from the trial, then the plan allowance, then an extra pack, then the wallet, then refused with the export answer (402 no_allowance)', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 1);
    await ctx.db.insert(bonusCredits).values({ userId: d.id, cases: 1, source: 'test' });
    await credit(ctx, d.id, 500);
    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const answers = [];
    for (const c of cases) answers.push(await teamCharge(ctx, d.token, c));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 402]);
    expect((await teamsOf(ctx, d.id)).map((r) => [r.source, r.charged])).toEqual([
      ['plan', 0],
      ['bonus', 0],
      ['wallet', 500],
    ]);
    expect(await json(answers[2]!)).toMatchObject({ source: 'wallet', charged: 500, alreadyCharged: false, freeTeamCasesLeft: 0 });
    expect(await balanceOf(ctx, d.id)).toBe(0);
    const refused = await json(answers[3]!);
    expect(refused.error.code).toBe('no_allowance');
    expect(refused.error.fields).toEqual([
      { path: 'reason', code: 'limit_reached' },
      { path: 'canTopUp', code: 'true' },
    ]);
    // Nothing was written for the refused one: no ledger row, no wallet row.
    expect(await teamsOf(ctx, d.id)).toHaveLength(3);
    expect(
      await ctx.db
        .select()
        .from(walletLedger)
        .where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge'))),
    ).toHaveLength(1);
    await ctx.close();
  });

  it('a trial dentist with no trial case left is refused with trial_exhausted; a team case uses one of the trial cases when it has one', async () => {
    const ctx = await paying();
    const d = await trialDentist(ctx, 1);
    expect((await teamCharge(ctx, d.token, randomUUID())).status).toBe(200);
    const refused = await teamCharge(ctx, d.token, randomUUID());
    expect(refused.status).toBe(402);
    expect((await json(refused)).error.fields).toContainEqual({ path: 'reason', code: 'trial_exhausted' });
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    await ctx.close();
  });

  it('on a plan the team case uses one case of the allowance, shown in the licence', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 5);
    await teamCharge(ctx, d.token, randomUUID());
    await exportCharge(ctx, d.token, randomUUID());
    const q = (await licenceOf(ctx, d.token)).quota;
    expect([q.usedThisPeriod, q.monthlyLimit]).toEqual([2, 5]);
    await ctx.close();
  });

  it('a second charge for the same case (a retry, another device, sharing again after a stop, months later) takes nothing', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, 3);
    await credit(ctx, d.id, 1000);
    const c = randomUUID();
    const first = await json(await teamCharge(ctx, d.token, c));
    expect(first).toMatchObject({ source: 'plan', alreadyCharged: false });
    ctx.advance(200 * DAY_MS); // no free window for a team case
    const again = await json(await teamCharge(ctx, d.token, c));
    expect(again).toMatchObject({ source: 'plan', alreadyCharged: true, cycle: 1, charged: 0, chargedAt: first.chargedAt });
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(1000);
    await ctx.close();
  });

  it('a repeat of a FREE team case answers "already charged" with the same source and does not spend another free one', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({
      source: 'free_team',
      alreadyCharged: false,
      freeTeamCasesLeft: 1,
    });
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({
      source: 'free_team',
      alreadyCharged: true,
      freeTeamCasesLeft: 1,
    });
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    expect((await licenceOf(ctx, d.token)).teamCases).toEqual({ free: 2, freeLeft: 1 });
    await ctx.close();
  });

  it('the export, the page and the team sharing of ONE case are three charges that never meet: each is charged once, each keeps its own cycles and wallet row', async () => {
    const ctx = await paying();
    await setSetting(ctx, 'patient_page_free', 0);
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 5000);
    const c = randomUUID();
    expect((await json(await exportCharge(ctx, d.token, c))).source).toBe('wallet');
    expect((await json(await pageCharge(ctx, d.token, c))).source).toBe('wallet');
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({
      source: 'wallet',
      charged: 500,
      alreadyCharged: false,
      cycle: 1,
    });
    // A repeat of each is "already charged"; the export's next cycle is a new export charge, the other two are untouched.
    expect(await json(await exportCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    expect(await json(await pageCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    const next = await json(await api(ctx, d.token, '/v1/charges', { body: { caseRef: c, cycle: 2, reason: 'photos_replaced' } }));
    expect(next).toMatchObject({ alreadyCharged: false, cycle: 2 });
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, cycle: 1 });
    expect((await rowsOf(ctx, d.id)).filter((r) => r.source !== 'trial').map((r) => [r.kind, r.cycle])).toEqual([
      ['export', 1],
      ['patient_page', 1],
      ['team_case', 1],
      ['export', 2],
    ]);
    // Wallet: the page's own row (cycle 0) and the team case's (cycle -1) next to the export's (cycles 1 and 2); the balance is exactly the ledger.
    const wallet = await ctx.db
      .select()
      .from(walletLedger)
      .where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge')));
    expect(wallet.map((w) => [w.caseRef === c, w.cycle, w.amount]).sort()).toEqual([
      [true, -1, -500],
      [true, 0, -500],
      [true, 1, -500],
      [true, 2, -500],
    ]);
    expect(TEAM_CASE_WALLET_CYCLE).toBe(-1);
    expect(wallet.find((w) => w.cycle === TEAM_CASE_WALLET_CYCLE)).toBeTruthy();
    expect(wallet.find((w) => w.cycle === PATIENT_PAGE_WALLET_CYCLE)).toBeTruthy();
    expect(await balanceOf(ctx, d.id)).toBe(3000);
    expect(ledgerBalance(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, d.id)))).toBe(3000);
    await ctx.close();
  });

  it('a double tap (two requests at the same moment for the same case) charges once; both get a 200, exactly one says it charged', async () => {
    const ctx = await paying();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const c = randomUUID();
    const [a, b] = await Promise.all([teamCharge(ctx, d.token, c), teamCharge(ctx, d.token, c)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bodies = [await json(a), await json(b)];
    expect(bodies.filter((x) => x.alreadyCharged === false)).toHaveLength(1);
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    expect(
      await ctx.db
        .select()
        .from(walletLedger)
        .where(and(eq(walletLedger.userId, d.id), eq(walletLedger.kind, 'charge'))),
    ).toHaveLength(1);
    await ctx.close();
  });

  it('three devices at the same moment for the same case, then a fourth later, take the free one once and nothing more', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 5);
    const c = randomUUID();
    const answers = await Promise.all([teamCharge(ctx, d.token, c), teamCharge(ctx, d.token, c), teamCharge(ctx, d.token, c)]);
    const bodies = await Promise.all(answers.map((r) => json(r)));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(bodies.filter((b) => b.alreadyCharged === false)).toHaveLength(1);
    expect(bodies.every((b) => b.source === 'free_team')).toBe(true);
    expect(await json(await teamCharge(ctx, d.token, c))).toMatchObject({ alreadyCharged: true, freeTeamCasesLeft: 1 });
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    await ctx.close();
  });

  it('two requests for two cases with ONE wallet credit left: exactly one pays, the balance never goes below zero', async () => {
    const ctx = await paying();
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const results = await Promise.all([teamCharge(ctx, d.token, randomUUID()), teamCharge(ctx, d.token, randomUUID())]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(await balanceOf(ctx, d.id)).toBe(0);
    expect(await teamsOf(ctx, d.id)).toHaveLength(1);
    await ctx.close();
  });

  it('two requests for two cases at the very last free team case: exactly one is free, the other goes to the next source', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 1);
    const d = await trialDentist(ctx, 5);
    const results = await Promise.all([teamCharge(ctx, d.token, randomUUID()), teamCharge(ctx, d.token, randomUUID())]);
    const sources = (await Promise.all(results.map((r) => json(r)))).map((b) => b.source).sort();
    expect(sources).toEqual(['free_team', 'trial']);
    await ctx.close();
  });

  it("one dentist cannot use another dentist's team charge (the proof is per account)", async () => {
    const ctx = await paying();
    const a = await trialDentist(ctx, 3);
    const b = await trialDentist(ctx, 3);
    const c = randomUUID();
    await teamCharge(ctx, a.token, c);
    expect(await json(await teamCharge(ctx, b.token, c))).toMatchObject({ alreadyCharged: false });
    expect(await teamsOf(ctx, b.id)).toHaveLength(1);
    await ctx.close();
  });

  it('a suspended account is refused, like for an export; so is an unverified e-mail when the owner asks for verification', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user', { status: 'suspended' });
    expect((await teamCharge(ctx, d.token, randomUUID())).status).toBe(403);
    expect(await rowsOf(ctx, d.id)).toHaveLength(0);

    await setSetting(ctx, 'registration', { open: true, emailVerificationRequired: true });
    const u = await makeUser(ctx, 'user', { emailVerifiedAt: null });
    const refused = await teamCharge(ctx, u.token, randomUUID());
    expect([refused.status, (await json(refused)).error.code]).toEqual([403, 'email_unverified']);
    expect(await rowsOf(ctx, u.id)).toHaveLength(0);
    await ctx.close();
  });

  it('works for a dentist on an unlimited plan: it takes nothing from the wallet', async () => {
    const ctx = await paying();
    const d = await makeUser(ctx, 'user');
    await subscribe(ctx, d.id, null);
    await credit(ctx, d.id, 1000);
    expect(await json(await teamCharge(ctx, d.token, randomUUID()))).toMatchObject({ source: 'plan', charged: 0 });
    expect(await balanceOf(ctx, d.id)).toBe(1000);
    await ctx.close();
  });
});

describe('a team charge earns no level, weekly-goal, streak or invite reward (only exports do)', () => {
  const registerBody = { name: 'Dr Team', phone: '01012345690', email: 'team-charge@example.com', password: 'goodpass1' };

  it('with every reward switched on, free, trial, plan, pack and wallet team charges move none of them; an export on the same account moves all of them', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx, 'user');
    const code = await ensureReferralCode(ctx.db, inviter.id);
    const settings = {
      ...DEFAULT_ENGAGEMENT_SETTINGS,
      referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...BOTH_SIDES_PAID, trigger: 'first_export' },
      weeklyGoal: { enabled: true, cases: 3, giftCredits: 2 },
      streak: { enabled: true, everyWeeks: 2, giftCredits: 2 },
      levels: {
        enabled: true,
        tiers: [...DEFAULT_ENGAGEMENT_SETTINGS.levels.tiers.map((t) => (t.id === 'silver' ? { ...t, minCases: 1, giftCredits: 3 } : t))],
      },
    };
    const put = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: settings });
    expect([put.status, JSON.stringify(await json(put))]).toEqual([200, expect.anything()]);
    await setFree(ctx, 1);

    const res = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify({ ...registerBody, ref: code }),
    });
    expect(res.status).toBe(201);
    const [invitee] = await ctx.db.select().from(users).where(eq(users.email, registerBody.email));
    const token = (await json(res)).accessToken as string;
    expect(invitee!.referredBy).toBe(inviter.id);
    // Make every source available: a plan with room, an extra pack, a wallet credit.
    await ctx.db.update(users).set({ trialLimitOverride: 3 }).where(eq(users.id, invitee!.id));
    for (let i = 0; i < 3; i++) expect((await teamCharge(ctx, token, randomUUID())).status).toBe(200); // free, trial, trial
    await subscribe(ctx, invitee!.id, 10);
    await ctx.db.insert(bonusCredits).values({ userId: invitee!.id, cases: 5, source: 'test' });
    await credit(ctx, invitee!.id, 5000);
    for (let i = 0; i < 4; i++) expect((await teamCharge(ctx, token, randomUUID())).status).toBe(200); // plan

    const sources = (await teamsOf(ctx, invitee!.id)).map((r) => r.source);
    expect(sources).toEqual(['free_team', 'trial', 'trial', 'plan', 'plan', 'plan', 'plan']);
    const licence = await licenceOf(ctx, token);
    expect(licence.rewards?.weekly).toEqual({ cases: 0, rewarded: false });
    expect(licence.rewards?.streak.weeks).toBe(0);
    expect(licence.rewards?.giftsEarned).toBe(0);
    expect(licence.level?.cases).toBe(0);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.kind, 'bonus'))).toHaveLength(0);
    expect((await ctx.db.select().from(notifications)).filter((n) => ['level_reached', 'referral_reward'].includes(n.type))).toHaveLength(
      0,
    );
    const [inviterRow] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, inviter.id));
    expect(inviterRow!.b).toBe(0);
    expect(await balanceOf(ctx, invitee!.id)).toBe(5000);

    // The same account, one real export: the rewards are live and move.
    expect((await exportCharge(ctx, token, randomUUID())).status).toBe(200);
    const after = await licenceOf(ctx, token);
    expect(after.rewards?.weekly.cases).toBe(1);
    expect(after.level?.cases).toBe(1);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect((await ctx.db.select().from(notifications)).filter((n) => n.type === 'level_reached')).toHaveLength(1);
    await ctx.close();
  });

  it('every query that counts cases for levels, goals, streaks, invites, the console and the insights filters on kind = export (a source check)', async () => {
    // The counting queries live in a few services; this pins that none of them counts quota_ledger rows without the kind filter.
    const { readFileSync } = await import('node:fs');
    const files = ['levels.ts', 'rewards.ts', 'adminUsers.ts', 'insightOpportunities.ts'];
    for (const f of files) {
      const text = readFileSync(new URL(`../services/${f}`, import.meta.url), 'utf8');
      // Every "cases total" / level / goal count mentions the export kind.
      expect(text, f).toMatch(/kind = 'export'/);
    }
    const rewards = readFileSync(new URL('../services/rewards.ts', import.meta.url), 'utf8');
    expect(rewards).toContain("const QUALIFYING = sql`kind = 'export' and cycle = 1");
    const levels = readFileSync(new URL('../services/levels.ts', import.meta.url), 'utf8');
    expect(levels).toContain("kind = 'export'");
    const adminUsers = readFileSync(new URL('../services/adminUsers.ts', import.meta.url), 'utf8');
    expect(adminUsers).toContain("q.kind = 'export') as cases_total");
  });
});

describe('what the rest of the app sees of a team charge', () => {
  it('the pulse licence fingerprint moves with a team charge, free or paid, and not otherwise', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const pulse = async () => {
      ctx.advance(61_000);
      return (await json(await api(ctx, d.token, '/v1/me/pulse'))).licence as string;
    };
    const start = await pulse();
    expect(await pulse()).toBe(start);
    await teamCharge(ctx, d.token, randomUUID());
    const afterFree = await pulse();
    expect(afterFree).not.toBe(start);
    await teamCharge(ctx, d.token, randomUUID());
    const afterSecond = await pulse();
    expect(afterSecond).not.toBe(afterFree);
    await teamCharge(ctx, d.token, randomUUID()); // trial
    const afterTrial = await pulse();
    expect(afterTrial).not.toBe(afterSecond);
    expect(await pulse()).toBe(afterTrial);
    await ctx.close();
  });

  it('the licence claim says how many free team cases there are and how many are left, before and after', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    expect((await licenceOf(ctx, d.token)).teamCases).toEqual({ free: 2, freeLeft: 2 });
    const res = await json(await teamCharge(ctx, d.token, randomUUID()));
    // The licence card in the charge answer is already the fresh one.
    const { verifyLicence } = await import('@casecapture/shared');
    expect((await verifyLicence(res.licence, ctx.config.LICENCE_PUBLIC_JWK!)).teamCases).toEqual({ free: 2, freeLeft: 1 });
    expect((await licenceOf(ctx, d.token)).teamCases).toEqual({ free: 2, freeLeft: 1 });
    await ctx.close();
  });

  it('GET /v1/wallet lists the team cases that cost no credits (free, trial, plan, pack) next to the pages, each with its kind; the wallet-paid ones are a charge with cycle -1', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    await setFree(ctx, 1);
    await credit(ctx, d.id, 500);
    await teamCharge(ctx, d.token, randomUUID()); // free
    ctx.advance(1000);
    await teamCharge(ctx, d.token, randomUUID()); // trial
    ctx.advance(1000);
    await pageCharge(ctx, d.token, randomUUID()); // a page: free (the page setting is separate)
    const wallet = await json(await api(ctx, d.token, '/v1/wallet'));
    expect(wallet.pages.map((p: { kind: string; source: string }) => [p.kind, p.source])).toEqual([
      ['patient_page', 'free_page'],
      ['team_case', 'trial'],
      ['team_case', 'free_team'],
    ]);
    expect(Object.keys(wallet.pages[0]).sort()).toEqual(['at', 'id', 'kind', 'source']);
    expect(wallet.ledger.filter((e: { kind: string }) => e.kind === 'charge')).toEqual([]);
    await ctx.close();
  });

  it('a wallet-paid team case shows in the wallet ledger as a charge with the team cycle (-1), and not in the "no credits" list', async () => {
    const ctx = await createTestContext();
    await setFree(ctx, 0);
    const d = await walletDentist(ctx);
    await credit(ctx, d.id, 500);
    const c = randomUUID();
    await teamCharge(ctx, d.token, c);
    const wallet = await json(await api(ctx, d.token, '/v1/wallet'));
    expect(wallet.ledger.filter((e: { kind: string }) => e.kind === 'charge')).toMatchObject([
      { kind: 'charge', amount: -500, caseRef: c, cycle: TEAM_CASE_WALLET_CYCLE },
    ]);
    expect(wallet.pages).toEqual([]);
    await ctx.close();
  });

  it('the stored team charge says nothing about the case but its anonymous id', async () => {
    const ctx = await createTestContext();
    const d = await trialDentist(ctx, 3);
    const c = randomUUID();
    await teamCharge(ctx, d.token, c);
    const [row] = await teamsOf(ctx, d.id);
    expect(row!.caseUuid).toBe(c);
    expect(row).toMatchObject({ kind: 'team_case', cycle: 1, reason: 'first', source: 'free_team' });
    await ctx.close();
  });
});
