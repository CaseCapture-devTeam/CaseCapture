import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, REFERRAL_CODE_ALPHABET, ledgerBalance, makeReferralCode, normalizeReferralCode } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, submitPlanRequest, submitTopupRequest } from '../test/adminHelpers.js';
import { adminAuditLog, notifications, referralRewards, users, walletLedger } from '../db/schema.js';
import { ensureReferralCode } from '../services/referrals.js';

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
const registerBody = (ref?: string, n = 1) => ({ name: `Dr Test ${n}`, phone: `0101234567${n}`, email: `ref${n}@example.com`, password: 'goodpass1', ...(ref === undefined ? {} : { ref }) });
const register = (ctx: TestContext, body: unknown) =>
  ctx.app.request('/v1/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function invitedPair(ctx: TestContext) {
  const inviter = await makeUser(ctx, 'user');
  const code = await ensureReferralCode(ctx.db, inviter.id);
  const invitee = await makeUser(ctx, 'user', { referredBy: inviter.id });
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
  return api(ctx, token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...patch } } });
}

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
    expect(first).toMatchObject({ enabled: true, inviterCredits: 3, inviteeCredits: 3, invited: 0, joined: 0 });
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

describe('the reward', () => {
  it('pays both once when the invitee FIRST payment (a plan) is approved: ledger, balances, row, notices and no second reward', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);

    const first = await submitPlanRequest(ctx, invitee.token, 'monthly', 'monthly');
    const res = await approve(ctx, owner.token, first.id);
    expect(res.status).toBe(200);

    for (const [who, side] of [[invitee, 'invitee'], [inviter, 'inviter']] as const) {
      const rows = await rewardRows(ctx, who.id);
      expect(rows.map((r) => [r.kind, r.amount, r.reason])).toEqual([['bonus', 3000, `referral:${side}:${invitee.id}`]]);
      expect(await balanceOf(ctx, who.id)).toBe(3000);
      await expectBalancesMatchLedger(ctx, who.id);
      const notes = (await ctx.db.select().from(notifications).where(eq(notifications.userId, who.id))).filter((n) => n.type === 'referral_reward');
      expect(notes).toHaveLength(1);
      expect(notes[0]!.data).toEqual({ role: side, credits: 3, amount: 3000 });
    }
    const rewards = await ctx.db.select().from(referralRewards);
    expect(rewards).toHaveLength(1);
    expect(rewards[0]).toMatchObject({ inviterId: inviter.id, inviteeId: invitee.id, paymentRequestId: first.id, inviterAmount: 3000, inviteeAmount: 3000 });

    // The invitee's SECOND payment pays nothing more.
    const second = await submitTopupRequest(ctx, invitee.token, 5000);
    expect((await approve(ctx, owner.token, second.id)).status).toBe(200);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(1);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000 + 3000);

    const stats = await json(await api(ctx, inviter.token, '/v1/referral'));
    expect(stats).toMatchObject({ invited: 1, joined: 1 });
    await ctx.close();
  });

  it('also pays on a first credit recharge, using the price per case at that moment', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);
    expect((await putEngagement(ctx, owner.token, { inviterCredits: 2, inviteeCredits: 5 })).status).toBe(200);

    const req = await submitTopupRequest(ctx, invitee.token, 10_000);
    expect((await approve(ctx, owner.token, req.id)).status).toBe(200);
    expect(await balanceOf(ctx, invitee.id)).toBe(10_000 + 5000);
    expect(await balanceOf(ctx, inviter.id)).toBe(2000);
    await expectBalancesMatchLedger(ctx, invitee.id);
    const [reward] = await ctx.db.select().from(referralRewards);
    expect(reward).toMatchObject({ inviterAmount: 2000, inviteeAmount: 5000 });
    await ctx.close();
  });

  it('pays nothing to a dentist nobody invited, or when the inviter was suspended in the meantime', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const plain = await makeUser(ctx, 'user');
    const r1 = await submitTopupRequest(ctx, plain.token, 5000);
    await approve(ctx, owner.token, r1.id);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);

    const { inviter, invitee } = await invitedPair(ctx);
    await ctx.db.update(users).set({ status: 'suspended' }).where(eq(users.id, inviter.id));
    const r2 = await submitTopupRequest(ctx, invitee.token, 5000);
    await approve(ctx, owner.token, r2.id);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000);
    await ctx.close();
  });

  it('a rejected first request does not use up the reward; the next approved one pays', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);
    const bad = await submitTopupRequest(ctx, invitee.token, 5000);
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${bad.id}/reject`, { body: { note: 'Receipt unreadable' } })).status).toBe(200);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    const good = await submitTopupRequest(ctx, invitee.token, 5000);
    await approve(ctx, owner.token, good.id);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(3000);
    await ctx.close();
  });

  it('two approvals at the same moment (two requests of the invitee) pay exactly once', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    const { inviter, invitee } = await invitedPair(ctx);
    const a = await submitTopupRequest(ctx, invitee.token, 5000);
    const b = await submitTopupRequest(ctx, invitee.token, 6000);
    const results = await Promise.all([approve(ctx, owner.token, a.id), approve(ctx, payments.token, b.id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    expect(await rewardRows(ctx, inviter.id)).toHaveLength(1);
    expect(await balanceOf(ctx, inviter.id)).toBe(3000);
    expect(await balanceOf(ctx, invitee.id)).toBe(5000 + 6000 + 3000);
    await expectBalancesMatchLedger(ctx, invitee.id);
    const notes = (await ctx.db.select().from(notifications)).filter((n) => n.type === 'referral_reward');
    expect(notes).toHaveLength(2);
    await ctx.close();
  });

  it('approving the very same request twice at once pays once (one approval wins, the other answers 409)', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    const { invitee } = await invitedPair(ctx);
    const a = await submitTopupRequest(ctx, invitee.token, 5000);
    const results = await Promise.all([approve(ctx, owner.token, a.id), approve(ctx, payments.token, a.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(1);
    expect(await rewardRows(ctx, invitee.id)).toHaveLength(1);
    await ctx.close();
  });

  it('when the owner has switched referrals off, nothing is paid then or later', async () => {
    const ctx = await createTestContext({ simpleCatalogue: true });
    const owner = await makeUser(ctx, 'owner');
    const { inviter, invitee } = await invitedPair(ctx);
    expect((await putEngagement(ctx, owner.token, { enabled: false })).status).toBe(200);
    const first = await submitTopupRequest(ctx, invitee.token, 5000);
    await approve(ctx, owner.token, first.id);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);

    expect((await putEngagement(ctx, owner.token, { enabled: true })).status).toBe(200);
    const second = await submitTopupRequest(ctx, invitee.token, 5000);
    await approve(ctx, owner.token, second.id);
    expect(await ctx.db.select().from(referralRewards)).toHaveLength(0);
    expect(await balanceOf(ctx, inviter.id)).toBe(0);
    await ctx.close();
  });

  it('writes an audit row when the owner changes the referral settings and rejects out-of-range numbers', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    expect((await putEngagement(ctx, owner.token, { inviterCredits: 4 })).status).toBe(200);
    const audit = await ctx.db.select().from(adminAuditLog);
    expect(audit.some((r) => r.action.startsWith('settings') && JSON.stringify(r.after).includes('"inviterCredits":4'))).toBe(true);
    for (const bad of [{ inviterCredits: -1 }, { inviteeCredits: 101 }, { inviterCredits: 1.5 }]) {
      expect((await putEngagement(ctx, owner.token, bad)).status).toBe(422);
    }
    const missing = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: { celebrations: true, levels: DEFAULT_ENGAGEMENT_SETTINGS.levels } });
    expect(missing.status).toBe(422);
    const config = await json(await ctx.app.request('/v1/app-config'));
    expect(config.engagement.referrals).toEqual({ enabled: true, inviterCredits: 4, inviteeCredits: 3 });
    expect(config.engagement).toMatchObject({ checklist: true, monthlySummary: true });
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
    const req = await submitTopupRequest(ctx, invitee.token, 5000);
    await approve(ctx, owner.token, req.id);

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
