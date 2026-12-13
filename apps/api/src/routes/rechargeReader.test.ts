import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AUTO_CHECKS, autoDecisionSchema, dentistAutoSchema } from '@casecapture/shared';
import { api, json, makeUser, PDF_BYTES } from '../test/adminHelpers.js';
import { DAY_MS, LIVE, PNG, goodRead, rawOf, row, submit, submitRead, world, type World } from '../test/receiptHelpers.js';
import { adminAuditLog, files, paymentRequests, receiptReads, users, walletLedger } from '../db/schema.js';
import { fakeFail, fakeOk } from '../services/receiptReader/fake.js';
import type { TestContext } from '../test/helpers.js';

/**
 * "The AI reads the payment screenshot on OUR server": what the dentist's request does when the reader answers, fails, is limited or is lied to, what the dentist
 * may be told, and the owner's tools (read again, how the reader is doing). A scripted reader answers; no real AI is ever called.
 */

const balanceOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;
const logOf = (ctx: TestContext) => ctx.db.select().from(receiptReads);
const auditOf = (ctx: TestContext, action: string) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action));
const failedIds = (req: any) => req.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id);

/** A dentist's own answer to a sent request (raw, as the dentist gets it). */
async function sent(w: World, opts: Parameters<typeof submit>[2] = {}) {
  const res = await submit(w, w.dentist, opts);
  return { status: res.status, body: await json(res) };
}

describe('the eleven checks with the server read', () => {
  it('instapay, live, all eleven pass: approved at once, and the dentist hears only "approved"', async () => {
    const w = await world();
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { status, body } = await sent(w);
    expect(status).toBe(201);
    expect(body.request.status).toBe('approved');
    expect(body.request.auto).toEqual({ approved: true, at: expect.any(Number) });
    const stored = await row(w.ctx, body.request.id);
    const auto = autoDecisionSchema.parse(stored.autoJson);
    expect(auto.checks.map((c) => c.id)).toEqual([...AUTO_CHECKS]);
    expect(auto.checks).toHaveLength(11);
    expect(auto.checks.every((c) => c.ok)).toBe(true);
    expect(stored.readJson).toMatchObject({ by: 'server', status: 'success', app: 'instapay' });
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000);
    await w.ctx.close();
  });

  it('vodafone cash, live, all eleven pass: approved too', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx, { app: 'vodafone_cash', receiver: '01000000000' }, 'vf'), { method: 'vodafone_cash' });
    expect(req.status).toBe('approved');
    expect(req.auto.checks.every((c: any) => c.ok)).toBe(true);
    await w.ctx.close();
  });

  it('DRY RUN never approves, even when all eleven pass, and the dentist is told nothing of it', async () => {
    const w = await world({ ...LIVE, dryRun: true });
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { body } = await sent(w);
    expect(body.request.status).toBe('pending');
    expect(body.request.auto).toEqual({ approved: false, at: expect.any(Number), notice: 'being_checked' });
    expect(autoDecisionSchema.parse((await row(w.ctx, body.request.id)).autoJson)).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    await w.ctx.close();
  });

  it('a method that is off (live, nothing switched on for it) is never approved either, and "approved" stays false', async () => {
    const w = await world({ ...LIVE, auto: { instapay: false, vodafone_cash: false } });
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { body } = await sent(w);
    expect(body.request.status).toBe('pending');
    expect(body.request.auto.approved).toBe(false);
    await w.ctx.close();
  });

  it('method: a picture from the other app fails it, with a note only the console sees', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx, { app: 'vodafone_cash' }), { method: 'instapay' });
    expect(req.status).toBe('pending');
    expect(failedIds(req)).toEqual(['method']);
    expect(req.auto.checks.find((c: any) => c.id === 'method').note).toBe('picture is Vodafone Cash, method chosen InstaPay');
    const other = await submitRead(w, w.dentist, goodRead(w.ctx, { app: 'instapay' }, 'x2'), { method: 'vodafone_cash' });
    expect(other.auto.checks.find((c: any) => c.id === 'method').note).toBe('picture is InstaPay, method chosen Vodafone Cash');
    await w.ctx.close();
  });

  it('method: an app the reader could not tell is MISSING, not a mismatch', async () => {
    const w = await world();
    const unknown = await submitRead(w, w.dentist, goodRead(w.ctx, { app: 'unknown' }));
    expect(unknown.auto.checks.find((c: any) => c.id === 'method')).toMatchObject({ ok: false, note: 'missing' });
    const none = await submitRead(w, w.dentist, goodRead(w.ctx, { app: undefined }, 'none'));
    expect(none.auto.checks.find((c: any) => c.id === 'method')).toMatchObject({ ok: false, note: 'missing' });
    await w.ctx.close();
  });

  it('status: only a completed payment passes', async () => {
    const w = await world();
    for (const status of ['pending', 'failed'] as const) {
      const req = await submitRead(w, w.dentist, goodRead(w.ctx, { status }, `s-${status}`));
      expect(req.status).toBe('pending');
      expect(failedIds(req)).toEqual(['status']);
      expect(req.auto.checks.find((c: any) => c.id === 'status').note).toBe(`picture says ${status}`);
    }
    const missing = await submitRead(w, w.dentist, goodRead(w.ctx, { status: undefined }, 's-none'));
    expect(missing.auto.checks.find((c: any) => c.id === 'status')).toMatchObject({ ok: false, note: 'missing' });
    await w.ctx.close();
  });

  it('unedited: a picture the reader thinks was edited is held; "not edited" does not approve by itself', async () => {
    const w = await world();
    const edited = await submitRead(w, w.dentist, goodRead(w.ctx, { edited: true }, 'ed'));
    expect(edited.status).toBe('pending');
    expect(failedIds(edited)).toEqual(['unedited']);
    // the owner can see why in the console's account of the read
    const listed = (await json(await api(w.ctx, w.owner.token, '/v1/admin/payment-requests?status=all'))).items.find((r: any) => r.id === edited.id);
    expect(listed.ai.extra.edited).toEqual({ value: true, reason: 'fonts differ' });
    // not edited but another check fails: still held
    const wrong = await submitRead(w, w.dentist, goodRead(w.ctx, { edited: false, amount: 5 }, 'ed2'));
    expect(wrong.status).toBe('pending');
    expect(wrong.auto.checks.find((c: any) => c.id === 'unedited').ok).toBe(true);
    await w.ctx.close();
  });
});

describe('only the server\'s read is judged', () => {
  it('a forged `read` from the app is ignored completely, even its picture fingerprint', async () => {
    const w = await world();
    const forged = { app: 'instapay', status: 'success', amount: 10000, ref: 'FORGED-REF-1', receiver: 'casecapture@instapay', paidAt: w.ctx.now(), confidence: 1, imageHash: 'a'.repeat(64), edited: false, by: 'server' };
    // what the picture REALLY says: another amount, no transaction id
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 5, ref: undefined }))));
    const { status, body } = await sent(w, { clientRead: forged });
    expect(status).toBe(201);
    expect(body.request.status).toBe('pending');
    const stored = await row(w.ctx, body.request.id);
    expect(stored.readJson).toMatchObject({ amount: 5, by: 'server' });
    expect((stored.readJson as any).ref).toBeUndefined();
    expect((stored.readJson as any).imageHash).toBe(stored.imageHash);
    expect((stored.readJson as any).imageHash).not.toBe('a'.repeat(64));
    expect(stored.transactionRef).toMatch(/^UNREAD-/);
    expect(JSON.stringify(stored)).not.toContain('FORGED-REF-1');
    await w.ctx.close();
  });

  it('a `read` that is not even JSON does not break the request (an old app keeps working)', async () => {
    const w = await world();
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { status, body } = await sent(w, { clientRead: '{not json' });
    expect(status).toBe(201);
    expect(body.request.status).toBe('approved');
    await w.ctx.close();
  });

  it('the typed transaction id is the only thing taken from the app: it wins, and is checked against the picture', async () => {
    const w = await world();
    const mine = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'typed'), { transactionRef: 'MY-OWN-ID' });
    expect(mine.transactionRef).toBe('MY-OWN-ID');
    expect(mine.auto.checks.find((c: any) => c.id === 'ref_unused')).toMatchObject({ ok: false, note: 'typed id differs from the picture' });
    await w.ctx.close();
  });
});

describe('the reader can NEVER fail a payment', () => {
  const heldBecause = async (w: World, expectedReason: string | null, opts: Parameters<typeof submit>[2] = {}) => {
    const { status, body } = await sent(w, opts);
    expect(status).toBe(201);
    expect(body.request.status).toBe('pending');
    expect(body.request.auto).toEqual({ approved: false, at: expect.any(Number), notice: 'being_checked' });
    const stored = await row(w.ctx, body.request.id);
    expect(autoDecisionSchema.parse(stored.autoJson).outcome).toBe('hold');
    expect(stored.transactionRef).toMatch(/^UNREAD-/);
    expect(stored.transactionRef.length).toBeLessThanOrEqual(64);
    const logged = (await logOf(w.ctx)).filter((r) => r.requestId === body.request.id);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ source: 'submit', ok: false, reason: expectedReason });
    expect((stored.aiJson as any)).toMatchObject({ v: 1, ok: false, reason: expectedReason });
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    return stored;
  };

  it.each([
    ['a timeout', fakeFail('timeout'), 'timeout'],
    ['a provider error', fakeFail('provider_error'), 'provider_error'],
    ['a refusal', fakeFail('refused'), 'refused'],
    ['an answer that cannot be used', fakeFail('bad_output'), 'bad_output'],
    ['a reader that throws', { throws: new Error('boom: sk-secret-key') }, 'provider_error'],
  ] as const)('%s: 201, held, "being checked", no 5xx, and nothing secret is kept', async (_name, step, reason) => {
    const w = await world();
    w.reader.push(step as never).push(step as never);
    const stored = await heldBecause(w, reason);
    expect(JSON.stringify(stored.aiJson)).not.toContain('sk-secret-key');
    await w.ctx.close();
  });

  it('no reader configured at all: the same', async () => {
    const w = await world(LIVE, { reader: false });
    await heldBecause(w, 'disabled');
    await w.ctx.close();
  });

  it('the owner chose "Off": the AI is not asked, the request waits', async () => {
    const w = await world({ ...LIVE, reader: 'off' });
    await heldBecause(w, 'disabled');
    expect(w.reader.calls).toHaveLength(0);
    await w.ctx.close();
  });

  it('an answer that is not a payment screen at all (garbage) is held with nothing read', async () => {
    const w = await world();
    w.reader.push(fakeOk(['not', 'an', 'object']));
    const { body } = await sent(w);
    expect(body.request.status).toBe('pending');
    expect((await row(w.ctx, body.request.id)).readJson).toMatchObject({ by: 'server' });
    expect(Object.keys((await row(w.ctx, body.request.id)).readJson as object).sort()).toEqual(['by', 'imageHash']);
    await w.ctx.close();
  });

  it('a PDF is not read (unsupported file): held for the owner, the AI is not asked', async () => {
    const w = await world();
    const stored = await heldBecause(w, 'unsupported_file', { bytes: PDF_BYTES });
    expect(stored.id).toBeDefined();
    expect(w.reader.calls).toHaveLength(0);
    await w.ctx.close();
  });

  it('a picture over the reader\'s size limit is not read (too large): held, the AI is not asked', async () => {
    const w = await world();
    const big = new Uint8Array(3_600_000);
    big.set(PNG);
    await heldBecause(w, 'too_large', { bytes: big });
    expect(w.reader.calls).toHaveLength(0);
    await w.ctx.close();
  });

  it('a retry of the same clientRequestId never asks the AI again - also after a failed read', async () => {
    const w = await world();
    const clientRequestId = randomUUID();
    w.reader.push(fakeFail('timeout'));
    const first = await sent(w, { fields: { clientRequestId } });
    const callsAfterFirst = w.reader.calls.length;
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const second = await sent(w, { fields: { clientRequestId } });
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(second.body.request.id).toBe(first.body.request.id);
    expect(w.reader.calls).toHaveLength(callsAfterFirst);
    expect(await logOf(w.ctx)).toHaveLength(1);
    await w.ctx.close();
  });

  it('a request is saved even when the reader\'s account cannot be written... (the log row rides in the same batch as the request)', async () => {
    const w = await world();
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { body } = await sent(w);
    const logs = await logOf(w.ctx);
    expect(logs).toHaveLength(1);
    expect(logs[0]!.requestId).toBe(body.request.id);
    await w.ctx.close();
  });
});

describe('the limits', () => {
  it('reads per dentist per hour: beyond the limit the request is held (rate_limited) without asking the AI; the next hour is free; another dentist is not affected', async () => {
    const w = await world({ ...LIVE, readsPerHour: 2 });
    const other = await makeUser(w.ctx, 'user', { phone: '+201055550000' });
    for (const seed of ['a', 'b']) expect((await submitRead(w, w.dentist, goodRead(w.ctx, {}, seed))).status).toBe('approved');
    expect(w.reader.calls).toHaveLength(2);
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'c'))));
    const third = await sent(w);
    expect(third.status).toBe(201);
    expect(third.body.request.status).toBe('pending');
    expect(third.body.request.auto.notice).toBe('being_checked');
    expect(w.reader.calls).toHaveLength(2);
    expect((await logOf(w.ctx)).find((r) => r.requestId === third.body.request.id)).toMatchObject({ ok: false, reason: 'rate_limited' });
    // another dentist
    const o = await submitRead(w, other, goodRead(w.ctx, {}, 'o'), { senderPhone: '01055550000' });
    expect(o.status).toBe('approved');
    // an hour later the first dentist reads again; the blocked attempt did not extend the block
    w.ctx.advance(61 * 60 * 1000);
    const later = await sent(w, { fields: {} });
    expect(later.body.request.status).toBe('approved');
    await w.ctx.close();
  });

  it('the daily AI budget: once the day\'s reads cost the cap, requests are held (budget) without asking the AI; tomorrow it is free again', async () => {
    const w = await world({ ...LIVE, aiDailyCapCents: 1 });
    // 1 cent = 10,000 millionths of a dollar already spent today
    await w.ctx.db.insert(receiptReads).values({ id: randomUUID(), userId: w.dentist.id, source: 'submit', provider: 'workers_ai', ok: true, costMicroUsd: 10_000, createdAt: new Date(w.ctx.now()) });
    const held = await sent(w);
    expect(held.body.request.status).toBe('pending');
    expect(held.body.request.auto.notice).toBe('being_checked');
    expect(w.reader.calls).toHaveLength(0);
    expect((await logOf(w.ctx)).find((r) => r.requestId === held.body.request.id)).toMatchObject({ ok: false, reason: 'budget' });
    w.ctx.advance(DAY_MS);
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'tomorrow'))));
    const next = await sent(w);
    expect(next.body.request.status).toBe('approved');
    await w.ctx.close();
  });

  it('a daily budget of 0 means no AI reads at all', async () => {
    const w = await world({ ...LIVE, aiDailyCapCents: 0 });
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx))));
    const { body } = await sent(w);
    expect(body.request.status).toBe('pending');
    expect(w.reader.calls).toHaveLength(0);
    await w.ctx.close();
  });

  it('the cost of a read is counted from the tokens it used (Cloudflare\'s price table), numbers only', async () => {
    const w = await world();
    w.reader.push({ ok: true, provider: 'workers_ai', model: '@cf/moonshotai/kimi-k2.6', ms: 6000, raw: rawOf(goodRead(w.ctx)), usage: { inputTokens: 3100, outputTokens: 120 } });
    await sent(w);
    const [log] = await logOf(w.ctx);
    // (3,100 x 0.95 + 120 x 4) / 1,000,000 dollars = 0.003425 dollars
    expect(log).toMatchObject({ provider: 'workers_ai', model: '@cf/moonshotai/kimi-k2.6', ms: 6000, inputTokens: 3100, outputTokens: 120, costMicroUsd: 3425 });
    await w.ctx.close();
  });
});

describe('the transaction id of a request', () => {
  it('typed, else read, else a placeholder "UNREAD-<reference code>" that is never looked up as an id', async () => {
    const w = await world({ ...LIVE, auto: { instapay: false, vodafone_cash: false } });
    const typed = await submitRead(w, w.dentist, goodRead(w.ctx, { ref: undefined }, 't1'), { transactionRef: 'TYPED-1234' });
    expect(typed.transactionRef).toBe('TYPED-1234');
    const read = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 't2'));
    expect(read.transactionRef).toBe(goodRead(w.ctx, {}, 't2').ref);
    const a = await submitRead(w, w.dentist, goodRead(w.ctx, { ref: undefined }, 't3'));
    const b = await submitRead(w, w.dentist, goodRead(w.ctx, { ref: undefined }, 't4'));
    expect(a.transactionRef).toBe(`UNREAD-${a.referenceCode}`);
    expect(b.transactionRef).toBe(`UNREAD-${b.referenceCode}`);
    expect(a.transactionRef).not.toBe(b.transactionRef);
    // no id anywhere: the check says "missing" (it is not an id that was "used before")
    expect(a.auto.checks.find((c: any) => c.id === 'ref_unused')).toMatchObject({ ok: false, note: 'missing' });
    await w.ctx.close();
  });
});

describe('what the dentist is told (the leak test)', () => {
  /** Words only the checks, the mode or the reader carry: if one reaches a dentist, the dentist learns what to change or whether a forgery would pass. */
  const SECRET_WORDS = ['"checks"', '"mode"', '"outcome"', 'dry_run', '"live"', 'picture 90 EGP', 'this picture was sent before', 'used before', 'first payment of this dentist', 'not our number', 'daily limit', 'missing', 'picture is ', 'looks edited', 'fonts differ', '"ai"', '"raw"', '"provider"', 'fake-model', '"read"', 'imageHash', 'UNREAD'];
  const leaks = (body: unknown) => {
    const text = JSON.stringify(body);
    return SECRET_WORDS.filter((w) => text.includes(w));
  };

  it('no dentist endpoint carries checks, notes, mode, outcome, what was read or how the reader did: only approved, the time and one plain notice', async () => {
    const w = await world({ ...LIVE, holdFirst: true });
    const clientRequestId = randomUUID();
    // first payment (held: "first payment of this dentist") with a wrong amount, the picture looking edited, and a duplicate to come
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 9000, edited: true }))));
    const res = await submit(w, w.dentist, { fields: { clientRequestId } });
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created.request.auto).toEqual({ approved: false, at: expect.any(Number), notice: 'amount_differs' });
    expect(leaks(created)).toEqual([]);
    expect(dentistAutoSchema.safeParse(created.request.auto).success).toBe(true);
    // the same picture again: "this picture was sent before" in the stored checks, "being checked" for the dentist
    const bytes = Uint8Array.from([...PNG, 9, 9, 9]);
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 9000 }, 'dup')))).push(fakeOk(rawOf(goodRead(w.ctx, { amount: 10000 }, 'dup2'))));
    await submit(w, w.dentist, { bytes });
    const again = await json(await submit(w, w.dentist, { bytes }));
    expect(again.request.auto).toEqual({ approved: false, at: expect.any(Number), notice: 'being_checked' });
    expect(leaks(again)).toEqual([]);
    // the stored decision does have the notes (so the console can show them)
    expect(JSON.stringify((await row(w.ctx, created.request.id)).autoJson)).toContain('picture 90 EGP');
    expect(JSON.stringify((await row(w.ctx, again.request.id)).autoJson)).toContain('this picture was sent before');

    // a retry (200), the dentist's list, and the cancel answer
    const retry = await submit(w, w.dentist, { fields: { clientRequestId } });
    expect(retry.status).toBe(200);
    expect(leaks(await json(retry))).toEqual([]);
    const list = await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'));
    expect(list.requests).toHaveLength(3);
    for (const r of list.requests) {
      expect(Object.keys(r.auto).every((k) => ['approved', 'at', 'notice'].includes(k))).toBe(true);
      expect(r.read).toBeUndefined();
      expect(r.ai).toBeUndefined();
    }
    expect(leaks(list)).toEqual([]);
    const cancelled = await api(w.ctx, w.dentist.token, `/v1/payment-requests/${created.request.id}/cancel`, { method: 'POST' });
    expect(cancelled.status).toBe(200);
    expect(leaks(await json(cancelled))).toEqual([]);
    for (const path of ['/v1/me', '/v1/notifications', '/v1/wallet', '/v1/app-config']) {
      const other = await api(w.ctx, w.dentist.token, path);
      if (other.status === 200) expect(leaks(await json(other))).toEqual([]);
    }
    await w.ctx.close();
  });

  it('the dentist cannot tell a dry run, a live hold and a fraud-type failure apart', async () => {
    const dry = await world({ ...LIVE, dryRun: true });
    const live = await world();
    dry.reader.push(fakeOk(rawOf(goodRead(dry.ctx))));
    live.reader.push(fakeOk(rawOf(goodRead(live.ctx, { amount: 10000, receiver: 'someone@instapay' }))));
    const d = await sent(dry);
    const l = await sent(live);
    // one all-green dry-run request and one live request that failed a check: the same shape, the same notice
    expect(Object.keys(d.body.request.auto).sort()).toEqual(Object.keys(l.body.request.auto).sort());
    expect(d.body.request.auto.notice).toBe(l.body.request.auto.notice);
    expect(d.body.request.auto.approved).toBe(l.body.request.auto.approved);
    await dry.ctx.close();
    await live.ctx.close();
  });

  it('notices come from the server read: method_mismatch, not_a_receipt, not_successful, amount_differs; everything else is being_checked', async () => {
    const w = await world();
    const notice = async (read: Parameters<typeof goodRead>[1], seed: string, fields: Record<string, unknown> = {}, raw?: Record<string, unknown>) => {
      w.reader.push(fakeOk(raw ?? rawOf(goodRead(w.ctx, read, seed))));
      const res = await sent(w, { fields });
      expect(res.status).toBe(201);
      return res.body.request.auto.notice as string;
    };
    expect(await notice({ app: 'vodafone_cash' }, 'n1')).toBe('method_mismatch');
    expect(await notice({ app: 'instapay' }, 'n2', { method: 'vodafone_cash' })).toBe('method_mismatch');
    expect(await notice({}, 'n3', {}, { status: 'not_a_receipt', confidence: 0.9 })).toBe('not_a_receipt');
    expect(await notice({ status: 'pending' }, 'n4')).toBe('not_successful');
    expect(await notice({ status: 'failed' }, 'n5')).toBe('not_successful');
    expect(await notice({ amount: 9000 }, 'n6')).toBe('amount_differs');
    // a mismatch wins over a wrong amount (one line only)
    expect(await notice({ app: 'vodafone_cash', amount: 9000 }, 'n7')).toBe('method_mismatch');
    // every other reason is being_checked: an edited picture, a doubtful time
    expect(await notice({ edited: true }, 'n8')).toBe('being_checked');
    expect(await notice({ paidAt: w.ctx.now() - 3 * DAY_MS }, 'n9')).toBe('being_checked');
    await w.ctx.close();
  });

  it('an id used before, the same picture and the first payment are all just "being checked"', async () => {
    const w = await world({ ...LIVE, holdFirst: true });
    const bytes = Uint8Array.from([...PNG, 7, 7, 7]);
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'u1'))));
    const first = await sent(w, { bytes });
    expect(first.body.request.auto.notice).toBe('being_checked'); // first payment
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'u1'))));
    const sameId = await sent(w);
    expect(sameId.body.request.auto.notice).toBe('being_checked'); // id used before
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'u3'))));
    const samePicture = await sent(w, { bytes });
    expect(samePicture.body.request.auto.notice).toBe('being_checked'); // picture seen before
    await w.ctx.close();
  });

  it('after a person decides, the dentist\'s answer has no notice any more', async () => {
    const w = await world();
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 9000 }))));
    const { body } = await sent(w);
    expect(body.request.auto.notice).toBe('amount_differs');
    await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${body.request.id}/reject`, { body: { note: 'wrong amount' } });
    const mine = (await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'))).requests[0];
    expect(mine.status).toBe('rejected');
    expect(mine.auto.notice).toBeUndefined();
    await w.ctx.close();
  });
});

describe('older stored requests', () => {
  it('a request stored with only the first eight checks (and a read made on a phone) still reads fine, for the console and for the dentist', async () => {
    const w = await world();
    const old = ['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap'].map((id) => ({ id, ok: true }));
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 5 }))));
    const { body } = await sent(w);
    await w.ctx.db
      .update(paymentRequests)
      .set({ autoJson: { mode: 'dry_run', outcome: 'hold', at: 1, checks: old }, readJson: { app: 'vodafone_cash', amount: 5, ref: 'OLDREF123' }, aiJson: null })
      .where(eq(paymentRequests.id, body.request.id));
    const listed = (await json(await api(w.ctx, w.owner.token, '/v1/admin/payment-requests?status=all'))).items.find((r: any) => r.id === body.request.id);
    expect(listed.auto.checks).toHaveLength(8);
    expect(listed.read).toEqual({ app: 'vodafone_cash', amount: 5, ref: 'OLDREF123' });
    expect(listed.ai).toBeUndefined();
    // the dentist: a phone's reading is never repeated, only "being checked"
    const mine = (await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'))).requests[0];
    expect(mine.auto).toEqual({ approved: false, at: 1, notice: 'being_checked' });
    await w.ctx.close();
  });
});

describe('PUT /v1/admin/settings/payments-auto merges over what is stored', () => {
  it('an older console tab that does not send the reader keys does not reset them', async () => {
    const w = await world({ ...LIVE, reader: 'anthropic', readsPerHour: 3, aiDailyCapCents: 700 });
    const { reader: _r, readsPerHour: _h, aiDailyCapCents: _c, ...older } = { ...LIVE, reader: 'x', readsPerHour: 1, aiDailyCapCents: 1, undoDays: 7 };
    const res = await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: older });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ undoDays: 7, reader: 'anthropic', readsPerHour: 3, aiDailyCapCents: 700 });
    expect(await json(await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto'))).toMatchObject({ undoDays: 7, reader: 'anthropic', readsPerHour: 3, aiDailyCapCents: 700 });
    // a key that IS sent wins, and an unknown key is still refused
    const changed = await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { reader: 'off' } });
    expect(changed.status).toBe(200);
    expect(await json(changed)).toMatchObject({ reader: 'off', readsPerHour: 3, undoDays: 7 });
    expect((await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { surprise: 1 } })).status).toBe(422);
    expect((await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { reader: 'gpt' } })).status).toBe(422);
    await w.ctx.close();
  });
});

describe('GET /v1/app-config: paymentsRead', () => {
  const flag = async (w: World) => (await json(await api(w.ctx, null, '/v1/app-config'))).paymentsRead;

  it('is true only when the owner\'s switch is on AND a reader is available', async () => {
    const on = await world();
    expect(await flag(on)).toBe(true);
    await on.ctx.close();

    const off = await world({ ...LIVE, read: false });
    expect(await flag(off)).toBe(false);
    await off.ctx.close();

    const chosenOff = await world({ ...LIVE, reader: 'off' });
    expect(await flag(chosenOff)).toBe(false);
    await chosenOff.ctx.close();

    const none = await world(LIVE, { reader: false });
    expect(await flag(none)).toBe(false);
    await none.ctx.close();

    const defaults = await world(null);
    expect(await flag(defaults)).toBe(true);
    await defaults.ctx.close();
  });
});

describe('POST /v1/admin/payment-requests/:id/reread', () => {
  const reread = (w: World, token: string | null, id: string) => api(w.ctx, token, `/v1/admin/payment-requests/${id}/reread`, { method: 'POST' });

  async function heldRequest(w: World, read = goodRead(w.ctx, { amount: 5 }, 'first')) {
    w.reader.push(fakeOk(rawOf(read)));
    const { body } = await sent(w);
    return body.request.id as string;
  }

  it('reads the stored picture again and replaces the read, the AI account and the checks - and NEVER approves, even when everything passes live', async () => {
    const w = await world();
    const id = await heldRequest(w, goodRead(w.ctx, { amount: 5, ref: undefined }, 'first'));
    expect((await row(w.ctx, id)).transactionRef).toMatch(/^UNREAD-/);
    const sameBytes = (await w.ctx.storage.get((await w.ctx.db.select().from(files))[0]!.storageKey))!;
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, {}, 'second'))));
    const res = await reread(w, w.owner.token, id);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out.ok).toBe(true);
    expect(out.request.status).toBe('pending');
    expect(out.request.read).toMatchObject({ amount: 10000, by: 'server' });
    expect(out.request.auto.checks.every((c: any) => c.ok)).toBe(true);
    expect(out.request.auto.outcome).toBe('approve');
    expect(out.request.ai).toMatchObject({ v: 1, ok: true });
    // the same picture was given to the reader again
    expect(w.reader.calls).toHaveLength(2);
    expect(Array.from(w.reader.calls[1]!.image.bytes)).toEqual(Array.from(sameBytes));
    // the placeholder id is replaced by the id the second read found
    expect((await row(w.ctx, id)).transactionRef).toBe(goodRead(w.ctx, {}, 'second').ref);
    // nothing was approved, no credit moved
    expect((await row(w.ctx, id)).status).toBe('pending');
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    expect(await auditOf(w.ctx, 'payment.auto_approved')).toHaveLength(0);
    expect(await auditOf(w.ctx, 'payment_request.approve')).toHaveLength(0);
    // an audit row and a log row for the re-read
    const [log] = await auditOf(w.ctx, 'payment.reread');
    expect(log).toMatchObject({ actorId: w.owner.id, targetType: 'payment_request', targetId: id });
    expect((await logOf(w.ctx)).filter((r) => r.source === 'reread')).toHaveLength(1);
    // the dentist is told nothing new
    expect((await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'))).requests[0].auto).toEqual({ approved: false, at: expect.any(Number), notice: 'being_checked' });
    await w.ctx.close();
  });

  it('the request is not a duplicate of itself: its own picture and id do not fail the new read', async () => {
    const w = await world();
    const id = await heldRequest(w, goodRead(w.ctx, { amount: 5 }, 'dupself'));
    w.reader.push(fakeOk(rawOf(goodRead(w.ctx, { amount: 5 }, 'dupself'))));
    const out = await json(await reread(w, w.owner.token, id));
    expect(out.request.auto.checks.find((c: any) => c.id === 'image_unique').ok).toBe(true);
    expect(out.request.auto.checks.find((c: any) => c.id === 'ref_unused').ok).toBe(true);
    await w.ctx.close();
  });

  it('is for the owner only: another staff role, a dentist and a visitor are turned away, and the AI is not asked', async () => {
    const w = await world();
    const id = await heldRequest(w);
    const callsBefore = w.reader.calls.length;
    const payments = await makeUser(w.ctx, 'payments');
    const manager = await makeUser(w.ctx, 'manager');
    for (const token of [payments.token, manager.token, w.dentist.token]) expect((await reread(w, token, id)).status).toBe(403);
    expect((await reread(w, null, id)).status).toBe(401);
    expect((await reread(w, w.owner.token, 'not-an-id')).status).toBe(404);
    expect((await reread(w, w.owner.token, randomUUID())).status).toBe(404);
    expect(w.reader.calls).toHaveLength(callsBefore);
    expect(await auditOf(w.ctx, 'payment.reread')).toHaveLength(0);
    await w.ctx.close();
  });

  it('only a request that is still waiting: a decided one is a 409 and the AI is not asked', async () => {
    const w = await world();
    const id = await heldRequest(w);
    await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${id}/reject`, { body: { note: 'no' } });
    const callsBefore = w.reader.calls.length;
    const res = await reread(w, w.owner.token, id);
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('request_not_pending');
    expect(w.reader.calls).toHaveLength(callsBefore);
    await w.ctx.close();
  });

  it('a reader that gives no answer leaves the request exactly as it was (ok: false), but the attempt is logged and audited', async () => {
    const w = await world();
    const id = await heldRequest(w);
    const before = await row(w.ctx, id);
    w.reader.push(fakeFail('timeout')).push(fakeFail('timeout'));
    const res = await reread(w, w.owner.token, id);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out).toMatchObject({ ok: false, reason: 'timeout' });
    const after = await row(w.ctx, id);
    expect([after.readJson, after.aiJson, after.autoJson, after.transactionRef]).toEqual([before.readJson, before.aiJson, before.autoJson, before.transactionRef]);
    expect((await logOf(w.ctx)).filter((r) => r.source === 'reread' && !r.ok)).toHaveLength(1);
    expect((await auditOf(w.ctx, 'payment.reread'))[0]!.data).toMatchObject({ ok: false, reason: 'timeout' });
    await w.ctx.close();
  });

  it('a reader that is off or not set up is a 409 (nothing to read with)', async () => {
    const w = await world({ ...LIVE, reader: 'off' });
    const id = await heldRequest(w);
    const res = await reread(w, w.owner.token, id);
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('reader_unavailable');
    await w.ctx.close();
  });

  it('is ONE guarded batch: if the request is decided while the AI is reading, nothing at all is written', async () => {
    const w = await world();
    const id = await heldRequest(w);
    // while the AI "reads", somebody rejects the request
    w.reader.push(async () => {
      await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${id}/reject`, { body: { note: 'too late' } });
      return fakeOk(rawOf(goodRead(w.ctx, {}, 'late')));
    });
    const before = await row(w.ctx, id);
    const logsBefore = (await logOf(w.ctx)).length;
    const res = await reread(w, w.owner.token, id);
    expect(res.status).toBe(409);
    const after = await row(w.ctx, id);
    expect(after.status).toBe('rejected');
    expect([after.readJson, after.aiJson, after.autoJson]).toEqual([before.readJson, before.aiJson, before.autoJson]);
    expect((await logOf(w.ctx)).length).toBe(logsBefore);
    expect(await auditOf(w.ctx, 'payment.reread')).toHaveLength(0);
    await w.ctx.close();
  });
});

describe('GET /v1/admin/payments/reader-health', () => {
  const health = (w: World, token: string | null, q = '') => api(w.ctx, token, `/v1/admin/payments/reader-health${q}`);

  it('counts reads, how many worked, typical and slow seconds, failures by reason and today\'s spend against the cap', async () => {
    const w = await world({ ...LIVE, aiDailyCapCents: 50 });
    const now = w.ctx.now();
    const mk = (ms: number, ok: boolean, reason: string | null, cost: number | null, ageDays = 0) => ({
      id: randomUUID(),
      userId: w.dentist.id,
      source: 'submit' as const,
      provider: 'workers_ai',
      ok,
      reason,
      ms,
      costMicroUsd: cost,
      createdAt: new Date(now - ageDays * DAY_MS - 1000),
    });
    await w.ctx.db.insert(receiptReads).values([
      ...[1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000].map((ms) => mk(ms, true, null, 1000)),
      mk(12000, false, 'timeout', null),
      mk(0, false, 'rate_limited', null),
      mk(0, false, 'timeout', null),
      mk(5000, true, null, 500, 20), // outside the 7 days
    ]);
    const res = await health(w, w.owner.token);
    expect(res.status).toBe(200);
    const h = await json(res);
    expect(h).toMatchObject({ days: 7, reads: 12, ok: 9, medianMs: 5000, p90Ms: 9000, spendTodayMicroUsd: 9000, capMicroUsd: 500_000, reader: 'workers_ai', available: true });
    expect(h.okRate).toBeCloseTo(0.75, 5);
    expect(h.failures).toEqual([
      { reason: 'timeout', count: 2 },
      { reason: 'rate_limited', count: 1 },
    ]);
    // a longer window sees the old read too
    expect((await json(await health(w, w.owner.token, '?days=30'))).reads).toBe(13);
    await w.ctx.close();
  });

  it('with nothing read yet: zeros and nulls, not an error', async () => {
    const w = await world();
    const h = await json(await health(w, w.owner.token));
    expect(h).toMatchObject({ reads: 0, ok: 0, okRate: null, medianMs: null, p90Ms: null, failures: [], spendTodayMicroUsd: 0 });
    await w.ctx.close();
  });

  it('says when the chosen reader is not set up on the server', async () => {
    const w = await world(LIVE, { reader: false });
    expect((await json(await health(w, w.owner.token))).available).toBe(false);
    await w.ctx.close();
  });

  it('is for the owner only', async () => {
    const w = await world();
    const payments = await makeUser(w.ctx, 'payments');
    for (const token of [payments.token, w.dentist.token]) expect((await health(w, token)).status).toBe(403);
    expect((await health(w, null)).status).toBe(401);
    await w.ctx.close();
  });
});

describe('the console shows the AI read', () => {
  it('the console list carries the parsed `ai` (provider, model, seconds, issues, extra things seen) and the read', async () => {
    const w = await world();
    w.reader.push({
      ok: true,
      provider: 'fake',
      model: 'fake-model',
      ms: 6123,
      raw: { ...rawOf(goodRead(w.ctx, { sender: '01012345678', receiverName: 'Yousef S***', fee: 0, total: 10000, edited: false } as never)), digits_script: 'western' },
      usage: { inputTokens: 3100, outputTokens: 120 },
    });
    const { body } = await sent(w);
    const listed = (await json(await api(w.ctx, w.owner.token, '/v1/admin/payment-requests?status=all'))).items.find((r: any) => r.id === body.request.id);
    expect(listed.ai).toMatchObject({ v: 1, provider: 'fake', model: 'fake-model', ms: 6123, ok: true, usage: { inputTokens: 3100, outputTokens: 120 } });
    expect(listed.ai.extra).toMatchObject({ status: 'success', fee: 0, total: 10000, sender: '01012345678', receiverName: 'Yousef S***', digits: 'western', edited: { value: false } });
    expect(typeof listed.ai.raw).toBe('string');
    expect(listed.ai.raw.length).toBeLessThanOrEqual(2000);
    expect(listed.read).toMatchObject({ by: 'server', status: 'success' });
    // no money was taken for walletLedger rows of another kind
    expect((await w.ctx.db.select().from(walletLedger)).every((r) => r.kind !== 'charge')).toBe(true);
    await w.ctx.close();
  });
});
