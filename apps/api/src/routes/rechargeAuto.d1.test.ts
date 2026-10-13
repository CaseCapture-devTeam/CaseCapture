import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE). What recharge-without-typing costs is pinned here through a fake D1
 * that counts calls. A typed request costs what it always did; a request WITH a read adds exactly ONE call (the six reads the checks need, in one batch), and an
 * automatic approval adds no call of its own: the approval statements ride in the insert's batch.
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
const LIVE = { read: true, auto: { instapay: true, vodafone_cash: true }, dryRun: false, holdFirst: false, holdAbove: 50000, dailyCap: 100000, undoDays: 3, recentHours: 24 };

function formOf(read: unknown | null, extra: Record<string, string> = {}) {
  const form = new FormData();
  const fields: Record<string, string> = { kind: 'topup', topupAmount: '10000', method: 'instapay', senderPhone: '01012345678', clientRequestId: randomUUID(), ...extra };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (read) form.append('read', JSON.stringify(read));
  form.append('receipt', new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomUUID().split('').map((c) => c.charCodeAt(0))])], 'receipt.png'));
  return form;
}

const readOf = (ctx: TestContext, seed: string) => ({ app: 'instapay', amount: 10000, ref: `REF${hashOf(seed).slice(0, 8)}`, receiver: 'casecapture@instapay', paidAt: ctx.now() - 60_000, imageHash: hashOf(seed) });

async function setup(): Promise<{ ctx: TestContext; owner: TestUser; dentist: TestUser }> {
  const ctx = await createTestContext({ d1Meter: meter });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user', { phone: '+201012345678' });
  return { ctx, owner, dentist };
}

describe('what recharge without typing costs, in Cloudflare D1 calls', () => {
  it('a typed request is unchanged; a read adds ONE call; an automatic approval adds none of its own', async () => {
    const { ctx, owner, dentist } = await setup();
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, dryRun: true } });
    const post = async (read: unknown | null, extra: Record<string, string> = {}) => {
      meter.calls = 0;
      const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { Authorization: `Bearer ${dentist.token}` }, body: formOf(read, extra) });
      expect(res.status).toBe(201);
      return { calls: meter.calls, request: (await json(res)).request };
    };

    // 18 is what a typed request cost before this feature existed (measured on the commit before it): the typed path gained no call.
    const typed = await post(null, { transactionRef: 'TX-TYPED-1' });
    const dry = await post(readOf(ctx, 'dry'));
    expect(dry.request.auto).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
    // the one extra call is the batch of reads the checks need
    expect(dry.calls).toBe(typed.calls + 1);

    // live: the approval's statements are in the insert's batch, so the cost is the dry run's plus the reads the money rules need (the dentist's subscriptions and the credit settings)
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE });
    const live = await post(readOf(ctx, 'live'));
    expect(live.request.status).toBe('approved');
    expect([typed.calls, dry.calls, live.calls]).toEqual([18, 19, 23]);
    await ctx.close();
  });

  it('the settings and the undo are small: reads are ONE call, a save is the read plus ONE guarded batch', async () => {
    const { ctx, owner, dentist } = await setup();
    const calls = async (run: () => Response | Promise<Response>, status = 200): Promise<number> => {
      meter.calls = 0;
      const res = await run();
      expect(res.status).toBe(status);
      return meter.calls;
    };
    expect(await calls(() => api(ctx, owner.token, '/v1/admin/settings/payments-auto'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE }))).toBe(AUTH + 2);

    const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { Authorization: `Bearer ${dentist.token}` }, body: formOf(readOf(ctx, 'undo')) });
    const id = (await json(res)).request.id as string;
    // the console list with the automatic filter is ONE select (+ the owner check)
    const listCalls = await calls(() => api(ctx, owner.token, '/v1/admin/payment-requests?auto=approved'));
    expect(listCalls).toBe(AUTH + 1);
    // undo: read the request, read what can be given back (2), read the request for the notice, ONE guarded batch, read-back
    expect(await calls(() => api(ctx, owner.token, `/v1/admin/requests/${id}/undo-auto`, { method: 'POST' }))).toBe(AUTH + 6);
    await ctx.close();
  });

  it('gives the same answers through D1 as through the plain database', async () => {
    const plain = await createTestContext();
    const viaD1 = await createTestContext({ d1Meter: meter });
    const results: unknown[] = [];
    for (const ctx of [plain, viaD1]) {
      const owner = await makeUser(ctx, 'owner');
      const dentist = await makeUser(ctx, 'user', { phone: '+201012345678' });
      await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE });
      const make = async (seed: string, extra: Partial<ReturnType<typeof readOf>> = {}) => {
        const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { Authorization: `Bearer ${dentist.token}` }, body: formOf({ ...readOf(ctx, seed), ...extra }) });
        const r = (await json(res)).request;
        // The dentist's answer has no checks; the console's list does.
        const listed = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=all&limit=100'))).items.find((x: any) => x.id === r.id);
        return { status: r.status, auto: r.auto.outcome, failed: listed.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id), topupBonus: r.topupBonus };
      };
      const approved = await make('a');
      const held = await make('b', { amount: 5 });
      const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
      results.push({ approved, held, balance: wallet.balance });
    }
    expect(results[1]).toEqual(results[0]);
    expect((results[0] as any).approved).toMatchObject({ status: 'approved', topupBonus: 1000 });
    await plain.close();
    await viaD1.close();
  });
});
