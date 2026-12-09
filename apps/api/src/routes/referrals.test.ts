import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, REFERRAL_CODE_ALPHABET, ledgerBalance, makeReferralCode, normalizeReferralCode, verifyLicence } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { BOTH_SIDES_PAID, api, json, licenceOf, makeUser, submitPlanRequest, submitTopupRequest } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, notifications, quotaLedger, referralRewards, users, walletLedger } from '../db/schema.js';
import { runAtomic } from '../db/atomic.js';
import { DAY_MS, ownerMonthStart } from '../lib/billingMath.js';
import { ensureReferralCode, referralRewardOnChargeStmts } from '../services/referrals.js';
import { chargeCaseStmts } from '../services/quota.js';
import { getAppSettings } from '../services/settings.js';
import { getEntitlement } from '../services/entitlement.js';
import { getCreditsSettings } from '../services/consoleSettings.js';

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const registerBody = (ref?: string, n = 1) => ({ name: `Dr Test ${n}`, phone: `0101234567${n}`, email: `ref${n}@example.com`, password: 'goodpass1', ...(ref === undefined ? {} : { ref }) });
const register = (ctx: TestContext, body: unknown) =>
  ctx.app.request('/v1/auth/register', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify(body) });

async function invitedPair(ctx: TestContext, inviteeOverrides: Partial<typeof users.$inferInsert> = {}) {
  const inviter = await makeUser(ctx, 'user');
  const code = await ensureReferralCode(ctx.db, inviter.id);
  const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id, ...inviteeOverrides });
  return { inviter, invitee, code };
}

async function rewardRows(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  return rows.filter((r) => (r.reason ?? '').startsWith('referral:'));
}

async function balanceOf(ctx: TestContext, userId: string) {
  const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId));
  return row!.b;
}

async function expectBalancesMatchLedger(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  expect(await balanceOf(ctx, userId)).toBe(ledgerBalance(rows));
}

async function putEngagement(ctx: TestContext, token: string, patch: Partial<typeof DEFAULT_ENGAGEMENT_SETTINGS['referrals']>) {
  return api(ctx, token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...BOTH_SIDES_PAID, ...patch } } });
}

/** The owner saves "both sides are paid" (2 for the inviter, 1 for the invited dentist); the shipped default pays the inviter only. */
const payBothSides = async (ctx: TestContext) => {
  const owner = await makeUser(ctx, 'owner');
  expect((await putEngagement(ctx, owner.token, {})).status).toBe(200);
  return owner;
};

describe('referral codes', () => {
  it('are 7 characters from the unambiguous alphabet, and normalised for lookup', () => {
    for (let i = 0; i < 200; i++) {
      const code = makeReferralCode();
      expect(code).toHaveLength(7);
      for (const ch of code) expect(REFERRAL_CODE_ALPHABET).toContain(ch);
    }
    expect(REFERRAL_CODE_ALPHABET).not.toMatch(/[01OILSZBUV25]/);
    expect(normalizeReferralCode('acd-ef34')).toBe('ACDEF34');
    expect(normalizeReferralCode('ACDEF3')).toBeNull();
    expect(normalizeReferralCode('ACDEF3O')).toBeNull();
    expect(normalizeReferralCode(undefined)).toBeNull();
  });

  it('GET /v1/referral creates a stable code lazily, is unique per dentist and carries the counters', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx, 'user');
    const b = await makeUser(ctx, 'user');
    const [before] = await ctx.db.select({ c: users.referralCode }).from(users).where(eq(users.id, a.id));
    expect(before!.c).toBeNull();

    const first = await json(await api(ctx, a.token, '/v1/referral'));
    // Shipped defaults: 2 credits for the inviter, nothing extra for the invited dentist (they have the normal trial), at most 10 a month.
    expect(first).toMatchObject({ enabled: true, inviterCredits: 2, inviteeCredits: 0, monthlyCap: 10, rewardedThisMonth: 0, invited: 0, joined: 0 });
    expect(first.code).toMatch(/^[A-Z0-9]{7}$/);
    expect(first.link).toBe(`http://localhost:5173/register?ref=${first.code}`);
    const again = await json(await api(ctx, a.token, '/v1/referral'));
    expect(again.code).toBe(first.code);
    const other = await json(await api(ctx, b.token, '/v1/referral'));
    expect(other.code).not.toBe(first.code);

    expect((await api(ctx, null, '/v1/referral')).status).toBe(401);
    await ctx.close();
  });

  it('two calls at the same moment still give one code', async () => {
    const ctx = await createTestContext();
    const a = await makeUser(ctx, 'user');
    const codes = await Promise.all([1, 2, 3, 4].map(() => ensureReferralCode(ctx.db, a.id)));
    expect(new Set(codes).size).toBe(1);
    await ctx.close();
  });

  it('staff accounts cannot invite, and the owner switch hides the code', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    expect(await json(await api(ctx, owner.token, '/v1/referral'))).toMatchObject({ enabled: false, code: null, link: null });
    expect((await putEngagement(ctx, owner.token, { enabled: false })).status).toBe(200);
    expect(await json(await api(ctx, dentist.token, '/v1/referral'))).toMatchObject({ enabled: false, code: null, link: null });
    await ctx.close();
  });
});

describe('sign-up with an invite code', () => {
  it('a valid code (any case, with dashes) of an active dentist is remembered; new dentists get their own code', async () => {
    const ctx = await createTestContext();
    const inviter = await makeUser(ctx, 'user');
    const code = await ensureReferralCode(ctx.db, inviter.id);
    const res = await register(ctx, registerBody(`${code.slice(0, 3)}-${code.slice(3).toLowerCase()}`));
    expect(res.status).toBe(201);
    const [row] = await ctx.db.select().from(users).where(eq(users.email, 'ref1@example.com'));
    expect(row!.referredBy).toBe(inviter.id);
    expect(row!.referralCode).toMatch(/^[A-Z0-9]{7}$/);
    expect(row!.referralCode).not.toBe(code);

    const stats = await json(await api(ctx, inviter.token, '/v1/referral'));
    expect(stats).toMatchObject({ invited: 1, joined: 0 });
    await ctx.close();
  });

  it('an unknown, malformed, suspended or staff code is ignored without blocking the sign-up', async () => {
    const ctx = await createTestContext();
    const suspended = await makeUser(ctx, 'user', { status: 'suspended', referralCode: 'KKKKKK3' });
    const staff = await makeUser(ctx, 'manager', { referralCode: 'MMMMMM3' });
    void suspended;
    void staff;
    const attempts = ['QQQQQQ4', 'nonsense!', 'KKKKKK3', 'MMMMMM3'];
    for (const [i, ref] of attempts.entries()) {
      const res = await register(ctx, registerBody(ref, i + 1));
      expect(res.status, ref).toBe(201);
    }
    const rows = await ctx.db.select().from(users).where(eq(users.role, 'user'));
    expect(rows.filter((r) => r.email.startsWith('ref')).map((r) => r.referredBy)).toEqual([null, null, null, null]);
    await ctx.close();
  });

  it('nobody can invite themselves: the new account never matches a code that existed before it', async () => {
    const ctx = await createTestContext();
    const res = await register(ctx, registerBody('ACDEF34'));
    expect(res.status).toBe(201);
    const [row] = await ctx.db.select().from(users).where(eq(users.email, 'ref1@example.com'));
    expect(row!.referredBy).toBeNull();
    // Even a hand-edited row cannot point at itself through the sign-up path: the code is looked up before the row exists.
    expect(row!.referralCode).not.toBe('ACDEF34');
    await ctx.close();
  });
});

/** The invited dentist exports a case: a new case reference, charged online (this is what "export" means to the server). */
const exportCase = (ctx: TestContext, token: string, caseRef: string = randomUUID()) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

const notesOf = async (ctx: TestContext, userId: string) => (await ctx.db.select().from(notifications).where(eq(notifications.userId, userId))).filter((n) => n.type === 'referral_reward');

/** A fixed, future time inside a calendar month (UTC), so tests do not depend on the day they run. */
const midMonth = (ctx: TestContext, monthsAhead: number) => ownerMonthStart(ctx.now(), monthsAhead) + 10 * DAY_MS;

describe('the reward', () => {
  it('pays both when the invitee exports their FIRST case: ledger, balances, row, notices; the invitee payment path pays nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await payBothSides(ctx);
    const { inviter, invitee } = await invitedPair(ctx);

    const res = await exportCase(ctx, invitee.token);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ source: 'trial', alreadyCharged: false });

    // Both sides paid (set by the owner above): the inviter gets 2 credits (2000 piasters at 10 EGP), the new dentist 1 credit.
    const expected = [[invitee, 'invitee', 1000, 1], [inviter, 'inviter', 2000, 2]] as const;
    for (const [who, side, amount, credits] of expected) {
      const rows = await rewardRows(ctx, who.id);
      expect(rows.map((r) => [r.kind, r.amount, r.reason])).toEqual([['bonus', amount, `referral:${side}:${invitee.id}`]]);
      expect(await balanceOf(ctx, who.id)).toBe(amount);
      await expectBalancesMatchLedger(ctx, who.id);
      const notes = await notesOf(ctx, who.id);
      expect(notes).toHaveLength(1);
      expect(notes[0]!.data).toEqual({ role: side, credits, amount, trigger: 'first_export' });
    }
    const rewards = await ctx.db.select().from(referralRewards);
    expect(rewards).toHaveLength(1);
    expect(rewards[0]).toMatchObject({ inviterId: inviter.id, inviteeId: invitee.id, paymentRequestId: null, inviterAmount: 2000, inviteeAmount: 1000 });

    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ invited: 1, joined: 1, rewardedThisMonth: 1 });
    await ctx.close();
  });

  it('with the untouched defaults the invitee first export pays the inviter 2 credits and the invited dentist nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    // No settings saved at all: whatever the code ships with decides.
    expect(await ctx.db.select().from(appSettings).where(eq(appSettings.key, 'engagement'))).toHaveLength(0);
    const { inviter, invitee } = await invitedPair(ctx);

    const res = await exportCase(ctx, invitee.token);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ source: 'trial', alreadyCharged: false });

    // The inviter: 2 credits (2000 piasters at 10 EGP), one ledger row, one notice.
    expect((await rewardRows(ctx, inviter.id)).map((r) => [r.kind, r.amount, r.reason])).toEqual([['bonus', 2000, `referral:inviter:${invitee.id}`]]);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    await expectBalancesMatchLedger(ctx, inviter.id);
    const inviterNotes = await notesOf(ctx, inviter.id);
    expect(inviterNotes).toHaveLength(1);
    expect(inviterNotes[0]!.data).toEqual({ role: 'inviter', credits: 2, amount: 2000, trigger: 'first_export' });

    // The invited dentist: nothing extra. No ledger row, no balance, no notice.
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(0);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, invitee.id))).toHaveLength(0);
    expect(await balanceOf(ctx, invitee.id)).toBe(0);
    expect(await notesOf(ctx, invitee.id)).toHaveLength(0);

    const rewards = await ctx.db.select().from(referralRewards);
    expect(rewards).toHaveLength(1);
    expect(rewards[0]).toMatchObject({ inviterId: inviter.id, inviteeId: invitee.id, paymentRequestId: null, inviterAmount: 2000, inviteeAmount: 0 });
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ invited: 1, joined: 1, rewardedThisMonth: 1 });
    await ctx.close();
  });

  it('pays nothing more on the second export, on a retry of the same charge, or on a later payment', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await payBothSides(ctx);
    // A trial of one case for this invitee, so the second export is paid from the credit they just received.
    const { inviter, invitee } = await invitedPair(ctx, { trialLimitOverride: 1 });

    const caseRef = randomUUID();
    expect((await exportCase(ctx, invitee.token, caseRef)).status).toBe(200);
    // The same case and cycle again (a retry, or another device): a repeat, nothing is paid.
    const retry = await exportCase(ctx, invitee.token, caseRef);
    expect(await json(retry)).toMatchObject({ alreadyCharged: true });
    // A second case: the invitee pays it from the credit they just received. Still one reward.
    const second = await exportCase(ctx, invitee.token);
    expect(second.status).toBe(200);
    expect(await json(second)).toMatchObject({ source: 'wallet' });

    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(1);
    expect(await notesOf(ctx, invitee.id)).toHaveLength(1);
    expect(await notesOf(ctx, inviter.id)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(0); // 1000 reward - 1000 for the second case
    await expectBalancesMatchLedger(ctx, invitee.id);

    // A payment approved afterwards does not pay a reward either.
    const topup = await submitTopupRequest(ctx, invitee.token, 5000);
    expect((await approve(ctx, owner.token, topup.id)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    await ctx.close();
  });

  it('approving the invitee payment no longer pays the reward', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);

    const plan = await submitPlanRequest(ctx, invitee.token, 'monthly', 'monthly');
    expect((await approve(ctx, owner.token, plan.id)).status).toBe(200);
    const topup = await submitTopupRequest(ctx, invitee.token, 5000);
    expect((await approve(ctx, owner.token, topup.id)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(0);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(0);
    expect(await balanceOf(ctx, inviter.id)).toBe(0);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000);
    await ctx.close();
  });

  it('pays nothing when the charge has no allowance (402); the first charge that really happens pays', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await payBothSides(ctx);
    const { inviter, invitee } = await invitedPair(ctx);
    // The invitee's two trial cases were already used (charges recorded before, which pay no reward).
    for (let i = 0; i < 2; i++) {
      await ctx.db.insert(quotaLedger).values({ userId: invitee.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'trial', countedAt: new Date(ctx.now()) });
    }

    const refused = await exportCase(ctx, invitee.token);
    expect(refused.status).toBe(402);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(0);
    expect(await notesOf(ctx, inviter.id)).toHaveLength(0);

    // The invitee tops up the wallet and exports: now a charge is really written, and the reward goes with it.
    await ctx.db.insert(walletLedger).values({ userId: invitee.id, kind: 'topup', amount: 5000, createdAt: new Date(ctx.now()) });
    await ctx.db.update(users).set({ walletBalance: 5000 }).where(eq(users.id, invitee.id));
    expect((await exportCase(ctx, invitee.token)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000 - 1000 + 1000);
    await expectBalancesMatchLedger(ctx, invitee.id);
    await ctx.close();
  });

  it('pays nothing to a dentist nobody invited, or when the inviter was suspended in the meantime', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const plain = await makeUser(ctx, 'user');
    expect((await exportCase(ctx, plain.token)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await balanceOf(ctx, plain.id)).toBe(0);

    const { inviter, invitee } = await invitedPair(ctx);
    await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, inviter.id));
    expect((await exportCase(ctx, invitee.token)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await balanceOf(ctx, invitee.id)).toBe(0);
    await ctx.close();
  });

  it('two first exports of the same invitee at the same moment pay exactly once', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    await payBothSides(ctx);
    const inviter = await makeUser(ctx, 'user');
    const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id, trialLimitOverride: 3 });
    const results = await Promise.all([exportCase(ctx, invitee.token), exportCase(ctx, invitee.token), exportCase(ctx, invitee.token, randomUUID())]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(1);
    expect(await notesOf(ctx, invitee.id)).toHaveLength(1);
    expect(await notesOf(ctx, inviter.id)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(1000);
    await expectBalancesMatchLedger(ctx, invitee.id);
    await expectBalancesMatchLedger(ctx, inviter.id);
    await ctx.close();
  });

  it('when the owner has switched referrals off, nothing is paid', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);
    expect((await putEngagement(ctx, owner.token, { enabled: false })).status).toBe(200);
    expect((await exportCase(ctx, invitee.token)).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await balanceOf(ctx, inviter.id)).toBe(0);
    expect(await balanceOf(ctx, invitee.id)).toBe(0);
    expect(await notesOf(ctx, inviter.id)).toHaveLength(0);
    await ctx.close();
  });

  it('a credit size of 0 for the new dentist pays only the inviter, and 0 for the inviter pays only the new dentist', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    expect((await putEngagement(ctx, owner.token, { inviteeCredits: 0 })).status).toBe(200);
    const a = await invitedPair(ctx);
    expect((await exportCase(ctx, a.invitee.token)).status).toBe(200);
    expect(await balanceOf(ctx, a.inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, a.invitee.id)).toBe(0);
    expect(await notesOf(ctx, a.invitee.id)).toHaveLength(0);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);

    expect((await putEngagement(ctx, owner.token, { inviterCredits: 0, inviteeCredits: 1 })).status).toBe(200);
    const b = await invitedPair(ctx);
    expect((await exportCase(ctx, b.invitee.token)).status).toBe(200);
    expect(await balanceOf(ctx, b.inviter.id)).toBe(0);
    expect(await balanceOf(ctx, b.invitee.id)).toBe(1000);
    await ctx.close();
  });

  it('a settings save that lands between the read and the write aborts the whole batch (charge included); the retry pays with the new settings', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);
    const caseUuid = randomUUID();
    const eventId = randomUUID();
    const now = ctx.now();
    const settings = await getAppSettings(ctx.db);
    const ent = await getEntitlement(ctx.db, invitee.id, now, settings);
    const credits = await getCreditsSettings(ctx.db);
    const items = chargeCaseStmts(ctx.db, invitee.id, { caseUuid, eventId, cycle: 1, reason: 'first', at: now }, { ent, credits, now, requireAllowance: true });
    items.push(...(await referralRewardOnChargeStmts(ctx.db, invitee.id, eventId, now)));

    // The owner saves the invite settings now: the guards inside the prepared batch no longer match.
    expect((await putEngagement(ctx, owner.token, { inviterCredits: 5 })).status).toBe(200);
    expect(await runAtomic(ctx.db, items)).toBe(false);
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, invitee.id))).toHaveLength(0);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);

    // A normal export (which starts again by itself when a guard trips) charges once and pays with the NEW size.
    expect((await exportCase(ctx, invitee.token, caseUuid)).status).toBe(200);
    expect(await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, invitee.id))).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(5000);
    await ctx.close();
  });
});

describe('referral settings', () => {
  it('writes an audit row when the owner changes the referral settings and rejects out-of-range numbers', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    expect((await putEngagement(ctx, owner.token, { inviterCredits: 4 })).status).toBe(200);
    const audit = await ctx.db.select().from(adminAuditLog);
    expect(audit.some((r) => r.action.startsWith('settings') && JSON.stringify(r.after).includes('"inviterCredits":4'))).toBe(true);
    for (const bad of [{ inviterCredits: -1 }, { inviteeCredits: 101 }, { inviterCredits: 1.5 }, { monthlyCap: -1 }, { monthlyCap: 1001 }, { monthlyCap: 2.5 }, { trigger: 'when_i_say' as never }]) {
      expect((await putEngagement(ctx, owner.token, bad)).status).toBe(422);
    }
    const missing = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: { celebrations: true, levels: DEFAULT_ENGAGEMENT_SETTINGS.levels } });
    expect(missing.status).toBe(422);
    const config = await json(await ctx.app.request('/v1/app-config'));
    expect(config.engagement.referrals).toEqual({ enabled: true, inviterCredits: 4, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', shareCredits: 1 });
    // The cap is editable too: 0 = no limit.
    expect((await putEngagement(ctx, owner.token, { monthlyCap: 0 })).status).toBe(200);
    expect((await json(await ctx.app.request('/v1/app-config'))).engagement.referrals.monthlyCap).toBe(0);
    expect(config.engagement).toMatchObject({ checklist: true, monthlySummary: true });
    await ctx.close();
  });
});

describe('the monthly cap on rewarded invites', () => {
  async function inviteeOf(ctx: TestContext, inviterId: string) {
    return makeUser(ctx, 'user', { referredBy: inviterId });
  }

  it('with a cap of 1 the second invitee still gets theirs but the inviter gets nothing for that one; next month pays again', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx, 'user');
    await ensureReferralCode(ctx.db, inviter.id);
    expect((await putEngagement(ctx, owner.token, { monthlyCap: 1 })).status).toBe(200);

    const thisMonth = midMonth(ctx, 1);
    ctx.setNow(thisMonth);
    const one = await inviteeOf(ctx, inviter.id);
    const two = await inviteeOf(ctx, inviter.id);
    expect((await exportCase(ctx, one.token)).status).toBe(200);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect((await exportCase(ctx, two.token)).status).toBe(200);
    // The second invitee has their credit, the inviter has nothing more and gets no notice for it.
    expect(await balanceOf(ctx, two.id)).toBe(1000);
    expect(await rewardRows(ctx, two.id)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(1);
    expect(await notesOf(ctx, inviter.id)).toHaveLength(1);
    expect(await notesOf(ctx, two.id)).toHaveLength(1);
    const rows = await ctx.db.select().from(referralRewards).orderBy(referralRewards.createdAt);
    expect(rows.map((r) => [r.inviteeId, r.inviterAmount, r.inviteeAmount])).toEqual([
      [one.id, 2000, 1000],
      [two.id, 0, 1000],
    ]);
    // The card can say the cap is reached; the capped invite still counts as a colleague who exported.
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ monthlyCap: 1, rewardedThisMonth: 1, invited: 2, joined: 2 });
    await expectBalancesMatchLedger(ctx, inviter.id);

    // Next calendar month (UTC) the count starts from zero.
    ctx.setNow(thisMonth + 31 * DAY_MS);
    expect(ownerMonthStart(ctx.now())).toBeGreaterThan(ownerMonthStart(thisMonth));
    const three = await inviteeOf(ctx, inviter.id);
    expect((await exportCase(ctx, three.token)).status).toBe(200);
    expect(await balanceOf(ctx, inviter.id)).toBe(4000);
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ monthlyCap: 1, rewardedThisMonth: 1 });
    await ctx.close();
  });

  it('the cap counts only rewards of the current UTC month, and only those that paid the inviter', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx, 'user');
    expect((await putEngagement(ctx, owner.token, { monthlyCap: 2 })).status).toBe(200);
    ctx.setNow(midMonth(ctx, 1));
    // Last month the inviter earned two rewards (they do not count now); one capped row (amount 0) never counts.
    const lastMonth = new Date(ownerMonthStart(ctx.now()) - DAY_MS);
    for (let i = 0; i < 2; i++) {
      const old = await inviteeOf(ctx, inviter.id);
      await ctx.db.insert(referralRewards).values({ inviterId: inviter.id, inviteeId: old.id, inviterAmount: 2000, inviteeAmount: 1000, createdAt: lastMonth });
    }
    const capped = await inviteeOf(ctx, inviter.id);
    await ctx.db.insert(referralRewards).values({ inviterId: inviter.id, inviteeId: capped.id, inviterAmount: 0, inviteeAmount: 1000, createdAt: new Date(ctx.now()) });

    for (let i = 0; i < 3; i++) {
      const next = await inviteeOf(ctx, inviter.id);
      expect((await exportCase(ctx, next.token)).status).toBe(200);
    }
    // Two paid (cap 2), the third was held back.
    expect(await balanceOf(ctx, inviter.id)).toBe(4000);
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ monthlyCap: 2, rewardedThisMonth: 2 });
    await ctx.close();
  });

  it('a cap of 0 means no limit', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx, 'user');
    expect((await putEngagement(ctx, owner.token, { monthlyCap: 0 })).status).toBe(200);
    for (let i = 0; i < 4; i++) {
      const invitee = await inviteeOf(ctx, inviter.id);
      expect((await exportCase(ctx, invitee.token)).status).toBe(200);
    }
    expect(await balanceOf(ctx, inviter.id)).toBe(4 * 2000);
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ monthlyCap: 0, rewardedThisMonth: 4, joined: 4 });
    await expectBalancesMatchLedger(ctx, inviter.id);
    await ctx.close();
  });

  it('two invitees of the same inviter exporting at the same moment cannot both pass a cap of 1', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const inviter = await makeUser(ctx, 'user');
    expect((await putEngagement(ctx, owner.token, { monthlyCap: 1 })).status).toBe(200);
    const invitees = await Promise.all([1, 2, 3].map(() => inviteeOf(ctx, inviter.id)));
    const results = await Promise.all(invitees.map((i) => exportCase(ctx, i.token)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    const rows = await ctx.db.select().from(referralRewards);
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.inviterAmount > 0)).toHaveLength(1);
    for (const i of invitees) expect(await balanceOf(ctx, i.id)).toBe(1000);
    await ctx.close();
  });
});

describe('settings saved before the monthly cap existed', () => {
  it('still read (the cap becomes 10, the stored sizes are kept) and the card data carries them', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const old = { ...DEFAULT_ENGAGEMENT_SETTINGS, celebrations: false, referrals: { enabled: true, inviterCredits: 3, inviteeCredits: 4 } };
    await ctx.db.insert(appSettings).values({ key: 'engagement', value: old }).onConflictDoUpdate({ target: appSettings.key, set: { value: old } });

    expect(await json(await api(ctx, dentist.token, '/v1/referral'))).toMatchObject({ enabled: true, inviterCredits: 3, inviteeCredits: 4, monthlyCap: 10, rewardedThisMonth: 0 });
    const settings = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(settings.engagement).toMatchObject({ celebrations: false, referrals: { enabled: true, inviterCredits: 3, inviteeCredits: 4, monthlyCap: 10 } });
    await ctx.close();
  });
});

describe('the free trial', () => {
  it('is 2 cases for a new account; accounts with their own limit keep it', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const res = await register(ctx, registerBody(undefined, 7));
    expect(res.status).toBe(201);
    const licence = await verifyLicence((await json(res)).licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(licence.quota).toMatchObject({ trialLimit: 2, trialUsed: 0 });
    const keeper = await makeUser(ctx, 'user', { trialLimitOverride: 3 });
    expect((await licenceOf(ctx, keeper.token)).quota.trialLimit).toBe(3);
    await ctx.close();
  });


  it('lets a new account export 2 cases for free, then asks for credits', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const res = await register(ctx, registerBody(undefined, 8));
    expect(res.status).toBe(201);
    const token = (await json(res)).accessToken as string;
    for (let i = 0; i < 2; i++) {
      const ok = await exportCase(ctx, token);
      expect(ok.status).toBe(200);
      expect(await json(ok)).toMatchObject({ source: 'trial' });
    }
    expect((await exportCase(ctx, token)).status).toBe(402);
    await ctx.close();
  });
});

describe('owner console views', () => {
  it('user detail shows who invited whom, and the overview counts rewards this month; permissions are respected', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    const dentist = await makeUser(ctx, 'user');
    const { inviter, invitee } = await invitedPair(ctx);
    expect((await exportCase(ctx, invitee.token)).status).toBe(200);

    const inviteeDetail = await json(await api(ctx, owner.token, `/v1/admin/users/${invitee.id}`));
    expect(inviteeDetail.referral).toMatchObject({ invitedBy: { id: inviter.id }, invited: 0, joined: 0 });
    const inviterDetail = await json(await api(ctx, owner.token, `/v1/admin/users/${inviter.id}`));
    expect(inviterDetail.referral).toMatchObject({ invitedBy: null, invited: 1, joined: 1 });
    expect(inviterDetail.referral.code).toMatch(/^[A-Z0-9]{7}$/);

    const overview = await json(await api(ctx, owner.token, '/v1/admin/overview'));
    expect(overview.referrals).toEqual({ rewardedThisMonth: 1, signedUpThisMonth: 1 });

    // A dentist cannot see the console; a viewer cannot change settings.
    expect((await api(ctx, dentist.token, `/v1/admin/users/${inviter.id}`)).status).toBe(403);
    expect((await api(ctx, dentist.token, '/v1/admin/overview')).status).toBe(403);
    expect((await putEngagement(ctx, viewer.token, { enabled: false })).status).toBe(403);
    await ctx.close();
  });
});
