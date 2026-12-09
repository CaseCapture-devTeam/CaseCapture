import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, ledgerBalance, type AdminReferralRow, type ReferralTrigger } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { BOTH_SIDES_PAID, api, json, makeUser, submitPlanRequest, submitTopupRequest } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, notifications, referralRewards, users, walletLedger } from '../db/schema.js';
import { runAtomic } from '../db/atomic.js';
import { DAY_MS, ownerMonthStart } from '../lib/billingMath.js';
import { ensureReferralCode, referralRewardOnRegisterStmts } from '../services/referrals.js';
import { createUser } from '../services/users.js';

/**
 * The owner chooses WHEN the invite reward is paid: on sign-up, on the first export or on the first approved payment. Only the
 * selected trigger pays, once per invitee ever. Prices in these tests: 10 EGP per case (1000 piasters), 2 credits for the inviter,
 * 1 for the new dentist (both set explicitly by the owner settings helper below; the shipped default pays the inviter only),
 * a cap of 10 rewarded invites a month.
 */

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const registerBody = (ref: string | undefined, n: number) => ({ name: `Dr Trigger ${n}`, phone: `0101234568${n}`, email: `trigger${n}@example.com`, password: 'goodpass1', ...(ref === undefined ? {} : { ref }) });
const register = (ctx: TestContext, body: unknown) =>
  ctx.app.request('/v1/auth/register', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify(body) });
const exportCase = (ctx: TestContext, token: string, caseRef: string = randomUUID()) => api(ctx, token, '/v1/charges', { body: { caseRef, cycle: 1, reason: 'first' } });

async function setReferrals(ctx: TestContext, token: string, patch: Record<string, unknown>) {
  const res = await api(ctx, token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...BOTH_SIDES_PAID, ...patch } } });
  expect(res.status).toBe(200);
}
const setTrigger = (ctx: TestContext, token: string, trigger: ReferralTrigger) => setReferrals(ctx, token, { trigger });

async function inviterWithCode(ctx: TestContext, overrides: Partial<typeof users.$inferInsert> = {}) {
  const inviter = await makeUser(ctx, 'user', overrides);
  const code = await ensureReferralCode(ctx.db, inviter.id);
  return { inviter, code };
}

async function balanceOf(ctx: TestContext, userId: string) {
  const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId));
  return row!.b;
}
async function expectBalanceMatchesLedger(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  expect(await balanceOf(ctx, userId)).toBe(ledgerBalance(rows));
}
const rewards = (ctx: TestContext) => ctx.db.select().from(referralRewards);
const noticesOf = async (ctx: TestContext, userId: string) => (await ctx.db.select().from(notifications).where(eq(notifications.userId, userId))).filter((n) => n.type === 'referral_reward');
async function userByEmail(ctx: TestContext, email: string) {
  const [row] = await ctx.db.select().from(users).where(eq(users.email, email));
  return row!;
}

describe('trigger: register (paid in the account-creation batch)', () => {
  it('pays both when the new dentist signs up with a valid code: ledger, balances, notices, row; nothing more on the first export', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setTrigger(ctx, owner.token, 'register');

    const res = await register(ctx, registerBody(code, 1));
    expect(res.status).toBe(201);
    const invitee = await userByEmail(ctx, 'trigger1@example.com');
    expect(invitee.referredBy).toBe(inviter.id);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(1000);
    await expectBalanceMatchesLedger(ctx, invitee.id);
    await expectBalanceMatchesLedger(ctx, inviter.id);
    const [row] = await rewards(ctx);
    expect(row).toMatchObject({ inviterId: inviter.id, inviteeId: invitee.id, paymentRequestId: null, inviterAmount: 2000, inviteeAmount: 1000, inviterHold: null });
    expect((await noticesOf(ctx, inviter.id))[0]!.data).toEqual({ role: 'inviter', credits: 2, amount: 2000, trigger: 'register' });
    expect((await noticesOf(ctx, invitee.id))[0]!.data).toEqual({ role: 'invitee', credits: 1, amount: 1000, trigger: 'register' });

    // The invitee's licence is in the sign-up answer and their first export pays nothing more.
    const token = (await json(res)).accessToken as string;
    expect((await exportCase(ctx, token)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ trigger: 'register', invited: 1, joined: 1 });
    await ctx.close();
  });

  it('pays nothing without a code, with an unusable code, or when another trigger is selected', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setTrigger(ctx, owner.token, 'register');
    expect((await register(ctx, registerBody(undefined, 1))).status).toBe(201);
    expect((await register(ctx, registerBody('QQQQQQ4', 2))).status).toBe(201);
    expect(await rewards(ctx)).toHaveLength(0);

    // With the default trigger (first export) a sign-up with the code is linked but pays nothing.
    await setTrigger(ctx, owner.token, 'first_export');
    expect((await register(ctx, registerBody(code, 3))).status).toBe(201);
    expect((await userByEmail(ctx, 'trigger3@example.com')).referredBy).toBe(inviter.id);
    expect(await rewards(ctx)).toHaveLength(0);
    expect(await balanceOf(ctx, inviter.id)).toBe(0);
    await ctx.close();
  });

  it('pays nothing when referrals are switched off, and an inviter suspended meanwhile gets nothing (the code is ignored)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setReferrals(ctx, owner.token, { trigger: 'register', enabled: false });
    expect((await register(ctx, registerBody(code, 1))).status).toBe(201);
    expect(await rewards(ctx)).toHaveLength(0);
    await setReferrals(ctx, owner.token, { trigger: 'register', enabled: true });
    await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, inviter.id));
    expect((await register(ctx, registerBody(code, 2))).status).toBe(201);
    expect((await userByEmail(ctx, 'trigger2@example.com')).referredBy).toBeNull();
    expect(await rewards(ctx)).toHaveLength(0);
    await ctx.close();
  });

  it('respects the monthly cap: with a cap of 1 the second sign-up still gets its credit, the inviter gets nothing for it', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setReferrals(ctx, owner.token, { trigger: 'register', monthlyCap: 1 });
    expect((await register(ctx, registerBody(code, 1))).status).toBe(201);
    expect((await register(ctx, registerBody(code, 2))).status).toBe(201);
    const second = await userByEmail(ctx, 'trigger2@example.com');
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, second.id)).toBe(1000);
    expect(await noticesOf(ctx, inviter.id)).toHaveLength(1);
    const rows = await rewards(ctx);
    expect(rows.map((r) => [r.inviterAmount, r.inviteeAmount, r.inviterHold])).toEqual(expect.arrayContaining([[2000, 1000, null], [0, 1000, 'cap']]));
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ monthlyCap: 1, rewardedThisMonth: 1, invited: 2, joined: 2 });
    await ctx.close();
  });

  it('three sign-ups at the same moment cannot pass a cap of 2, and every new dentist is rewarded once', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setReferrals(ctx, owner.token, { trigger: 'register', monthlyCap: 2 });
    const results = await Promise.all([1, 2, 3].map((n) => register(ctx, registerBody(code, n))));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    const rows = await rewards(ctx);
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.inviterAmount > 0)).toHaveLength(2);
    expect(await balanceOf(ctx, inviter.id)).toBe(4000);
    for (const n of [1, 2, 3]) {
      const u = await userByEmail(ctx, `trigger${n}@example.com`);
      expect(await balanceOf(ctx, u.id)).toBe(1000);
      await expectBalanceMatchesLedger(ctx, u.id);
    }
    await expectBalanceMatchesLedger(ctx, inviter.id);
    await ctx.close();
  });

  it('a settings save between the read and the write aborts the whole sign-up batch (the account too); creating the account again pays with the new settings', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter } = await inviterWithCode(ctx);
    await setTrigger(ctx, owner.token, 'register');
    const inviteeId = randomUUID();
    const stmts = await referralRewardOnRegisterStmts(ctx.db, inviteeId, inviter.id, ctx.now());
    expect(stmts.length).toBeGreaterThan(2);
    await setReferrals(ctx, owner.token, { trigger: 'register', inviterCredits: 5 });
    const insert = ctx.db.insert(users).values({ id: inviteeId, name: 'Late', email: 'late@example.com', phone: '+201000000001', passwordHash: 'x', referredBy: inviter.id });
    expect(await runAtomic(ctx.db, [insert, ...stmts])).toBe(false);
    expect(await ctx.db.select().from(users).where(eq(users.id, inviteeId))).toHaveLength(0);
    expect(await rewards(ctx)).toHaveLength(0);

    // createUser itself reads the new settings and pays at the new size.
    const created = await createUser(ctx.db, { name: 'Dr Late', email: 'late2@example.com', phone: '+201000000002', passwordHash: 'x', role: 'user', referredBy: inviter.id }, ctx.now());
    expect(created.referredBy).toBe(inviter.id);
    expect(await balanceOf(ctx, inviter.id)).toBe(5000);
    expect(await balanceOf(ctx, created.id)).toBe(1000);
    await ctx.close();
  });
});

describe('trigger: first_payment (paid in the approval batch)', () => {
  it('pays when the invitee FIRST payment is approved (a plan), stores the request id, and pays nothing on later payments or exports', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setTrigger(ctx, owner.token, 'first_payment');
    const reg = await register(ctx, registerBody(code, 1));
    const invitee = await userByEmail(ctx, 'trigger1@example.com');
    const token = (await json(reg)).accessToken as string;
    expect(await rewards(ctx)).toHaveLength(0); // signing up pays nothing now
    expect((await exportCase(ctx, token)).status).toBe(200); // neither does the first export
    expect(await rewards(ctx)).toHaveLength(0);

    const first = await submitPlanRequest(ctx, token, 'monthly', 'monthly');
    expect((await approve(ctx, owner.token, first.id)).status).toBe(200);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(1000);
    await expectBalanceMatchesLedger(ctx, invitee.id);
    const [row] = await rewards(ctx);
    expect(row).toMatchObject({ inviterId: inviter.id, inviteeId: invitee.id, paymentRequestId: first.id, inviterAmount: 2000, inviteeAmount: 1000 });
    expect((await noticesOf(ctx, inviter.id))[0]!.data).toEqual({ role: 'inviter', credits: 2, amount: 2000, trigger: 'first_payment' });

    const second = await submitTopupRequest(ctx, token, 5000);
    expect((await approve(ctx, owner.token, second.id)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(1000 + 5000);
    await ctx.close();
  });

  it('a first credit recharge pays too, a rejected request does not use the reward up, and a dentist nobody invited gets nothing', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    await setTrigger(ctx, owner.token, 'first_payment');
    const { inviter } = await inviterWithCode(ctx);
    const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id });
    const bad = await submitTopupRequest(ctx, invitee.token, 5000);
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${bad.id}/reject`, { body: { note: 'Unreadable' } })).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(0);
    const good = await submitTopupRequest(ctx, invitee.token, 10_000);
    expect((await approve(ctx, owner.token, good.id)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, invitee.id)).toBe(10_000 + 1000);

    const plain = await makeUser(ctx, 'user');
    const req = await submitTopupRequest(ctx, plain.token, 5000);
    await approve(ctx, owner.token, req.id);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, plain.id)).toBe(5000);
    await ctx.close();
  });

  it('two approvals of the invitee at the same moment pay once; approving the same request twice answers 409 for one', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    await setTrigger(ctx, owner.token, 'first_payment');
    const { inviter } = await inviterWithCode(ctx);
    const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id });
    const a = await submitTopupRequest(ctx, invitee.token, 5000);
    const b = await submitTopupRequest(ctx, invitee.token, 6000);
    const results = await Promise.all([approve(ctx, owner.token, a.id), approve(ctx, payments.token, b.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000 + 6000 + 1000);
    await expectBalanceMatchesLedger(ctx, invitee.id);
    expect(await noticesOf(ctx, inviter.id)).toHaveLength(1);

    const invitee2 = await makeUser(ctx, 'user', { referredBy: inviter.id });
    const c = await submitTopupRequest(ctx, invitee2.token, 5000);
    const same = await Promise.all([approve(ctx, owner.token, c.id), approve(ctx, payments.token, c.id)]);
    expect(same.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await rewards(ctx)).toHaveLength(2);
    await ctx.close();
  });

  it('respects the monthly cap', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    await setReferrals(ctx, owner.token, { trigger: 'first_payment', monthlyCap: 1 });
    const { inviter } = await inviterWithCode(ctx);
    const one = await makeUser(ctx, 'user', { referredBy: inviter.id });
    const two = await makeUser(ctx, 'user', { referredBy: inviter.id });
    for (const who of [one, two]) {
      const req = await submitTopupRequest(ctx, who.token, 5000);
      expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
    }
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    expect(await balanceOf(ctx, two.id)).toBe(5000 + 1000);
    expect((await rewards(ctx)).map((r) => r.inviterHold).sort()).toEqual(['cap', null]);
    await ctx.close();
  });
});

describe('the selected trigger at that moment decides, and a dentist is rewarded once ever', () => {
  it('paid on sign-up, then switching to first export: the first export pays nothing more', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setTrigger(ctx, owner.token, 'register');
    const token = (await json(await register(ctx, registerBody(code, 1)))).accessToken as string;
    expect(await rewards(ctx)).toHaveLength(1);
    await setTrigger(ctx, owner.token, 'first_export');
    expect((await exportCase(ctx, token)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    await setTrigger(ctx, owner.token, 'first_payment');
    const req = await submitTopupRequest(ctx, token, 5000);
    expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    await ctx.close();
  });

  it('signed up while first export was selected, then switching to sign-up: the export pays nothing under the new trigger, and nothing happens twice', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, code } = await inviterWithCode(ctx);
    await setReferrals(ctx, owner.token, {});
    const token = (await json(await register(ctx, registerBody(code, 1)))).accessToken as string;
    // A trial of one case for this dentist, so the second export has no allowance.
    await ctx.db.update(users).set({ trialLimitOverride: 1 }).where(eq(users.email, 'trigger1@example.com'));
    expect(await rewards(ctx)).toHaveLength(0);
    await setTrigger(ctx, owner.token, 'register');
    expect((await exportCase(ctx, token)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(0); // register is selected: an export pays nothing
    await setTrigger(ctx, owner.token, 'first_export');
    expect((await exportCase(ctx, token)).status).toBe(402); // the one trial case of this dentist is used (no allowance): still nothing
    expect(await rewards(ctx)).toHaveLength(0);
    await ctx.db.insert(walletLedger).values({ userId: (await userByEmail(ctx, 'trigger1@example.com')).id, kind: 'topup', amount: 5000, createdAt: new Date(ctx.now()) });
    await ctx.db.update(users).set({ walletBalance: 5000 }).where(eq(users.email, 'trigger1@example.com'));
    expect((await exportCase(ctx, token)).status).toBe(200); // first export is selected again: this charge pays, once
    expect(await rewards(ctx)).toHaveLength(1);
    expect((await exportCase(ctx, token)).status).toBe(200);
    expect(await rewards(ctx)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    await ctx.close();
  });

  it('stored settings without a trigger read as first export; the public config and the card carry the trigger', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const dentist = await makeUser(ctx, 'user');
    const old = { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { enabled: true, inviterCredits: 3, inviteeCredits: 3, monthlyCap: 5 } };
    await ctx.db.insert(appSettings).values({ key: 'engagement', value: old }).onConflictDoUpdate({ target: appSettings.key, set: { value: old } });
    expect(await json(await api(ctx, dentist.token, '/v1/referral'))).toMatchObject({ trigger: 'first_export', inviterCredits: 3, monthlyCap: 5 });
    expect((await json(await ctx.app.request('/v1/app-config'))).engagement.referrals).toEqual({ enabled: true, inviterCredits: 3, inviteeCredits: 3, monthlyCap: 5, trigger: 'first_export', shareCredits: 1 });
    await ctx.close();
  });
});

describe('a dentist stopped from inviting', () => {
  it('shows enabled:false on the card endpoint, links no new sign-ups, and gets no reward for invitees already waiting (the invitee still does)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    await setReferrals(ctx, owner.token, {});
    const { inviter, code } = await inviterWithCode(ctx);
    const waiting = await makeUser(ctx, 'user', { referredBy: inviter.id });
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ enabled: true, code });

    const res = await api(ctx, owner.token, `/v1/admin/users/${inviter.id}/referral-block`, { body: { blocked: true } });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ blocked: true });
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ enabled: false, code: null, link: null });

    // A sign-up with the stopped dentist's code is created, but not linked.
    expect((await register(ctx, registerBody(code, 1))).status).toBe(201);
    expect((await userByEmail(ctx, 'trigger1@example.com')).referredBy).toBeNull();

    // The invitee who was already waiting exports: they get their credit, the inviter nothing, and no inviter notice.
    expect((await exportCase(ctx, waiting.token)).status).toBe(200);
    expect(await balanceOf(ctx, waiting.id)).toBe(1000);
    expect(await balanceOf(ctx, inviter.id)).toBe(0);
    expect(await noticesOf(ctx, inviter.id)).toHaveLength(0);
    expect(await noticesOf(ctx, waiting.id)).toHaveLength(1);
    const [row] = await rewards(ctx);
    expect(row).toMatchObject({ inviterAmount: 0, inviteeAmount: 1000, inviterHold: 'blocked' });

    // Allowed again: the code links sign-ups again and rewards flow.
    expect((await api(ctx, owner.token, `/v1/admin/users/${inviter.id}/referral-block`, { body: { blocked: false } })).status).toBe(200);
    expect(await json(await api(ctx, inviter.token, '/v1/referral'))).toMatchObject({ enabled: true, code });
    expect((await register(ctx, registerBody(code, 2))).status).toBe(201);
    expect((await userByEmail(ctx, 'trigger2@example.com')).referredBy).toBe(inviter.id);
    await ctx.close();
  });

  it('with the sign-up trigger a stopped dentist is never linked, so nobody is rewarded for their code', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { code } = await inviterWithCode(ctx, { referralBlocked: true });
    await setTrigger(ctx, owner.token, 'register');
    expect((await register(ctx, registerBody(code, 1))).status).toBe(201);
    expect(await rewards(ctx)).toHaveLength(0);
    await ctx.close();
  });

  it('stopping a dentist after a sign-up with the sign-up trigger is irrelevant (already paid), and the switch is audited with before and after', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter } = await inviterWithCode(ctx);
    expect((await api(ctx, owner.token, `/v1/admin/users/${inviter.id}/referral-block`, { body: { blocked: true } })).status).toBe(200);
    expect((await api(ctx, owner.token, `/v1/admin/users/${inviter.id}/referral-block`, { body: { blocked: false } })).status).toBe(200);
    const rows = (await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.referral_block'))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actorId: owner.id, targetId: inviter.id, before: { blocked: false }, after: { blocked: true } });
    expect(rows[1]).toMatchObject({ before: { blocked: true }, after: { blocked: false } });
    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${inviter.id}`));
    expect(detail.referral).toMatchObject({ blocked: false });
    await ctx.close();
  });

  it('needs users.edit (support has it, a viewer and a dentist do not), validates the body and the id', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const support = await makeUser(ctx, 'support');
    const viewer = await makeUser(ctx, 'viewer');
    const dentist = await makeUser(ctx, 'user');
    const target = await makeUser(ctx, 'user');
    const post = (token: string | null, id: string, body: unknown) => api(ctx, token, `/v1/admin/users/${id}/referral-block`, { body });
    expect((await post(null, target.id, { blocked: true })).status).toBe(401);
    expect((await post(dentist.token, target.id, { blocked: true })).status).toBe(403);
    expect((await post(viewer.token, target.id, { blocked: true })).status).toBe(403);
    expect((await post(support.token, target.id, { blocked: true })).status).toBe(200);
    expect((await post(support.token, target.id, { blocked: 'yes' })).status).toBe(422);
    expect((await post(support.token, target.id, {})).status).toBe(422);
    expect((await post(support.token, target.id, { blocked: true, extra: 1 })).status).toBe(422);
    expect((await post(support.token, randomUUID(), { blocked: true })).status).toBe(404);
    expect((await post(support.token, 'nope', { blocked: true })).status).toBe(404);
    const [row] = await ctx.db.select({ b: users.referralBlocked }).from(users).where(eq(users.id, target.id));
    expect(row!.b).toBe(true);
    await ctx.close();
  });
});

describe('GET /v1/admin/referrals (the invites log)', () => {
  async function scenario() {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter: a } = await inviterWithCode(ctx);
    const { inviter: b } = await inviterWithCode(ctx);
    await setReferrals(ctx, owner.token, { monthlyCap: 1 });
    // a: first invitee rewarded, second capped, third still waiting. b: stopped, one waiting invitee and one rewarded-but-held.
    const a1 = await makeUser(ctx, 'user', { referredBy: a.id });
    const a2 = await makeUser(ctx, 'user', { referredBy: a.id });
    const a3 = await makeUser(ctx, 'user', { referredBy: a.id });
    await exportCase(ctx, a1.token);
    await exportCase(ctx, a2.token);
    const b1 = await makeUser(ctx, 'user', { referredBy: b.id });
    const b2 = await makeUser(ctx, 'user', { referredBy: b.id });
    await api(ctx, owner.token, `/v1/admin/users/${b.id}/referral-block`, { body: { blocked: true } });
    await exportCase(ctx, b1.token);
    return { ctx, owner, a, b, a1, a2, a3, b1, b2 };
  }

  it('lists every invited dentist with names, dates, amounts and the status, newest first', async () => {
    const { ctx, owner, a, b, a1, a2, a3, b1, b2 } = await scenario();
    const res = await api(ctx, owner.token, '/v1/admin/referrals');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.total).toBe(5);
    expect(body.nextCursor).toBeNull();
    expect(body.pricePerCase).toBe(1000);
    const byInvitee = new Map<string, AdminReferralRow>(body.items.map((r: AdminReferralRow) => [r.inviteeId, r]));
    expect(byInvitee.get(a1.id)).toMatchObject({ inviterId: a.id, status: 'rewarded', inviterAmount: 2000, inviteeAmount: 1000 });
    expect(byInvitee.get(a2.id)).toMatchObject({ status: 'capped', inviterAmount: 0, inviteeAmount: 1000 });
    expect(byInvitee.get(a3.id)).toMatchObject({ status: 'waiting', inviterAmount: 0, inviteeAmount: 0, rewardedAt: null });
    expect(byInvitee.get(b1.id)).toMatchObject({ inviterId: b.id, status: 'stopped', inviterAmount: 0, inviteeAmount: 1000 });
    expect(byInvitee.get(b2.id)).toMatchObject({ status: 'stopped', rewardedAt: null });
    expect(typeof byInvitee.get(a1.id)!.rewardedAt).toBe('string');
    expect(byInvitee.get(a1.id)).toMatchObject({ inviterName: expect.stringMatching(/^user \d+$/), inviteeName: expect.stringMatching(/^user \d+$/) });
    expect(new Date(byInvitee.get(a1.id)!.registeredAt).getTime()).toBeGreaterThan(0);
    // Newest registration first.
    const times = body.items.map((r: AdminReferralRow) => new Date(r.registeredAt).getTime());
    expect([...times].sort((x: number, y: number) => y - x)).toEqual(times);
    await ctx.close();
  });

  it('filters by status and by inviter, and rejects bad filters', async () => {
    const { ctx, owner, a, b, a1, a2, a3 } = await scenario();
    const list = async (query: string) => (await json(await api(ctx, owner.token, `/v1/admin/referrals${query}`))) as { items: AdminReferralRow[]; total: number };
    expect((await list('?status=waiting')).items.map((r) => r.inviteeId).sort()).toEqual([a3.id].sort());
    expect((await list('?status=rewarded')).items.map((r) => r.inviteeId)).toEqual([a1.id]);
    expect((await list('?status=capped')).items.map((r) => r.inviteeId)).toEqual([a2.id]);
    expect((await list('?status=stopped')).total).toBe(2);
    const byA = await list(`?inviterId=${a.id}`);
    expect(byA.total).toBe(3);
    expect(byA.items.every((r) => r.inviterId === a.id)).toBe(true);
    expect((await list(`?inviterId=${b.id}&status=stopped`)).total).toBe(2);
    expect((await list(`?inviterId=${a.id}&status=stopped`)).total).toBe(0);
    for (const bad of ['?status=nope', '?inviterId=abc', '?limit=0', '?limit=101', '?cursor=%%%']) {
      expect((await api(ctx, owner.token, `/v1/admin/referrals${bad}`)).status, bad).toBe(422);
    }
    await ctx.close();
  });

  it('pages with a cursor and a limit without repeating or skipping rows', async () => {
    const { ctx, owner } = await scenario();
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: Response = await api(ctx, owner.token, `/v1/admin/referrals?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      const body = await json(res);
      expect(body.items.length).toBeLessThanOrEqual(2);
      expect(body.total).toBe(5);
      seen.push(...body.items.map((r: AdminReferralRow) => r.inviteeId));
      cursor = body.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(5);
    await ctx.close();
  });

  it('is empty when nobody was invited, and follows the permissions of the dentists list (users.view)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const viewer = await makeUser(ctx, 'viewer');
    const marketing = await makeUser(ctx, 'marketing');
    const content = await makeUser(ctx, 'content');
    const dentist = await makeUser(ctx, 'user');
    expect(await json(await api(ctx, viewer.token, '/v1/admin/referrals'))).toMatchObject({ items: [], total: 0, nextCursor: null });
    expect((await api(ctx, marketing.token, '/v1/admin/referrals')).status).toBe(200);
    expect((await api(ctx, content.token, '/v1/admin/referrals')).status).toBe(403);
    expect((await api(ctx, dentist.token, '/v1/admin/referrals')).status).toBe(403);
    expect((await api(ctx, null, '/v1/admin/referrals')).status).toBe(401);
    // Read-only: no write verbs exist on this path.
    expect((await api(ctx, viewer.token, '/v1/admin/referrals', { method: 'POST', body: {} })).status).toBe(404);
    await ctx.close();
  });

  it('keeps the statuses when the month changes (a capped invite stays capped)', async () => {
    const { ctx, owner, a1 } = await scenario();
    ctx.setNow(ownerMonthStart(ctx.now(), 2) + DAY_MS);
    const body = await json(await api(ctx, owner.token, '/v1/admin/referrals?status=rewarded'));
    expect(body.items.map((r: AdminReferralRow) => r.inviteeId)).toEqual([a1.id]);
    await ctx.close();
  });
});
