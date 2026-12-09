import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { D1Meter } from '../db/d1.js';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { FakeReceiptReader, fakeFail, fakeOk } from '../services/receiptReader/fake.js';
import { LIVE, goodRead, rawOf } from '../test/receiptHelpers.js';

/**
 * Cloudflare's free plan allows about 50 D1 calls per request (a whole `batch` counts as ONE). What recharge-without-typing costs is pinned here through a fake D1
 * that counts calls. The AI reads the screenshot on the server BEFORE the one guarded batch, and that costs no call of its own: the first call of a payment request
 * is one `selectBatch` that also brings the owner's switches, today's AI spend and this dentist's reads of the last hour. A typed request (reading off) and a request
 * whose read failed cost what they always did; a request WITH a read adds exactly ONE call (the six reads the checks need, in one batch), and an automatic approval
 * adds no call of its own: the approval statements ride in the insert's batch. The owner's tools (read again, how the reader is doing) are pinned too.
 */
const meter: D1Meter = { calls: 0 };
const AUTH = 1;

function formOf(extra: Record<string, string> = {}) {
  const form = new FormData();
  const fields: Record<string, string> = { kind: 'topup', topupAmount: '10000', method: 'instapay', senderPhone: '01012345678', clientRequestId: randomUUID(), ...extra };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('receipt', new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...randomUUID().split('').map((c) => c.charCodeAt(0))])], 'receipt.png'));
  return form;
}

async function setup(): Promise<{ ctx: TestContext; owner: TestUser; dentist: TestUser; reader: FakeReceiptReader }> {
  const reader = new FakeReceiptReader();
  const ctx = await createTestContext({ d1Meter: meter, receiptReader: reader });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user', { phone: '+201012345678' });
  return { ctx, owner, dentist, reader };
}

describe('what recharge without typing costs, in Cloudflare D1 calls', () => {
  it('a typed request and a failed read are unchanged; a read adds ONE call; an automatic approval adds none of its own', async () => {
    const { ctx, owner, dentist, reader } = await setup();
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, dryRun: true } });
    const post = async (extra: Record<string, string> = {}) => {
      meter.calls = 0;
      const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}` }, body: formOf(extra) });
      expect(res.status).toBe(201);
      return { calls: meter.calls, request: (await json(res)).request };
    };

    // 18 is what a typed request cost before this feature existed (measured on the commit before it): the typed path gained no call, and neither did the AI read.
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, read: false } });
    const typed = await post({ transactionRef: 'TX-TYPED-1' });
    expect(reader.calls).toHaveLength(0);
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, dryRun: true } });

    // the AI failed: the request is simply held. The reads and the limits came with the first call, so this costs the same as a typed request.
    reader.push(fakeFail('timeout'));
    const failed = await post();
    expect(failed.request.auto).toMatchObject({ approved: false, notice: 'being_checked' });
    expect(failed.calls).toBe(typed.calls);

    reader.push(fakeOk(rawOf(goodRead(ctx, {}, 'dry'))));
    const dry = await post();
    expect(dry.request.auto).toMatchObject({ approved: false });
    // the one extra call is the batch of reads the checks need
    expect(dry.calls).toBe(typed.calls + 1);

    // live: the approval's statements are in the insert's batch, so the cost is the dry run's plus the reads the money rules need (the dentist's subscriptions and the credit settings)
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE });
    reader.push(fakeOk(rawOf(goodRead(ctx, {}, 'live'))));
    const live = await post();
    expect(live.request.status).toBe('approved');
    expect([typed.calls, failed.calls, dry.calls, live.calls]).toEqual([18, 18, 19, 23]);
    await ctx.close();
  });

  it('the settings and the undo are small: reads are ONE call, a save is the read plus ONE guarded batch', async () => {
    const { ctx, owner, dentist, reader } = await setup();
    const calls = async (run: () => Response | Promise<Response>, status = 200): Promise<number> => {
      meter.calls = 0;
      const res = await run();
      expect(res.status).toBe(status);
      return meter.calls;
    };
    expect(await calls(() => api(ctx, owner.token, '/v1/admin/settings/payments-auto'))).toBe(AUTH + 1);
    expect(await calls(() => api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE }))).toBe(AUTH + 2);

    reader.push(fakeOk(rawOf(goodRead(ctx, {}, 'undo'))));
    const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}` }, body: formOf() });
    const id = (await json(res)).request.id as string;
    // the console list with the automatic filter is ONE select (+ the owner check)
    const listCalls = await calls(() => api(ctx, owner.token, '/v1/admin/payment-requests?auto=approved'));
    expect(listCalls).toBe(AUTH + 1);
    // undo: read the request, read what can be given back (2), read the request for the notice, ONE guarded batch, read-back
    expect(await calls(() => api(ctx, owner.token, `/v1/admin/requests/${id}/undo-auto`, { method: 'POST' }))).toBe(AUTH + 6);
    await ctx.close();
  });

  it('the owner\'s tools: read again is the request, the settings, the six reads of the checks and ONE guarded batch; the health block is ONE call', async () => {
    const { ctx, owner, dentist, reader } = await setup();
    await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, dryRun: true } });
    reader.push(fakeOk(rawOf(goodRead(ctx, { amount: 5 }, 'held'))));
    const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}` }, body: formOf() });
    const id = (await json(res)).request.id as string;

    reader.push(fakeOk(rawOf(goodRead(ctx, {}, 'again'))));
    meter.calls = 0;
    const again = await api(ctx, owner.token, `/v1/admin/payment-requests/${id}/reread`, { method: 'POST' });
    expect(again.status).toBe(200);
    // auth, the request (with its file and dentist), the owner's switches, the six reads, ONE guarded batch, the read-back of the request
    expect(meter.calls).toBe(AUTH + 5);

    meter.calls = 0;
    const health = await api(ctx, owner.token, '/v1/admin/payments/reader-health?days=7');
    expect(health.status).toBe(200);
    expect(meter.calls).toBe(AUTH + 1);
    await ctx.close();
  });

  it('the app config costs one more call than before: the reader switch is read with the rest', async () => {
    const { ctx } = await setup();
    meter.calls = 0;
    const res = await ctx.app.request('/v1/app-config');
    expect(res.status).toBe(200);
    // 7 before this feature (registration, maintenance, support, legal, global features, engagement, pulse) + 1 for the payments switch, read in the same wave
    const withSwitch = meter.calls;
    expect(withSwitch).toBe(8);
    expect((await json(res)).paymentsRead).toBe(true);
    await ctx.close();
  });

  it('gives the same answers through D1 as through the plain database', async () => {
    const results: unknown[] = [];
    for (const d1 of [false, true]) {
      const reader = new FakeReceiptReader();
      const ctx = await createTestContext(d1 ? { d1Meter: meter, receiptReader: reader } : { receiptReader: reader });
      const owner = await makeUser(ctx, 'owner');
      const dentist = await makeUser(ctx, 'user', { phone: '+201012345678' });
      await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE });
      const make = async (seed: string, extra: Parameters<typeof goodRead>[1] = {}) => {
        reader.push(fakeOk(rawOf(goodRead(ctx, extra, seed))));
        const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}` }, body: formOf() });
        const r = (await json(res)).request;
        // The dentist's answer has no checks; the console's list does.
        const listed = (await json(await api(ctx, owner.token, '/v1/admin/payment-requests?status=all&limit=100'))).items.find((x: any) => x.id === r.id);
        return { status: r.status, approved: r.auto.approved, notice: r.auto.notice, failed: listed.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id), topupBonus: r.topupBonus };
      };
      const approved = await make('a');
      const held = await make('b', { amount: 5 });
      const wallet = await json(await api(ctx, dentist.token, '/v1/wallet'));
      results.push({ approved, held, balance: wallet.balance });
      await ctx.close();
    }
    expect(results[1]).toEqual(results[0]);
    expect((results[0] as any).approved).toMatchObject({ status: 'approved', approved: true, topupBonus: 1000 });
    expect((results[0] as any).held).toMatchObject({ status: 'pending', approved: false, notice: 'amount_differs', failed: ['amount'] });
  });
});
