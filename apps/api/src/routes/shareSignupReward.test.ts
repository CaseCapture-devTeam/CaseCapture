import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, ledgerBalance, type ReferralTrigger } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, submitTopupRequest, type TestUser } from '../test/adminHelpers.js';
import { makeShare, newVisitor, postVisit } from '../test/shareVisitHelpers.js';
import { appSettings, notifications, referralRewards, users, walletLedger } from '../db/schema.js';
import { ensureReferralCode } from '../services/referrals.js';
import { getCreditsSettings } from '../services/consoleSettings.js';

/**
 * SHARE A CASE, PAID (owner 2026-11-28). A colleague who joins from a case a dentist shared, and confirms their e-mail, pays THAT dentist
 * `engagement.referrals.shareCredits` free cases at the invite trigger (default: the colleague's first export). Same monthly cap and the same
 * "stopped from inviting" switch as invites; one reward per new colleague (an invite code wins); only the sharer is paid; no name ever travels.
 */
let ctx: TestContext;
let owner: TestUser;
let price: number;
beforeEach(async () => {
  ctx = await createTestContext({ simpleCatalogue: true });
  owner = await makeUser(ctx, 'owner');
  price = (await getCreditsSettings(ctx.db)).pricePerCase;
});
afterEach(async () => {
  await ctx.close();
});

let n = 0;
const jsonHeaders = { 'Content-Type': 'application/json' };

async function setReferrals(patch: Record<string, unknown>) {
  const res = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, ...patch } } });
  expect(res.status).toBe(200);
}

/** A browser opens a case `sharer` shared, then signs up from it (optionally with an invite code too). */
async function joinFromShare(sharer: TestUser, extra: Record<string, unknown> = {}) {
  const shareId = await makeShare(ctx, sharer);
  const visitor = newVisitor();
  expect((await postVisit(ctx, shareId, { visitor })).status).toBe(200);
  n += 1;
  const email = `sharejoin${n}@example.com`;
  const res = await ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...jsonHeaders, 'cf-connecting-ip': `198.51.100.${(n % 200) + 1}` },
    body: JSON.stringify({ name: `Dr Private Person ${n}`, phone: `0102${String(3000000 + n)}`, email, password: 'goodpass1', visitor, shareFrom: shareId, src: 'share', ...extra }),
  });
  expect(res.status).toBe(201);
  const body = await json(res);
  const mail = ctx.mailer.lastTo(email)!;
  const token = new URL(mail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
  return { id: body.user.id as string, accessToken: body.accessToken as string, verifyToken: token, email };
}

const confirm = async (verifyToken: string) => expect((await ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ token: verifyToken }) })).status).toBe(200);
const exportCase = async (token: string) => expect((await api(ctx, token, '/v1/charges', { body: { caseRef: randomUUID(), cycle: 1, reason: 'first' } })).status).toBe(200);
const balanceOf = async (id: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, id)))[0]!.b;
const rewards = () => ctx.db.select().from(referralRewards);
const rewardNotices = async (id: string) => (await ctx.db.select().from(notifications).where(eq(notifications.userId, id))).filter((x) => x.type === 'referral_reward');
async function expectBalanceMatchesLedger(id: string) {
  expect(await balanceOf(id)).toBe(ledgerBalance(await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, id))));
}

describe('paid', () => {
  it('first export (the default trigger): the sharer gets 1 free case in the balance, a notice with numbers only, and the colleague gets nothing extra', async () => {
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    const colleagueBefore = await balanceOf(c.id);
    await confirm(c.verifyToken);
    expect(await balanceOf(sharer.id)).toBe(before); // confirmed but no export yet: nothing
    await exportCase(c.accessToken);

    expect(await balanceOf(sharer.id)).toBe(before + price);
    await expectBalanceMatchesLedger(sharer.id);
    const [row] = await rewards();
    expect(row).toMatchObject({ inviterId: sharer.id, inviteeId: c.id, inviterAmount: price, inviteeAmount: 0, inviterHold: null, source: 'share' });
    const ledger = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, sharer.id));
    expect(ledger.filter((l) => l.kind === 'bonus').map((l) => l.reason)).toEqual([`referral:sharer:${c.id}`]);
    const [notice] = await rewardNotices(sharer.id);
    expect(notice!.data).toEqual({ role: 'sharer', credits: 1, amount: price, trigger: 'first_export' });
    // never the colleague's identity, anywhere in what the sharer can read
    const all = JSON.stringify(await json(await api(ctx, sharer.token, '/v1/notifications'))) + JSON.stringify(await json(await api(ctx, sharer.token, '/v1/referral')));
    expect(all).not.toContain('Private Person');
    expect(all).not.toContain(c.email);
    expect(all).not.toContain(c.id);
    // the colleague: no gift from this, no notice
    expect(await rewardNotices(c.id)).toEqual([]);
    expect(await ctx.db.select().from(walletLedger).where(sql`${walletLedger.userId} = ${c.id} and ${walletLedger.reason} like 'referral:%'`)).toEqual([]);
    expect((await balanceOf(c.id)) <= colleagueBefore).toBe(true);
    // a second export pays nothing more
    await exportCase(c.accessToken);
    expect(await rewards()).toHaveLength(1);
    expect(await balanceOf(sharer.id)).toBe(before + price);
  });

  it('an export BEFORE the e-mail is confirmed pays nothing; the confirmation then pays (once)', async () => {
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await exportCase(c.accessToken);
    expect(await rewards()).toHaveLength(0);
    await confirm(c.verifyToken);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    expect(await rewards()).toHaveLength(1);
    await exportCase(c.accessToken);
    expect(await balanceOf(sharer.id)).toBe(before + price);
  });

  it('trigger "register": paid when the e-mail is confirmed, never before', async () => {
    await setReferrals({ trigger: 'register' satisfies ReferralTrigger });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    expect(await rewards()).toHaveLength(0);
    await confirm(c.verifyToken);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    expect((await rewardNotices(sharer.id))[0]!.data).toMatchObject({ role: 'sharer', trigger: 'register' });
  });

  it('trigger "first_payment": paid when the confirmed colleague first payment is approved', async () => {
    await setReferrals({ trigger: 'first_payment' satisfies ReferralTrigger });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await confirm(c.verifyToken);
    expect(await rewards()).toHaveLength(0);
    const reqId = (await submitTopupRequest(ctx, c.accessToken, 10_000)).id;
    expect((await api(ctx, owner.token, `/v1/admin/payment-requests/${reqId}/approve`, { method: 'POST' })).status).toBe(200);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    expect((await rewards())[0]).toMatchObject({ source: 'share', paymentRequestId: reqId });
  });

  it('an export before the e-mail is confirmed pays through the change-e-mail link, once', async () => {
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await exportCase(c.accessToken);
    expect(await rewards()).toHaveLength(0);

    const newEmail = `changed${n}@example.com`;
    expect((await api(ctx, c.accessToken, '/v1/me/email-change', { method: 'POST', body: { newEmail, password: 'goodpass1' } })).status).toBe(200);
    const changeToken = new URL(ctx.mailer.lastTo(newEmail)!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect((await ctx.app.request('/v1/auth/confirm-email', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ token: changeToken }) })).status).toBe(200);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    expect(await rewards()).toHaveLength(1);
    expect((await rewards())[0]).toMatchObject({ source: 'share', inviteeId: c.id });

    const again = `again${n}@example.com`;
    expect((await api(ctx, c.accessToken, '/v1/me/email-change', { method: 'POST', body: { newEmail: again, password: 'goodpass1' } })).status).toBe(200);
    const secondToken = new URL(ctx.mailer.lastTo(again)!.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect((await ctx.app.request('/v1/auth/confirm-email', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ token: secondToken }) })).status).toBe(200);
    expect(await rewards()).toHaveLength(1);
  });

  it('pays the amount the owner set (3 free cases)', async () => {
    await setReferrals({ shareCredits: 3 });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await confirm(c.verifyToken);
    await exportCase(c.accessToken);
    expect(await balanceOf(sharer.id)).toBe(before + 3 * price);
  });
});

describe('not paid', () => {
  it('capped: invites and shares share ONE monthly limit; over it the row records "cap" and nothing is paid', async () => {
    await setReferrals({ monthlyCap: 1 });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const first = await joinFromShare(sharer);
    await confirm(first.verifyToken);
    await exportCase(first.accessToken);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    const second = await joinFromShare(sharer);
    await confirm(second.verifyToken);
    await exportCase(second.accessToken);
    expect(await balanceOf(sharer.id)).toBe(before + price);
    const row = (await rewards()).find((r) => r.inviteeId === second.id);
    expect(row).toMatchObject({ inviterAmount: 0, inviterHold: 'cap', source: 'share' });
    expect(await rewardNotices(sharer.id)).toHaveLength(1);
    await expectBalanceMatchesLedger(sharer.id);
  });

  it('blocked: a sharer the owner stopped from inviting after the sign-up gets nothing (row says "blocked")', async () => {
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await ctx.db.update(users).set({ referralBlocked: true }).where(eq(users.id, sharer.id));
    await confirm(c.verifyToken);
    await exportCase(c.accessToken);
    expect(await balanceOf(sharer.id)).toBe(before);
    expect((await rewards())[0]).toMatchObject({ inviterAmount: 0, inviterHold: 'blocked' });
    expect(await rewardNotices(sharer.id)).toEqual([]);
  });

  it('duplicate: a colleague who also used an invite code pays the INVITER only, once; the sharer gets nothing', async () => {
    await setReferrals({ inviterCredits: 2 });
    const sharer = await makeUser(ctx);
    const inviter = await makeUser(ctx);
    const code = await ensureReferralCode(ctx.db, inviter.id);
    const sharerBefore = await balanceOf(sharer.id);
    const inviterBefore = await balanceOf(inviter.id);
    const c = await joinFromShare(sharer, { ref: code });
    expect((await ctx.db.select().from(users).where(eq(users.id, c.id)))[0]).toMatchObject({ referredBy: inviter.id, signupShareOwner: sharer.id });
    await confirm(c.verifyToken);
    await exportCase(c.accessToken);
    await exportCase(c.accessToken);
    const rows = await rewards();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ inviterId: inviter.id, source: 'invite' });
    expect(await balanceOf(inviter.id)).toBe(inviterBefore + 2 * price);
    expect(await balanceOf(sharer.id)).toBe(sharerBefore);
  });

  it('never twice: a repeat confirmation and later exports add nothing', async () => {
    await setReferrals({ trigger: 'register' });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await confirm(c.verifyToken);
    expect((await ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ token: c.verifyToken }) })).status).toBe(400);
    await exportCase(c.accessToken);
    expect(await rewards()).toHaveLength(1);
    expect(await balanceOf(sharer.id)).toBe(before + price);
  });

  it('an unconfirmed colleague never pays, whatever they export', async () => {
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const c = await joinFromShare(sharer);
    await exportCase(c.accessToken);
    await exportCase(c.accessToken);
    expect(await rewards()).toHaveLength(0);
    expect(await balanceOf(sharer.id)).toBe(before);
  });

  it('0 free cases turns it off; switching invites off stops it too', async () => {
    await setReferrals({ shareCredits: 0 });
    const sharer = await makeUser(ctx);
    const before = await balanceOf(sharer.id);
    const a = await joinFromShare(sharer);
    await confirm(a.verifyToken);
    await exportCase(a.accessToken);
    await setReferrals({ enabled: false });
    const b = await joinFromShare(sharer);
    await confirm(b.verifyToken);
    await exportCase(b.accessToken);
    expect(await rewards()).toHaveLength(0);
    expect(await balanceOf(sharer.id)).toBe(before);
  });

  it('a share reward is not counted as an invite on the invite card', async () => {
    const sharer = await makeUser(ctx);
    const c = await joinFromShare(sharer);
    await confirm(c.verifyToken);
    await exportCase(c.accessToken);
    expect(await json(await api(ctx, sharer.token, '/v1/referral'))).toMatchObject({ invited: 0, joined: 0, rewardedThisMonth: 1, shareCredits: 1 });
  });
});

describe('the console setting', () => {
  it('defaults to 1, also for settings stored before it existed, and is validated (0-100, whole)', async () => {
    const { shareCredits: _s, ...legacyReferrals } = DEFAULT_ENGAGEMENT_SETTINGS.referrals;
    await ctx.db.insert(appSettings).values({ key: 'engagement', value: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: legacyReferrals } }).onConflictDoUpdate({ target: appSettings.key, set: { value: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: legacyReferrals } } });
    const got = await json(await api(ctx, owner.token, '/v1/admin/settings'));
    expect(got.engagement.referrals.shareCredits).toBe(1);
    for (const bad of [-1, 101, 1.5, '1']) {
      const res = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...DEFAULT_ENGAGEMENT_SETTINGS.referrals, shareCredits: bad } } });
      expect(res.status).toBe(422);
    }
    await setReferrals({ shareCredits: 4 });
    expect((await json(await api(ctx, owner.token, '/v1/admin/settings'))).engagement.referrals.shareCredits).toBe(4);
  });

  it('a save from an older console tab (no shareCredits in the body) keeps the stored number: an owner 0 is never switched back on', async () => {
    await setReferrals({ shareCredits: 0 });
    const { shareCredits: _s, ...oldTabReferrals } = DEFAULT_ENGAGEMENT_SETTINGS.referrals;
    const res = await api(ctx, owner.token, '/v1/admin/settings/engagement', { method: 'PUT', body: { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals: { ...oldTabReferrals, monthlyCap: 5 } } });
    expect(res.status).toBe(200);
    const saved = (await json(await api(ctx, owner.token, '/v1/admin/settings'))).engagement.referrals;
    expect(saved).toMatchObject({ shareCredits: 0, monthlyCap: 5 });
  });
});
