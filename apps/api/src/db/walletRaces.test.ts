import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ledgerBalance } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, makeUser, submitTopupRequest, syncEvents } from '../test/adminHelpers.js';
import { adminAuditLog, notifications, quotaLedger, users, walletLedger } from './schema.js';
import { syncBalanceStmt } from '../services/quota.js';

/**
 * Race tests for the wallet. Like the payment races, they fire requests together with Promise.all: libsql runs one
 * statement at a time but interleaves the requests between awaits, which is how D1 behaves too. Whatever the interleaving,
 * money must be counted once and the cached balance must equal the sum of the ledger.
 */

const counted = (caseId: string) => ({ type: 'case_counted', data: { caseId, specialty: 'ortho' } });

async function credit(ctx: TestContext, userId: string, amount: number) {
  await ctx.db.insert(walletLedger).values({ userId, kind: 'topup', amount, createdAt: new Date(ctx.now()) });
  await syncBalanceStmt(ctx.db, userId);
}

async function expectBalanceMatchesLedger(ctx: TestContext, userId: string) {
  const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, userId));
  const [user] = await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId));
  expect(user!.b).toBe(ledgerBalance(rows));
  return user!.b;
}

const approve = (ctx: TestContext, token: string, id: string) => api(ctx, token, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });

describe('wallet: two things happen at the same moment', () => {
  it('approve top-up vs approve top-up: credited once, one notice, one audit row', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const request = await submitTopupRequest(ctx, dentist.token, 25_000);

    const statuses = (await Promise.all([1, 2, 3, 4].map(() => approve(ctx, owner.token, request.id)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409, 409, 409]);

    const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));
    expect(rows.map((r) => [r.kind, r.amount]).sort()).toEqual([
      ['bonus', 4000],
      ['topup', 25_000],
    ]);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(29_000);
    const notices = (await ctx.db.select().from(notifications).where(eq(notifications.userId, dentist.id))).filter((n) => n.type === 'payment_approved');
    expect(notices).toHaveLength(1);
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'payment_request.approve'))).toHaveLength(1);
    await ctx.close();
  });

  it('approve vs reject of one top-up: exactly one decision, and money only if it was approved', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const request = await submitTopupRequest(ctx, dentist.token, 10_000);
    const [a, r] = await Promise.all([approve(ctx, owner.token, request.id), api(ctx, owner.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'No' } })]);
    expect([a.status, r.status].sort()).toEqual([200, 409]);
    const balance = await expectBalanceMatchesLedger(ctx, dentist.id);
    expect(balance).toBe(a.status === 200 ? 11_000 : 0);
    await ctx.close();
  });

  it('bulk approve of the same top-up twice in one request credits it once', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const request = await submitTopupRequest(ctx, dentist.token, 6000);
    await Promise.all([api(ctx, owner.token, '/v1/admin/payment-requests/bulk-approve', { body: { ids: [request.id, request.id] } }), approve(ctx, owner.token, request.id)]);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(6000);
    await ctx.close();
  });

  it('the same case and cycle charged from two devices at once: one charge, one wallet debit', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]); // spends the free case
    await credit(ctx, dentist.id, 2000);
    const shared = randomUUID();

    const results = await Promise.all([1, 2, 3].map(() => syncEvents(ctx, dentist.token, [counted(shared)])));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    const rows = (await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).filter((r) => r.caseUuid === shared);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'wallet', charged: 500, cycle: 1 });
    const charges = (await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id))).filter((r) => r.kind === 'charge');
    expect(charges).toHaveLength(1);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(1500);
    await ctx.close();
  });

  it('two devices charge different cases when the wallet holds enough for only one: one pays, the other is flagged, nothing goes below zero', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
    await credit(ctx, dentist.id, 500);

    const [a, b] = [randomUUID(), randomUUID()];
    await Promise.all([syncEvents(ctx, dentist.token, [counted(a)]), syncEvents(ctx, dentist.token, [counted(b)])]);
    const rows = (await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).filter((r) => r.caseUuid === a || r.caseUuid === b);
    expect(rows.map((r) => r.source === 'wallet' && !r.overage).sort()).toEqual([false, true]);
    expect(rows.filter((r) => r.overage)).toHaveLength(1);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(0);
    await ctx.close();
  });

  it('two late (legacy) charges for one credit: one pays, the other is flagged, the balance stays at zero and equals the ledger', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
    await credit(ctx, dentist.id, 500);
    const old = ctx.now() - 20 * 60 * 1000;
    await Promise.all([
      syncEvents(ctx, dentist.token, [{ ...counted(randomUUID()), at: old }]),
      syncEvents(ctx, dentist.token, [{ ...counted(randomUUID()), at: old }]),
    ]);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(0);
    const flagged = (await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, dentist.id))).filter((r) => r.overage);
    expect(flagged).toHaveLength(1);
    await ctx.close();
  });

  it('a manual deduction and a charge at the same moment: the balance never goes negative and matches the ledger', async () => {
    for (let round = 0; round < 3; round++) {
      const ctx = await createTestContext();
      const owner = await makeUser(ctx, 'owner');
      const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
      await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
      await credit(ctx, dentist.id, 500);

      const [adjust, sync] = await Promise.all([
        api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: -500, reason: 'Correction' } }),
        syncEvents(ctx, dentist.token, [counted(randomUUID())]),
      ]);
      expect(sync.status).toBe(200);
      const balance = await expectBalanceMatchesLedger(ctx, dentist.id);
      expect(balance).toBe(0);
      const rows = await ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, dentist.id));
      // Either the correction won (the case is only flagged) or the charge won (the correction is refused): never both.
      const adjusted = rows.some((r) => r.kind === 'adjustment');
      const charged = rows.some((r) => r.kind === 'charge');
      expect(adjust.status).toBe(adjusted ? 201 : 409);
      expect(adjusted).not.toBe(charged);
      await ctx.close();
    }
  });

  it('a top-up approval and a charge at the same moment both land, and the balance is right', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user', { trialLimitOverride: 1 });
    await syncEvents(ctx, dentist.token, [counted(randomUUID())]);
    await credit(ctx, dentist.id, 500);
    const request = await submitTopupRequest(ctx, dentist.token, 10_000);

    const [approved] = await Promise.all([approve(ctx, owner.token, request.id), syncEvents(ctx, dentist.token, [counted(randomUUID())])]);
    expect(approved.status).toBe(200);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(500 + 11_000 - 500);
    await ctx.close();
  });

  it('two adjustments at once both apply', async () => {
    const ctx = await createTestContext();
    const owner = await makeUser(ctx, 'owner');
    const dentist = await makeUser(ctx, 'user');
    const results = await Promise.all([1, 2, 3, 4, 5].map((i) => api(ctx, owner.token, `/v1/admin/users/${dentist.id}/wallet/adjust`, { body: { amount: 100 * i, reason: `Gift ${i}` } })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(await expectBalanceMatchesLedger(ctx, dentist.id)).toBe(1500);
    expect(await ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'wallet.adjust'))).toHaveLength(5);
    await ctx.close();
  });
});
