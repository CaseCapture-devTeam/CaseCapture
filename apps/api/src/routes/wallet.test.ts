import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ledgerBalance } from '@casecapture/shared';
import { LEGACY_CREDITS } from '../test/legacyCatalog.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, licenceOf, makeUser, submitTopupRequest, syncEvents } from '../test/adminHelpers.js';
import { adminAuditLog, appSettings, notifications, paymentRequests, plans, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { syncBalanceStmt } from '../services/quota.js';

const MIN = 60 * 1000;

const counted = (caseId: string, extra: Record<string, unknown> = {}) => ({ type: 'case_counted', data: { caseId, specialty: 'ortho', ...extra } });
const exported = (caseId: string, extra: Record<string, unknown> = {}) => ({
  type: 'case_exported',
  data: { caseId, specialty: 'ortho', caseTypeIndex: 1, formats: ['pptx'], slideCount: 5, photoCount: 10, ...extra },
});

/** Put credit in a dentist's wallet directly (as an approved top-up would) and refresh the cached balance. */
async function credit(ctx: TestContext, userId: string, amount: number, kind: 'topup' | 'bonus' = 'topup') {
  await ctx.db.insert(walletLedger).values({ userId, kind, amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

async function balanceOf(ctx: TestContext, userId: string) {
  const [row] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId));
  return row!.b;
}

/** The cached balance must always equal the sum of the ledger. */
async function expectBalanceMatchesLedger(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  expect(await balanceOf(ctx, userId)).toBe(ledgerBalance(rows));
}

async function charges(ctx: TestContext, userId: string) {
  return ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId)).orderBy(sql`rowid`);
}

async function setCredits(ctx: TestContext, patch: Record<string, unknown>) {
  await ctx.db
    .insert(appSettings)
    .values({ key: 'credits', value: { ...LEGACY_CREDITS, ...patch } })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: { ...LEGACY_CREDITS, ...patch } } });
}

async function approve(ctx: TestContext, token: string, id: string) {
  return api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
}

describe('GET /v1/wallet', () => {
  it('requires a login and shows an empty wallet with the price, tiers and minimum', async () => {
    const ctx = await createTestContext();
    expect((await api(ctx, null, '/v1/wallet')).status).toBe(401);
    const dentist = await makeUser(ctx, 'user');
    const res = await api(ctx, dentist.token, '/v1/wallet');
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      balance: 0,
      negative: false,
      pricePerCase: 500,
      casesLeft: 0,
      giftsEarned: 0,
      enabled: true,
      minTopup: 5000,
      topupAmounts: [5000, 10_000, 25_000, 50_000],
      tiers: [
        { pay: 10_000, bonus: 1_000 },
        { pay: 25_000, bonus: 4_000 },
        { pay: 50_000, bonus: 10_000 },
      ],
      level: { id: 'bronze', name: { en: 'Bronze', ar: 'برونزي' }, cases: 0, next: { id: 'silver', name: { en: 'Silver', ar: 'فضي' }, minCases: 25, giftCredits: 2 } },
      currency: 'EGP',
      ledger: [],
      pages: [],
    });
    await ctx.close();
  });

  it('shows the balance, cases left and the last 50 rows newest first, without admin ids or reasons', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    await credit(ctx, dentist.id, 2600);
    ctx.advance(1000);
    expect((await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: 400, reason: 'goodwill secret note' } })).status).toBe(201);
    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet).toMatchObject({ balance: 3000, casesLeft: 6, negative: false });
    expect(wallet.ledger.map((r: any) => [r.kind, r.amount])).toEqual([
      ['adjustment', 400],
      ['topup', 2600],
    ]);
    expect(JSON.stringify(wallet.ledger)).not.toContain('goodwill');
    expect(wallet.ledger[0]).not.toHaveProperty('actor');
    expect(wallet.ledger[0]).not.toHaveProperty('actorId');
    await ctx.close();
  });

  it('caps the history at 50 rows', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    for (let i = 0; i < 55; i++) await ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'topup', amount: 100, createdAt: new Date(ctx.now() + i) });
    await syncBalanceStmt(ctx.db, dentist.id);
    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet.ledger).toHaveLength(50);
    expect(wallet.balance).toBe(5500);
    await ctx.close();
  });
});

describe('giftsEarned', () => {
  it('counts level, invite and campaign gifts as cases, and ignores top-ups, recharge bonuses and adjustments', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');
    // A recharge of 250 EGP earns a 40 EGP bonus: that is part of the payment, not a gift.
    const request = await submitTopupRequest(ctx, dentist.token, 25_000);
    expect((await approve(ctx, payments.token, request.id)).status).toBe(200);
    expect((await json(await api(ctx, dentist.token, '/v1/wallet'))).giftsEarned).toBe(0);

    const gift = (amount: number, reason: string) => ctx.db.insert(walletLedger).values({ userId: dentist.id, kind: 'bonus', amount, reason, createdAt: new Date(ctx.now()) });
    await gift(1000, 'level:silver'); // 2 cases at 500
    await gift(1000, 'referral:inviter:someone'); // 2 cases
    await gift(500, 'campaign:eid'); // 1 case
    expect((await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: 700, reason: 'goodwill' } })).status).toBe(201);
    await syncBalanceStmt(ctx.db, dentist.id);
    expect((await json(await api(ctx, dentist.token, '/v1/wallet'))).giftsEarned).toBe(5);
    await ctx.close();
  });

  it("rounds down against today's price and never counts another dentist's gifts", async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const other = await makeUser(ctx, 'user');
    await ctx.db.insert(walletLedger).values([
      { userId: dentist.id, kind: 'bonus', amount: 1250, reason: 'level:gold', createdAt: new Date(ctx.now()) },
      { userId: other.id, kind: 'bonus', amount: 5000, reason: 'level:gold', createdAt: new Date(ctx.now()) },
    ]);
    await syncBalanceStmt(ctx.db, dentist.id);
    expect((await json(await api(ctx, dentist.token, '/v1/wallet'))).giftsEarned).toBe(2);
    // The owner doubles the price: the same gifts now count as fewer cases.
    await setCredits(ctx, { pricePerCase: 1000 });
    expect((await json(await api(ctx, dentist.token, '/v1/wallet'))).giftsEarned).toBe(1);
    await ctx.close();
  });
});

describe('top-up requests', () => {
  it('previews the bonus of the highest tier reached, refuses amounts under the minimum and bad values', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const preview = async (topupAmount: unknown) => api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'topup', topupAmount } });

    for (const [pay, bonus] of [
      [5000, 0],
      [9999, 0],
      [10_000, 1000],
      [24_999, 1000],
      [25_000, 4000],
      [50_000, 10_000],
      [90_000, 10_000],
    ] as const) {
      const body = await json(await preview(pay));
      expect(body.preview).toMatchObject({ kind: 'topup', amount: pay, startsAt: null, endsAt: null, topup: { amount: pay, bonus, total: pay + bonus } });
    }
    const low = await preview(4999);
    expect(low.status).toBe(422);
    expect((await json(low)).error.fields).toEqual([{ path: 'topupAmount', code: 'topup_below_minimum' }]);
    for (const bad of [0, -5, 12.5, 'abc', 100_000_001, null]) expect((await preview(bad)).status, String(bad)).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'topup' } })).status).toBe(422);
    expect((await api(ctx, dentist.token, '/v1/payment-requests/preview', { body: { kind: 'topup', topupAmount: 6000, amount: 1 } })).status).toBe(422);
    await ctx.close();
  });

  it('submit -> approve credits the top-up and the bonus, tells both sides and writes an audit row', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const payments = await makeUser(ctx, 'payments');

    const request = await submitTopupRequest(ctx, dentist.token, 25_000);
    expect(request).toMatchObject({ topupAmount: 25_000, topupBonus: null, status: 'pending' });
    // Deciders (owner and payments staff) are told in-app.
    for (const staff of [owner, payments]) {
      const notes = await ctx.db.select().from(notifications).where(eq(notifications.userId, staff.id));
      expect(notes.map((n) => n.type)).toEqual(['payment_request_submitted']);
      expect(notes[0]!.data).toMatchObject({ kind: 'topup', name: 'Credit recharge', amount: 25_000 });
    }

    const res = await approve(ctx, payments.token, request.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request).toMatchObject({ kind: 'topup', status: 'approved', topupAmount: 25_000, topupBonus: 4000, amount: 25_000, planCode: null, packCode: null });

    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet).toMatchObject({ balance: 29_000, casesLeft: 58 });
    expect(wallet.ledger.map((r: any) => [r.kind, r.amount, r.paymentRequestId])).toEqual(
      expect.arrayContaining([
        ['topup', 25_000, request.id],
        ['bonus', 4000, request.id],
      ]),
    );
    await expectBalanceMatchesLedger(ctx, dentist.id);

    const notice = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).find((n) => n.type === 'payment_approved')!;
    expect(notice.data).toMatchObject({ kind: 'topup', amount: 25_000, bonus: 4000, credited: 29_000 });
    const mail = ctx.mailer.lastTo(dentist.email)!;
    expect(mail.text).toContain('250.00 EGP was added to your wallet plus a bonus of 40.00 EGP');
    expect(mail.text).toContain('290.00 EGP');
    const [audit] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'));
    expect(audit!.data).toMatchObject({ kind: 'topup', topupAmount: 25_000, bonus: 4000, credited: 29_000, userId: dentist.id });
    await ctx.close();
  });

  it('pays no bonus below the first tier', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const request = await submitTopupRequest(ctx, dentist.token, 9999);
    expect((await approve(ctx, owner.token, request.id)).status).toBe(200);
    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet.balance).toBe(9999);
    expect(wallet.ledger).toHaveLength(1);
    expect((await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, request.id)))[0]!.topupBonus).toBe(0);
    await ctx.close();
  });

  it('uses the tiers in force when the owner approves, not when the dentist asked', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const request = await submitTopupRequest(ctx, dentist.token, 10_000);
    const put = await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...LEGACY_CREDITS, tiers: [{ pay: 10_000, bonus: 3000 }] } });
    expect(put.status).toBe(200);
    expect((await json(await approve(ctx, owner.token, request.id))).request.topupBonus).toBe(3000);
    expect(await balanceOf(ctx, dentist.id)).toBe(13_000);
    await ctx.close();
  });

  it('a rejected top-up adds nothing and tells the dentist why', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const request = await submitTopupRequest(ctx, dentist.token, 25_000);
    const res = await api(ctx, owner.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'Blurry receipt' } });
    expect(res.status).toBe(200);
    expect((await json(res)).request).toMatchObject({ kind: 'topup', status: 'rejected', topupBonus: null });
    expect(await balanceOf(ctx, dentist.id)).toBe(0);
    expect(await ctx.db.select().from(walletLedger)).toHaveLength(0);
    const notice = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).find((n) => n.type === 'payment_rejected')!;
    expect(notice.data).toMatchObject({ kind: 'topup', name: { en: 'Credit recharge' }, note: 'Blurry receipt' });
    expect(ctx.mailer.lastTo(dentist.email)!.text).toContain('Blurry receipt');
    await ctx.close();
  });

  it('is idempotent per clientRequestId and refuses amounts under the minimum or when pay-as-you-go is off', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const clientRequestId = randomUUID();
    const first = await submitTopupRequest(ctx, dentist.token, 6000, 'instapay', { clientRequestId });
    const form = new FormData();
    for (const [k, v] of Object.entries({ kind: 'topup', topupAmount: '6000', method: 'instapay', senderPhone: '01011112222', transactionRef: 'TX-1', clientRequestId })) form.append(k, v);
    form.append('receipt', new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])], 'r.png'));
    const again = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}` }, body: form });
    expect(again.status).toBe(200);
    expect((await json(again)).request.id).toBe(first.id);
    expect(await ctx.db.select().from(paymentRequests)).toHaveLength(1);

    await expect(submitTopupRequest(ctx, dentist.token, 4999)).rejects.toThrow('422');
    await expect(submitTopupRequest(ctx, dentist.token, 'twelve')).rejects.toThrow('422');
    await setCredits(ctx, { enabled: false });
    await expect(submitTopupRequest(ctx, dentist.token, 6000)).rejects.toThrow('409');
    await ctx.close();
  });

  it('shows up in the admin queue and can be filtered by kind', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    await submitTopupRequest(ctx, dentist.token, 6000);
    const { submitPlanRequest } = await import('../test/adminHelpers.js');
    await submitPlanRequest(ctx, dentist.token);
    const all = await json(await api(ctx, owner.token, '/v1/admin/payment-requests'));
    expect(all.items.map((r: any) => r.kind).sort()).toEqual(['plan', 'topup']);
    const topups = await json(await api(ctx, owner.token, '/v1/admin/payment-requests?kind=topup'));
    expect(topups.items).toHaveLength(1);
    expect(topups.items[0]).toMatchObject({ kind: 'topup', topupAmount: 6000, user: { id: dentist.id } });
    expect((await api(ctx, owner.token, '/v1/admin/payment-requests?kind=other')).status).toBe(422);
    await ctx.close();
  });

  it('bulk approve handles top-ups like every other request', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const a = await submitTopupRequest(ctx, dentist.token, 6000);
    const b = await submitTopupRequest(ctx, dentist.token, 10_000);
    const res = await json(await api(ctx, owner.token, '/v1/admin/payment-requests/bulk-approve', { body: { ids: [a.id, b.id] } }));
    expect(res.results.map((r: any) => r.ok)).toEqual([true, true]);
    expect(await balanceOf(ctx, dentist.id)).toBe(6000 + 10_000 + 1000);
    await ctx.close();
  });
});

describe('charging a case: trial -> plan -> extra-case pack -> wallet -> overage', () => {
  it('a trial dentist spends the free cases first, then the wallet, then it is an overage (nothing taken)', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 1000);
    const [c1, c2, c3, c4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const c of [c1, c2, c3, c4]) expect((await syncEvents(ctx, dentist.token, [counted(c)])).status).toBe(200);

    const rows = await charges(ctx, dentist.id);
    expect(rows.map((r) => [r.caseUuid, r.source, r.overage, r.charged, r.cycle, r.reason])).toEqual(
      expect.arrayContaining([
        [c1, 'trial', false, 0, 1, 'first'],
        [c2, 'wallet', false, 500, 1, 'first'],
        [c3, 'wallet', false, 500, 1, 'first'],
        [c4, 'trial', true, 0, 1, 'first'],
      ]),
    );
    const ledger = await ctx.db.select().from(walletLedger).where(eq(walletLedger.kind, 'charge'));
    expect(ledger.map((r) => [r.caseRef, r.amount, r.cycle]).sort()).toEqual(
      [
        [c2, -500, 1],
        [c3, -500, 1],
      ].sort(),
    );
    expect(await balanceOf(ctx, dentist.id)).toBe(0);
    await expectBalanceMatchesLedger(ctx, dentist.id);

    const claims = await licenceOf(ctx, dentist.token);
    expect(claims.wallet).toEqual({ balance: 0, pricePerCase: 500, enabled: true });
    expect(claims.quota.trialUsed).toBe(2); // one free + one overage row on the trial
    await ctx.close();
  });

  it('a subscriber uses the monthly allowance, then extra-case packs, then the wallet, then overage', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const [basic] = await ctx.db.select().from(plans).where(eq(plans.code, 'basic'));
    await ctx.db.update(plans).set({ casesPerMonth: 1 }).where(eq(plans.id, basic!.id));
    await ctx.db.insert(subscriptions).values({
      userId: dentist.id,
      planId: basic!.id,
      billing: 'monthly',
      status: 'active',
      startsAt: new Date(ctx.now() - DAY_MS),
      endsAt: new Date(ctx.now() + 29 * DAY_MS),
      pricePaid: 30_000,
    });
    const { bonusCredits } = await import('../db/schema.js');
    await ctx.db.insert(bonusCredits).values({ userId: dentist.id, cases: 1, source: 'test' });
    await credit(ctx, dentist.id, 500);

    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const c of cases) await syncEvents(ctx, dentist.token, [counted(c)]);
    const rows = await charges(ctx, dentist.id);
    const by = Object.fromEntries(rows.map((r) => [r.caseUuid, r]));
    expect(cases.map((c) => [by[c]!.source, by[c]!.overage, by[c]!.charged])).toEqual([
      ['plan', false, 0],
      ['bonus', false, 0],
      ['wallet', false, 500],
      ['plan', true, 0],
    ]);
    expect(await balanceOf(ctx, dentist.id)).toBe(0);
    await ctx.close();
  });

  it('a case is charged once however many times and from however many devices it is sent', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 2000);
    const first = randomUUID();
    const target = randomUUID();
    await syncEvents(ctx, dentist.token, [counted(first)]);
    // Same case, three different events (three devices, retries): one charge.
    for (let i = 0; i < 3; i++) await syncEvents(ctx, dentist.token, [counted(target)]);
    expect((await charges(ctx, dentist.id)).filter((r) => r.caseUuid === target)).toHaveLength(1);
    expect(await ctx.db.select().from(walletLedger).where(eq(walletLedger.kind, 'charge'))).toHaveLength(1);
    expect(await balanceOf(ctx, dentist.id)).toBe(1500);

    // The very same batch replayed is a no-op too.
    const body = { deviceId: randomUUID(), events: [{ id: randomUUID(), type: 'case_counted', at: ctx.now() - 1000, data: { caseId: randomUUID(), specialty: 'ortho' } }] };
    await api(ctx, dentist.token, '/v1/sync', { body });
    await api(ctx, dentist.token, '/v1/sync', { body });
    expect(await balanceOf(ctx, dentist.id)).toBe(1000);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('the wallet is charged at the price in force when the charge is recorded', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 5000);
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]); // trial
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]); // 500
    await setCredits(ctx, { pricePerCase: 800 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]); // 800
    expect(await balanceOf(ctx, dentist.id)).toBe(5000 - 500 - 800);
    expect((await licenceOf(ctx, dentist.token)).wallet).toMatchObject({ balance: 3700, pricePerCase: 800 });
    await ctx.close();
  });
});

describe('a balance that cannot cover a charge (legacy case_counted from an old app)', () => {
  async function overspend(opts: { toppedUp: boolean; late: boolean; enabled?: boolean }) {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]); // uses the only free case
    if (opts.toppedUp) await credit(ctx, dentist.id, 300); // less than the 500 price
    if (opts.enabled === false) await setCredits(ctx, { enabled: false });
    const caseId = randomUUID();
    await syncEvents(ctx, dentist.token, [{ ...counted(caseId), at: ctx.now() - (opts.late ? 10 * MIN : 1000) }]);
    const [row] = (await charges(ctx, dentist.id)).filter((r) => r.caseUuid === caseId);
    return { ctx, dentist, row: row!, balance: await balanceOf(ctx, dentist.id) };
  }

  it('a late (once "offline") charge no longer takes the wallet below zero: it is flagged, nothing is taken', async () => {
    const { ctx, dentist, row, balance } = await overspend({ toppedUp: true, late: true });
    expect(row).toMatchObject({ source: 'trial', overage: true, charged: 0 });
    expect(balance).toBe(300);
    const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
    expect(wallet).toMatchObject({ balance: 300, negative: false });
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('an on-time charge is only flagged as overage, nothing is taken', async () => {
    const { ctx, dentist, row, balance } = await overspend({ toppedUp: true, late: false });
    expect(row).toMatchObject({ source: 'trial', overage: true, charged: 0 });
    expect(balance).toBe(300);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('a dentist who never topped up is not put into debt either', async () => {
    const { ctx, dentist, row, balance } = await overspend({ toppedUp: false, late: true });
    expect(row).toMatchObject({ source: 'trial', overage: true, charged: 0 });
    expect(balance).toBe(0);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('when pay-as-you-go is switched off nothing goes negative either', async () => {
    const { ctx, row, balance } = await overspend({ toppedUp: true, late: true, enabled: false });
    expect(row).toMatchObject({ overage: true, charged: 0 });
    expect(balance).toBe(300);
    await ctx.close();
  });

  it('with pay-as-you-go switched off an existing balance can still be spent while it covers the price', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await setCredits(ctx, { enabled: false });
    await credit(ctx, dentist.id, 500);
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
    expect(await balanceOf(ctx, dentist.id)).toBe(0);
    expect((await licenceOf(ctx, dentist.token)).wallet).toEqual({ balance: 0, pricePerCase: 500, enabled: false });
    await ctx.close();
  });
});

describe('charge cycles and the reuse guard', () => {
  it('a new cycle for the same case is a new charge; each (case, cycle) counts once', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 5000);
    const c = randomUUID();
    await syncEvents(ctx, dentist.token, [counted(c)]);
    await syncEvents(ctx, dentist.token, [counted(c, { cycle: 2, reason: 'photos_replaced' })]);
    await syncEvents(ctx, dentist.token, [counted(c, { cycle: 2, reason: 'photos_replaced' })]);
    await syncEvents(ctx, dentist.token, [counted(c, { cycle: 3, reason: 'window_expired' })]);
    const rows = (await charges(ctx, dentist.id)).filter((r) => r.caseUuid === c);
    expect(rows.map((r) => [r.cycle, r.reason, r.source, r.charged])).toEqual([
      [1, 'first', 'trial', 0],
      [2, 'photos_replaced', 'wallet', 500],
      [3, 'window_expired', 'wallet', 500],
    ]);
    const walletRows = await ctx.db.select().from(walletLedger).where(and(eq(walletLedger.kind, 'charge'), eq(walletLedger.caseRef, c)));
    expect(walletRows.map((r) => r.cycle).sort()).toEqual([2, 3]);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('refuses a cycle and reason that do not fit together, and unknown reasons or extra keys', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const c = randomUUID();
    const bad = [
      counted(c, { cycle: 2, reason: 'first' }),
      counted(c, { cycle: 2 }),
      counted(c, { cycle: 1, reason: 'photos_replaced' }),
      counted(c, { cycle: 0, reason: 'first' }),
      counted(c, { cycle: 2, reason: 'because' }),
      counted(c, { cycle: 2, reason: 'window_expired', photoHash: 'abc' }),
    ];
    for (const event of bad) expect((await syncEvents(ctx, dentist.token, [event])).status, JSON.stringify(event.data)).toBe(422);
    for (const event of [counted(c), counted(c, { cycle: 1 }), counted(c, { cycle: 1, reason: 'first' }), counted(c, { cycle: 2, reason: 'photos_replaced' })]) {
      expect((await syncEvents(ctx, dentist.token, [event])).status).toBe(200);
    }
    await ctx.close();
  });

  it('counts "photos replaced" cycles as reuse flags per dentist (other reasons are not flags)', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const [a, b] = [randomUUID(), randomUUID()];
    await syncEvents(ctx, dentist.token, [counted(a), counted(a, { cycle: 2, reason: 'photos_replaced' }), counted(b), counted(b, { cycle: 2, reason: 'window_expired' })]);
    const wallet = await json(await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet`));
    expect(wallet.reuseFlags).toBe(1);
    expect(wallet.reuseCases).toEqual([{ caseRef: a, cycle: 2, at: expect.any(String) }]);
    await ctx.close();
  });

  it('an export after the free window is a new charge made by the server, whatever cycle the device claims', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 5000);
    const c = randomUUID();
    await syncEvents(ctx, dentist.token, [counted(c), exported(c, { cycle: 1 })]);
    expect(await charges(ctx, dentist.id)).toHaveLength(1);

    // 29 days later: still inside the 30-day window -> free.
    ctx.advance(29 * DAY_MS);
    await syncEvents(ctx, dentist.token, [exported(c, { cycle: 1 })]);
    expect(await charges(ctx, dentist.id)).toHaveLength(1);

    // 31 days after the charge: the device still says cycle 1, the server starts cycle 2.
    ctx.advance(2 * DAY_MS);
    await syncEvents(ctx, dentist.token, [exported(c, { cycle: 1 })]);
    let rows = await charges(ctx, dentist.id);
    expect(rows.map((r) => [r.cycle, r.reason, r.source, r.charged])).toEqual([
      [1, 'first', 'trial', 0],
      [2, 'window_expired', 'wallet', 500],
    ]);
    // The new window starts now: another export a few days later (still claiming cycle 1) is free.
    ctx.advance(5 * DAY_MS);
    await syncEvents(ctx, dentist.token, [exported(c), exported(c, { cycle: 1 })]);
    rows = await charges(ctx, dentist.id);
    expect(rows).toHaveLength(2);
    expect(await balanceOf(ctx, dentist.id)).toBe(4500);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    // A device that already knew about cycle 2 and sends the matching counted event does not cause a double charge.
    ctx.advance(31 * DAY_MS);
    await syncEvents(ctx, dentist.token, [counted(c, { cycle: 3, reason: 'window_expired' }), exported(c, { cycle: 3 })]);
    expect((await charges(ctx, dentist.id)).map((r) => r.cycle)).toEqual([1, 2, 3]);
    expect(await balanceOf(ctx, dentist.id)).toBe(4000);
    await ctx.close();
  });

  it('the export event and the counted event of the same new cycle cost one charge, in either order', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 5000);
    const [c1, c2] = [randomUUID(), randomUUID()];
    await syncEvents(ctx, dentist.token, [counted(c1), counted(c2)]);
    ctx.advance(40 * DAY_MS);
    await syncEvents(ctx, dentist.token, [exported(c1), counted(c1, { cycle: 2, reason: 'window_expired' })]);
    await syncEvents(ctx, dentist.token, [counted(c2, { cycle: 2, reason: 'window_expired' }), exported(c2)]);
    for (const c of [c1, c2]) expect((await charges(ctx, dentist.id)).filter((r) => r.caseUuid === c).map((r) => r.cycle)).toEqual([1, 2]);
    await expectBalanceMatchesLedger(ctx, dentist.id);
    await ctx.close();
  });

  it('a back-dated export cannot dodge the window beyond the offline grace period; a fair late sync still can be free', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await credit(ctx, dentist.id, 5000);
    const c = randomUUID();
    const t0 = ctx.now() - 1000;
    await syncEvents(ctx, dentist.token, [{ ...counted(c), at: t0 }]);

    // Honest offline device: exported on day 25, syncs on day 30 (window not over at day 25) -> free.
    ctx.advance(30 * DAY_MS);
    await syncEvents(ctx, dentist.token, [{ ...exported(c), at: t0 + 25 * DAY_MS }]);
    expect(await charges(ctx, dentist.id)).toHaveLength(1);

    // A lying device: it syncs on day 60 but says the export happened on day 5. The offline grace (14 days) caps how far back we believe it.
    ctx.advance(30 * DAY_MS);
    await syncEvents(ctx, dentist.token, [{ ...exported(c), at: t0 + 5 * DAY_MS }]);
    expect((await charges(ctx, dentist.id)).map((r) => [r.cycle, r.reason])).toEqual([
      [1, 'first'],
      [2, 'window_expired'],
    ]);
    await ctx.close();
  });

  it('the free window is an owner setting', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 5 });
    await setCredits(ctx, { freeWindowDays: 7 });
    const c = randomUUID();
    await syncEvents(ctx, dentist.token, [counted(c)]);
    ctx.advance(8 * DAY_MS);
    await syncEvents(ctx, dentist.token, [exported(c)]);
    expect((await charges(ctx, dentist.id)).map((r) => r.cycle)).toEqual([1, 2]);
    await ctx.close();
  });

  it('exports of a case that was never charged do nothing (older apps, lost events)', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    ctx.advance(90 * DAY_MS);
    expect((await syncEvents(ctx, dentist.token, [exported(randomUUID())])).status).toBe(200);
    expect(await charges(ctx, dentist.id)).toHaveLength(0);
    await ctx.close();
  });

  it('older apps (no cycle, no reason) keep working as cycle 1 "first"', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const c = randomUUID();
    await syncEvents(ctx, dentist.token, [{ type: 'case_counted', data: { caseId: c, specialty: 'ortho' } }]);
    const [row] = await charges(ctx, dentist.id);
    expect(row).toMatchObject({ caseUuid: c, cycle: 1, reason: 'first', source: 'trial', overage: false });
    await ctx.close();
  });

  it('with the "count when created" rule, cycle 1 is charged on creation and only later cycles on counted events', async () => {
    const ctx = await createTestContext();
    await ctx.db.insert(appSettings).values({ key: 'count_rule', value: 'create' }).onConflictDoUpdate({ target: appSettings.key, set: { value: 'create' } });
    const dentist = await makeUser(ctx, 'user');
    const c = randomUUID();
    await syncEvents(ctx, dentist.token, [{ type: 'case_created', data: { caseId: c, specialty: 'ortho', caseTypeIndex: 1 } }, counted(c)]);
    expect(await charges(ctx, dentist.id)).toHaveLength(1);
    await syncEvents(ctx, dentist.token, [counted(c, { cycle: 2, reason: 'photos_replaced' })]);
    expect((await charges(ctx, dentist.id)).map((r) => r.cycle)).toEqual([1, 2]);
    await ctx.close();
  });
});

describe('licence card', () => {
  it('carries the wallet and the reuse-guard settings and stays a v2 card', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    let claims = await licenceOf(ctx, dentist.token);
    expect(claims.v).toBe(2);
    expect(claims.wallet).toEqual({ balance: 0, pricePerCase: 500, enabled: true });
    expect(claims.credits).toEqual({ freeWindowDays: 30, photoChangeThresholdPct: 50 });

    await credit(ctx, dentist.id, 4200);
    await setCredits(ctx, { pricePerCase: 700, freeWindowDays: 10, photoChangeThresholdPct: 75 });
    claims = await licenceOf(ctx, dentist.token);
    expect(claims.wallet).toEqual({ balance: 4200, pricePerCase: 700, enabled: true });
    expect(claims.credits).toEqual({ freeWindowDays: 10, photoChangeThresholdPct: 75 });
    // The licence returned by /v1/sync has them too.
    const sync = await json(await syncEvents(ctx, dentist.token, []));
    const { verifyLicence } = await import('@casecapture/shared');
    expect((await verifyLicence(sync.licence, ctx.config.LICENCE_PUBLIC_JWK!)).wallet!.balance).toBe(4200);
    await ctx.close();
  });
});

describe('console: settings, wallet page, adjustments, overview', () => {
  it('Settings -> Credits: defaults, a valid save is audited, bad values are refused with field codes', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const viewer = await makeUser(ctx, 'viewer');
    const read = await json(await api(ctx, viewer.token, '/v1/admin/settings'));
    expect(read.credits).toEqual(LEGACY_CREDITS);

    const next = { enabled: false, pricePerCase: 600, tiers: [{ pay: 20_000, bonus: 2000 }], minTopup: 2000, topupAmounts: [2000, 5000], freeWindowDays: 45, photoChangeThresholdPct: 60 };
    expect((await api(ctx, viewer.token, '/v1/admin/settings/credits', { method: 'PUT', body: next })).status).toBe(403);
    const saved = await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: next });
    expect(saved.status).toBe(200);
    expect((await json(saved)).credits).toEqual(next);
    const wallet = await json(await api(ctx, (await makeUser(ctx, 'user')).token, '/v1/wallet'));
    expect(wallet).toMatchObject({ enabled: false, pricePerCase: 600, minTopup: 2000, tiers: [{ pay: 20_000, bonus: 2000 }] });
    const [audit] = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'settings.update'));
    expect(audit).toMatchObject({ targetId: 'credits', before: LEGACY_CREDITS, after: next });

    const bad: [Record<string, unknown>, string][] = [
      [{ ...next, pricePerCase: 0 }, 'pricePerCase'],
      [{ ...next, pricePerCase: 5.5 }, 'pricePerCase'],
      [{ ...next, tiers: [{ pay: 20_000, bonus: 1 }, { pay: 10_000, bonus: 2 }] }, 'tiers'],
      [{ ...next, tiers: [{ pay: 10_000, bonus: 1 }, { pay: 10_000, bonus: 2 }] }, 'tiers'],
      [{ ...next, tiers: [{ pay: 10_000, bonus: -1 }] }, 'tiers.0.bonus'],
      [{ ...next, freeWindowDays: 0 }, 'freeWindowDays'],
      [{ ...next, photoChangeThresholdPct: 101 }, 'photoChangeThresholdPct'],
      [{ ...next, minTopup: 50 }, 'minTopup'],
      [{ ...next, topupAmounts: [] }, 'topupAmounts'],
      [{ ...next, topupAmounts: [5000, 2000] }, 'topupAmounts'],
      [{ ...next, topupAmounts: [1000, 5000] }, 'topupAmounts'],
      [{ ...next, topupAmounts: [2000, 3000, 4000, 5000, 6000, 7000, 8000] }, 'topupAmounts'],
      [{ ...next, enabled: 'yes' }, 'enabled'],
    ];
    for (const [body, path] of bad) {
      const res = await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body });
      expect(res.status, path).toBe(422);
      expect(JSON.stringify((await json(res)).error.fields), path).toContain(path);
    }
    expect((await api(ctx, owner.token, '/v1/admin/settings/credits', { method: 'PUT', body: { ...next, surprise: 1 } })).status).toBe(422);
    await ctx.close();
  });

  it('shows the whole wallet history with who adjusted, and pages it', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    const owner = await makeUser(ctx, 'owner');
    await credit(ctx, dentist.id, 1500);
    ctx.advance(1000);
    await syncEvents(ctx, dentist.token, [counted(randomUUID()), counted(randomUUID())]);
    ctx.advance(1000);
    await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: 250, reason: 'Duplicate charge refunded' } });

    const page1 = await json(await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet?limit=2`));
    expect(page1).toMatchObject({ balance: 1500 - 500 + 250, negative: false, pricePerCase: 500, reuseFlags: 0 });
    expect(page1.ledger.map((r: any) => r.kind)).toEqual(['adjustment', 'charge']);
    expect(page1.ledger[0]).toMatchObject({ kind: 'adjustment', amount: 250, reason: 'Duplicate charge refunded', actor: { id: owner.id } });
    expect(page1.nextCursor).toEqual(expect.any(String));
    const page2 = await json(await api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet?limit=2&cursor=${page1.nextCursor}`));
    expect(page2.ledger.map((r: any) => r.kind)).toEqual(['topup']);
    expect(page2.nextCursor).toBeNull();
    expect((await api(ctx, owner.token, `/v1/admin/users/${randomUUID()}/wallet`)).status).toBe(404);
    expect((await api(ctx, owner.token, `/v1/admin/users/nope/wallet`)).status).toBe(404);
    await ctx.close();
  });

  it('a manual adjustment adds or removes credit, needs a reason, is audited and can never make the balance negative', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const owner = await makeUser(ctx, 'owner');
    const adjust = (body: unknown, id = dentist.id) => api(ctx, owner.token, `/v1/admin/users/${id}/wallet/adjust`, { body });

    const plus = await adjust({ amount: 1200, reason: 'Goodwill' });
    expect(plus.status).toBe(201);
    expect(await json(plus)).toMatchObject({ balance: 1200, entry: { kind: 'adjustment', amount: 1200, reason: 'Goodwill', actor: { id: owner.id } } });
    const minus = await adjust({ amount: -200, reason: 'Wrong credit' });
    expect((await json(minus)).balance).toBe(1000);
    const tooMuch = await adjust({ amount: -1001, reason: 'Too much' });
    expect(tooMuch.status).toBe(409);
    expect((await json(tooMuch)).error.code).toBe('insufficient_balance');
    expect(await balanceOf(ctx, dentist.id)).toBe(1000);
    expect((await adjust({ amount: -1000, reason: 'To zero' })).status).toBe(201);
    await expectBalanceMatchesLedger(ctx, dentist.id);

    for (const body of [
      { amount: 0, reason: 'x' },
      { amount: 5.5, reason: 'x' },
      { amount: 10_000_001, reason: 'x' },
      { amount: 5 },
      { amount: 5, reason: '' },
      { amount: 5, reason: '   ' },
      { amount: 5, reason: 'x'.repeat(301) },
      { amount: 5, reason: 'x', extra: 1 },
    ]) {
      expect((await adjust(body)).status, JSON.stringify(body)).toBe(422);
    }
    expect((await adjust({ amount: 5, reason: 'x'.repeat(300) })).status).toBe(201);
    expect((await adjust({ amount: 5, reason: 'x' }, randomUUID())).status).toBe(404);

    const audits = await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'wallet.adjust'));
    expect(audits).toHaveLength(4);
    expect(audits[0]).toMatchObject({ actorId: owner.id, targetType: 'user', targetId: dentist.id, data: { amount: 1200, reason: 'Goodwill' } });
    await ctx.close();
  });

  it('shows the balance and reuse flags on the dentist page and the wallet KPIs on the overview', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const d1 = await makeUser(ctx, 'user', { name: 'Reuser' });
    const d2 = await makeUser(ctx, 'user', { name: 'Payer' });
    const d3 = await makeUser(ctx, 'user', { name: 'Debtor' });

    const top = await submitTopupRequest(ctx, d2.token, 25_000);
    await approve(ctx, owner.token, top.id);
    await credit(ctx, d1.id, 1000);
    await ctx.db.insert(walletLedger).values({ userId: d3.id, kind: 'adjustment', amount: -300, createdAt: new Date(ctx.now()) });
    await syncBalanceStmt(ctx.db, d3.id);
    const [a, b] = [randomUUID(), randomUUID()];
    await syncEvents(ctx, d1.token, [counted(a), counted(a, { cycle: 2, reason: 'photos_replaced' }), counted(b), counted(b, { cycle: 2, reason: 'photos_replaced' })]);

    const detail = await json(await api(ctx, owner.token, `/v1/admin/users/${d1.id}`));
    expect(detail.wallet).toEqual({ balance: await balanceOf(ctx, d1.id), reuseFlags: 2 });

    const overview = await json(await api(ctx, owner.token, '/v1/admin/overview'));
    expect(overview.wallet.topupRevenueThisMonth).toBe(25_000);
    expect(overview.wallet.balanceHeld).toBe(29_000 + (await balanceOf(ctx, d1.id)));
    expect(overview.wallet.negativeBalances).toBe(1);
    expect(overview.wallet.topReuse).toEqual([{ userId: d1.id, name: 'Reuser', flags: 2 }]);
    await ctx.close();
  });
});
