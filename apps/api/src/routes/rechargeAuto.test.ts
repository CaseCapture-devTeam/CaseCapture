import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AUTO_CHECKS, receiptReadSchema, type ReceiptRead } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { api, json, makeUser, type TestUser } from '../test/adminHelpers.js';
import { adminAuditLog, bonusCredits, notifications, paymentRequests, quotaLedger, subscriptions, users, walletLedger } from '../db/schema.js';
import { DAY_MS } from '../lib/billingMath.js';
import { UNDO_REVERSED_NOTE, UNDO_USED_NOTE } from '../services/rechargeUndo.js';
import { syncBalanceStmt } from '../services/quota.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
const PHONE = '+201012345678';

/** Everything on, live, nothing held for being new: the settings most tests start from. */
const LIVE = { read: true, auto: { instapay: true, vodafone_cash: true }, dryRun: false, holdFirst: false, holdAbove: 50000, dailyCap: 100000, undoDays: 3, recentHours: 24 };

interface World {
  ctx: TestContext;
  owner: TestUser;
  dentist: TestUser;
}

async function world(settings: Record<string, unknown> | null = LIVE): Promise<World> {
  const ctx = await createTestContext();
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user', { phone: PHONE });
  if (settings) expect((await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: settings })).status).toBe(200);
  return { ctx, owner, dentist };
}

const goodRead = (ctx: TestContext, extra: Partial<ReceiptRead> = {}, seed = 'pic-1'): ReceiptRead => ({
  app: 'instapay',
  amount: 10000,
  ref: `REF${hashOf(seed).slice(0, 8).toUpperCase()}`,
  receiver: 'casecapture@instapay',
  paidAt: ctx.now() - 60 * 1000,
  confidence: 0.92,
  imageHash: hashOf(seed),
  ...extra,
});

interface Fields {
  [key: string]: unknown;
}

/** POST /v1/payment-requests as the app does it: text fields, `read` as JSON, the picture as `receipt`. */
async function submit(w: World, user: TestUser, opts: { read?: unknown; fields?: Fields; bytes?: Uint8Array } = {}) {
  const form = new FormData();
  const fields: Fields = { kind: 'topup', topupAmount: '10000', method: 'instapay', senderPhone: '01012345678', clientRequestId: randomUUID(), ...opts.fields };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
  if (opts.read !== undefined) form.append('read', typeof opts.read === 'string' ? opts.read : JSON.stringify(opts.read));
  // Every screenshot is its own picture: the same bytes twice IS the same picture (the server fingerprints them).
  const bytes = opts.bytes ?? Uint8Array.from([...PNG, ...randomUUID().split('').map((c) => c.charCodeAt(0))]);
  form.append('receipt', new File([bytes as Uint8Array<ArrayBuffer>], 'receipt.png'));
  return w.ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { Authorization: `Bearer ${user.token}` }, body: form });
}

/**
 * The request as the dentist is answered, EXCEPT that `auto.checks` is filled in from what the server stored: the dentist's own answer never carries the checks
 * (see 'what the dentist is told' below), but most of these tests are about what the checks said. Use `submit` for the dentist's raw answer.
 */
async function submitRead(w: World, user: TestUser, read: unknown, fields: Fields = {}, bytes?: Uint8Array) {
  const res = await submit(w, user, { read, fields, bytes });
  if (res.status !== 201) throw new Error(`submit failed ${res.status} ${await res.text()}`);
  const request = (await json(res)).request as any;
  if (!request.auto) return request;
  return { ...request, auto: { ...request.auto, checks: ((await row(w.ctx, request.id)).autoJson as { checks: unknown[] }).checks } };
}

const row = async (ctx: TestContext, id: string) => (await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, id)))[0]!;
const balanceOf = async (ctx: TestContext, userId: string) => (await ctx.db.select({ b: users.walletBalance }).from(users).where(eq(users.id, userId)))[0]!.b;
const auditOf = async (ctx: TestContext, action: string) => ctx.db.select().from(adminAuditLog).where(eq(adminAuditLog.action, action));
const noticesOf = async (ctx: TestContext, userId: string, type: string) => (await ctx.db.select().from(notifications).where(eq(notifications.userId, userId))).filter((n) => n.type === type);

describe('GET/PUT /v1/admin/settings/payments-auto', () => {
  it('shows the shipped defaults to the owner (nothing automatic, dry run)', async () => {
    const w = await world(null);
    const res = await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto');
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ read: true, auto: { instapay: false, vodafone_cash: false }, dryRun: true, holdFirst: true, holdAbove: 50000, dailyCap: 100000, undoDays: 3, recentHours: 24 });
    await w.ctx.close();
  });

  it('saves what the owner sends, answers with it, and writes before -> after to the audit log', async () => {
    const w = await world(null);
    const body = { ...LIVE, undoDays: 7, holdAbove: null, auto: { instapay: true, vodafone_cash: false } };
    const res = await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual(body);
    expect(await json(await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto'))).toEqual(body);
    const [log] = await auditOf(w.ctx, 'settings.update');
    expect(log).toMatchObject({ targetType: 'settings', targetId: 'payments_auto', actorId: w.owner.id });
    expect((log!.before as any).undoDays).toBe(3);
    expect((log!.after as any).undoDays).toBe(7);
    await w.ctx.close();
  });

  it('refuses odd values and unknown keys with a 422, and saves nothing', async () => {
    const w = await world(null);
    for (const bad of [{ ...LIVE, undoDays: 2 }, { ...LIVE, holdAbove: 0 }, { ...LIVE, dailyCap: -1 }, { ...LIVE, recentHours: 500 }, { ...LIVE, secret: true }, { ...LIVE, auto: { instapay: 'yes' } }]) {
      expect((await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: bad })).status).toBe(422);
    }
    expect((await json(await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto'))).dryRun).toBe(true);
    expect(await auditOf(w.ctx, 'settings.update')).toHaveLength(0);
    await w.ctx.close();
  });

  it('is for the owner only: another staff role, a dentist and a visitor are all turned away', async () => {
    const w = await world(null);
    const payments = await makeUser(w.ctx, 'payments');
    const manager = await makeUser(w.ctx, 'manager');
    for (const token of [payments.token, manager.token, w.dentist.token, null]) {
      const read = await api(w.ctx, token, '/v1/admin/settings/payments-auto');
      const write = await api(w.ctx, token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: LIVE });
      expect([read.status, write.status]).toEqual(token === null ? [401, 401] : [403, 403]);
    }
    expect(await auditOf(w.ctx, 'settings.update')).toHaveLength(0);
    await w.ctx.close();
  });
});

describe('POST /v1/payment-requests without a read (typing still works)', () => {
  it('saves a typed request exactly as before: no read, no decision, the id as typed', async () => {
    const w = await world();
    const req = await json(await submit(w, w.dentist, { fields: { transactionRef: 'TX-1001' } }));
    expect(req.request).toMatchObject({ status: 'pending', transactionRef: 'TX-1001' });
    expect('read' in req.request).toBe(false);
    expect('auto' in req.request).toBe(false);
    const stored = await row(w.ctx, req.request.id);
    expect(stored.readJson).toBeNull();
    expect(stored.autoJson).toBeNull();
    expect(stored.autoApprovedAt).toBeNull();
    // the server fingerprints the picture it received, so a later read of the same picture is caught
    expect(stored.imageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    await w.ctx.close();
  });

  it('needs the id typed or read: neither is a 422, and so is a read that is not JSON or breaks the contract', async () => {
    const w = await world();
    const none = await submit(w, w.dentist, {});
    expect(none.status).toBe(422);
    expect((await json(none)).error.fields).toContainEqual({ path: 'transactionRef', code: 'transaction_ref_invalid' });
    for (const read of ['{not json', JSON.stringify({ ref: 'AB' }), JSON.stringify({ ref: 'ABCD1234', amount: -5 }), JSON.stringify({ ref: 'ABCD1234', imageHash: 'xyz' }), JSON.stringify({ ref: 'ABCD1234', confidence: 2 })]) {
      expect((await submit(w, w.dentist, { read })).status).toBe(422);
    }
    expect((await w.ctx.db.select().from(paymentRequests)).length).toBe(0);
    await w.ctx.close();
  });

  it('still needs the picture when a read is sent', async () => {
    const w = await world();
    const form = new FormData();
    for (const [k, v] of Object.entries({ kind: 'topup', topupAmount: '10000', method: 'instapay', senderPhone: '01012345678', clientRequestId: randomUUID() })) form.append(k, v);
    form.append('read', JSON.stringify(goodRead(w.ctx)));
    const res = await w.ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { Authorization: `Bearer ${w.dentist.token}` }, body: form });
    expect(res.status).toBe(422);
    expect((await json(res)).error.fields).toContainEqual({ path: 'receipt', code: 'receipt_required' });
    await w.ctx.close();
  });
});

describe('POST /v1/payment-requests with a read', () => {
  it('takes the transaction id from the picture when none is typed, and a typed one wins', async () => {
    const w = await world({ ...LIVE, auto: { instapay: false, vodafone_cash: false } });
    const read = goodRead(w.ctx);
    const readOnly = await submitRead(w, w.dentist, read);
    expect(readOnly.transactionRef).toBe(read.ref);
    const typed = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'pic-2'), { transactionRef: 'MY-OWN-ID' });
    expect(typed.transactionRef).toBe('MY-OWN-ID');
    await w.ctx.close();
  });

  it('stores only the contract fields of the read (privacy: nothing else ever reaches the database or an answer)', async () => {
    const w = await world();
    const read = { ...goodRead(w.ctx), rawText: 'Dr Ahmed 01099998888 paid 100', patientName: 'Sara', extra: { a: 1 } };
    const req = await submitRead(w, w.dentist, read);
    const stored = await row(w.ctx, req.id);
    expect(Object.keys(stored.readJson as object).sort()).toEqual(['amount', 'app', 'confidence', 'imageHash', 'paidAt', 'receiver', 'ref'].sort());
    expect(receiptReadSchema.strict().safeParse(stored.readJson).success).toBe(true);
    expect(JSON.stringify(stored)).not.toContain('Sara');
    expect(JSON.stringify(req)).not.toContain('Sara');
    expect(JSON.stringify(await auditOf(w.ctx, 'payment.auto_approved'))).not.toContain('Ahmed');
    const listed = JSON.stringify(await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests')));
    expect(listed).not.toContain('rawText');
    await w.ctx.close();
  });

  it('DRY RUN: the request waits for a person, and the answer says what the system WOULD have done', async () => {
    const w = await world({ ...LIVE, dryRun: true });
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(req.status).toBe('pending');
    expect(req.auto).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
    expect(req.auto.checks.map((c: any) => c.id)).toEqual([...AUTO_CHECKS]);
    expect(req.read).toMatchObject({ amount: 10000, app: 'instapay' });
    expect(req.autoApprovedAt).toBeUndefined();
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    expect((await row(w.ctx, req.id)).autoJson).toMatchObject({ mode: 'dry_run', outcome: 'approve' });
    expect(await auditOf(w.ctx, 'payment.auto_approved')).toHaveLength(0);
    // the owner is told, like for any request waiting for him
    expect(await noticesOf(w.ctx, w.owner.id, 'payment_request_submitted')).toHaveLength(1);
    // and a dry-run "would hold" is labelled too
    const held = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 5 }, 'pic-2'));
    expect(held.auto).toMatchObject({ mode: 'dry_run', outcome: 'hold' });
    expect(held.auto.checks.find((c: any) => c.id === 'amount').ok).toBe(false);
    await w.ctx.close();
  });

  it('LIVE: every check passes, so it is approved at once - credits, audit row, notice, undo window', async () => {
    const w = await world();
    const before = w.ctx.now();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(req.status).toBe('approved');
    expect(req.auto).toMatchObject({ mode: 'live', outcome: 'approve' });
    expect(req.auto.checks.every((c: any) => c.ok)).toBe(true);
    expect(Date.parse(req.autoApprovedAt) - before).toBeLessThan(50);
    // 100 EGP paid + the 10 EGP tier bonus
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000);
    expect(req.topupBonus).toBe(1000);

    const stored = await row(w.ctx, req.id);
    expect(stored.status).toBe('approved');
    expect(stored.decidedBy).toBeNull();
    expect(stored.undoUntil!.getTime() - stored.autoApprovedAt!.getTime()).toBe(3 * DAY_MS);

    const [log] = await auditOf(w.ctx, 'payment.auto_approved');
    expect(log).toMatchObject({ actorId: null, targetType: 'payment_request', targetId: req.id });
    expect(log!.data).toMatchObject({ auto: true, mode: 'live', userId: w.dentist.id, amount: 10000 });
    expect(await auditOf(w.ctx, 'payment_request.approve')).toHaveLength(0);

    expect(await noticesOf(w.ctx, w.dentist.id, 'payment_approved')).toHaveLength(1);
    // nobody is asked to decide something that is already decided
    expect(await noticesOf(w.ctx, w.owner.id, 'payment_request_submitted')).toHaveLength(0);
    // the dentist is told by e-mail, like for a person's approval
    expect(w.ctx.mailer.lastTo(w.dentist.email)).toBeDefined();
    // the dentist's own list shows it, without the undo window (that is for the console)
    const mine = (await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'))).requests[0];
    expect(mine).toMatchObject({ status: 'approved', autoApprovedAt: req.autoApprovedAt });
    expect(mine.undoUntil).toBeUndefined();
    await w.ctx.close();
  });

  it('LIVE: the owner\'s undo window is as long as he set it', async () => {
    const w = await world({ ...LIVE, undoDays: 1 });
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    const stored = await row(w.ctx, req.id);
    expect(stored.undoUntil!.getTime() - stored.autoApprovedAt!.getTime()).toBe(DAY_MS);
    await w.ctx.close();
  });

  it('LIVE: a check that fails holds the request for a person, with the reasons', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 9000 }));
    expect(req.status).toBe('pending');
    expect(req.auto).toMatchObject({ mode: 'live', outcome: 'hold' });
    expect(req.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['amount']);
    expect(req.auto.checks.find((c: any) => c.id === 'amount').note).toBe('picture 90 EGP, request 100 EGP');
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    expect(await auditOf(w.ctx, 'payment.auto_approved')).toHaveLength(0);
    expect(await noticesOf(w.ctx, w.owner.id, 'payment_request_submitted')).toHaveLength(1);
    // a person can still approve it the usual way
    expect((await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${req.id}/approve`, { method: 'POST' })).status).toBe(200);
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000);
    await w.ctx.close();
  });

  it('a method that is switched off is never approved by the system, even live and all green', async () => {
    const w = await world({ ...LIVE, auto: { instapay: false, vodafone_cash: true } });
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(req.status).toBe('pending');
    expect(req.auto).toMatchObject({ mode: 'off', outcome: 'hold' });
    expect(req.auto.checks.every((c: any) => c.ok)).toBe(true);
    // the other method, with its own number
    const vf = await submitRead(w, w.dentist, goodRead(w.ctx, { app: 'vodafone_cash', receiver: '01000000000' }, 'pic-vf'), { method: 'vodafone_cash' });
    expect(vf.status).toBe('approved');
    await w.ctx.close();
  });

  it('the first payment of a new dentist is held; after one approved payment the next one goes through', async () => {
    const w = await world({ ...LIVE, holdFirst: true });
    const first = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'first'));
    expect(first.status).toBe('pending');
    expect(first.auto.checks.find((c: any) => c.id === 'history')).toMatchObject({ ok: false, note: 'first payment of this dentist' });
    expect((await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${first.id}/approve`, { method: 'POST' })).status).toBe(200);
    const second = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'second'));
    expect(second.status).toBe('approved');
    await w.ctx.close();
  });

  it('holds an amount above the owner\'s limit and stops at the daily total', async () => {
    const w = await world({ ...LIVE, holdAbove: 30000, dailyCap: 50000 });
    const big = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 40000 }, 'big'), { topupAmount: '40000' });
    expect(big.status).toBe('pending');
    expect(big.auto.checks.find((c: any) => c.id === 'cap').note).toBe('above 300 EGP');
    const a = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 25000 }, 'a'), { topupAmount: '25000' });
    expect(a.status).toBe('approved');
    const b = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 25000 }, 'b'), { topupAmount: '25000' });
    expect(b.status).toBe('approved');
    const c = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 10000 }, 'c'));
    expect(c.status).toBe('pending');
    expect(c.auto.checks.find((x: any) => x.id === 'cap').note).toBe('daily limit of 500 EGP reached');
    // another dentist has their own total
    const other = await makeUser(w.ctx, 'user', { phone: '+201055550000' });
    const o = await submitRead(w, other, goodRead(w.ctx, { amount: 25000 }, 'o'), { topupAmount: '25000', senderPhone: '01055550000' });
    expect(o.status).toBe('approved');
    // and tomorrow the day starts again
    w.ctx.advance(DAY_MS);
    const d = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'd'));
    expect(d.status).toBe('approved');
    await w.ctx.close();
  });

  it('holds a payment sent from a phone that is not the account\'s', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx), { senderPhone: '01055550000' });
    expect(req.status).toBe('pending');
    expect(req.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['sender']);
    await w.ctx.close();
  });

  it('holds a receipt that is old or paid to somebody else', async () => {
    const w = await world();
    const old = await submitRead(w, w.dentist, goodRead(w.ctx, { paidAt: w.ctx.now() - 3 * DAY_MS }, 'old'));
    expect(old.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['recent']);
    const other = await submitRead(w, w.dentist, goodRead(w.ctx, { receiver: 'someone@instapay' }, 'other'));
    expect(other.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['receiver']);
    await w.ctx.close();
  });

  it('a read with fields missing holds the request and says "missing" on exactly those checks', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, { ref: 'ONLYTHEID1' });
    expect(req.status).toBe('pending');
    const missing = req.auto.checks.filter((c: any) => c.note === 'missing').map((c: any) => c.id);
    expect(missing).toEqual(['amount', 'receiver', 'image_unique', 'recent']);
    expect(req.auto.checks.every((c: any) => (missing.includes(c.id) ? c.ok === false : true))).toBe(true);
    await w.ctx.close();
  });

  it('a transaction id used before (by anybody, pending or approved) holds the new request - across dentists', async () => {
    const w = await world();
    const other = await makeUser(w.ctx, 'user', { phone: '+201055550000' });
    // the first dentist's request is held (amount wrong) but pending: its id is taken
    const read = goodRead(w.ctx, { amount: 1 }, 'p1');
    const first = await submitRead(w, w.dentist, read);
    expect(first.status).toBe('pending');
    const second = await submitRead(w, other, goodRead(w.ctx, { ref: read.ref }, 'p2'), { senderPhone: '01055550000' });
    expect(second.status).toBe('pending');
    expect(second.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['ref_unused']);
    // typing the id by hand finds the same duplicate
    const typed = await submitRead(w, other, goodRead(w.ctx, { ref: 'BRANDNEW99' }, 'p3'), { senderPhone: '01055550000', transactionRef: read.ref });
    expect(typed.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['ref_unused']);
    // a REJECTED request frees its id
    for (const id of [first.id, second.id, typed.id]) await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${id}/reject`, { body: { note: 'wrong amount' } });
    const again = await submitRead(w, other, goodRead(w.ctx, { ref: read.ref }, 'p4'), { senderPhone: '01055550000' });
    expect(again.status).toBe('approved');
    await w.ctx.close();
  });

  it('the same picture sent twice (by anybody) holds the second request', async () => {
    const w = await world();
    const other = await makeUser(w.ctx, 'user', { phone: '+201055550000' });
    const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    const pic1 = Uint8Array.from([...PNG, 1, 1, 1]);
    const pic2 = Uint8Array.from([...PNG, 2, 2, 2]);
    const a = await submitRead(w, w.dentist, goodRead(w.ctx, { imageHash: sha(pic1) }, 'first'), {}, pic1);
    expect(a.status).toBe('approved');
    // the phone says it is the picture we saw before (its fingerprint), though the bytes it sent are new
    const claimed = await submitRead(w, other, goodRead(w.ctx, { imageHash: sha(pic1) }, 'claimed'), { senderPhone: '01055550000' }, pic2);
    expect(claimed.status).toBe('pending');
    expect(claimed.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['image_unique']);
    // the very same bytes with another fingerprint claimed: the fingerprint WE work out from the bytes gives it away
    const lied = await submitRead(w, other, goodRead(w.ctx, { imageHash: sha(Uint8Array.from([9])) }, 'lied'), { senderPhone: '01055550000' }, pic1);
    expect(lied.status).toBe('pending');
    expect(lied.auto.checks.filter((c: any) => !c.ok).map((c: any) => c.id)).toEqual(['image_unique']);
    // a picture nobody sent before goes through
    const fresh = await submitRead(w, other, goodRead(w.ctx, { imageHash: sha(Uint8Array.from([5])) }, 'fresh'), { senderPhone: '01055550000' }, Uint8Array.from([...PNG, 5]));
    expect(fresh.status).toBe('approved');
    await w.ctx.close();
  });

  it('two dentists sending the same receipt at the same moment: only one is approved, the other waits (no error)', async () => {
    const w = await world();
    const other = await makeUser(w.ctx, 'user', { phone: '+201055550000' });
    const read = goodRead(w.ctx, {}, 'race');
    const [a, b] = await Promise.all([submit(w, w.dentist, { read }), submit(w, other, { read, fields: { senderPhone: '01055550000' } })]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const statuses = [(await json(a)).request.status, (await json(b)).request.status].sort();
    expect(statuses).toEqual(['approved', 'pending']);
    expect((await w.ctx.db.select().from(walletLedger)).filter((r) => r.kind === 'topup')).toHaveLength(1);
    await w.ctx.close();
  });

  it('a repeated submission (same clientRequestId) returns the first answer and approves nothing twice', async () => {
    const w = await world();
    const clientRequestId = randomUUID();
    const read = goodRead(w.ctx);
    const first = await submit(w, w.dentist, { read, fields: { clientRequestId } });
    const second = await submit(w, w.dentist, { read, fields: { clientRequestId } });
    expect([first.status, second.status]).toEqual([201, 200]);
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000);
    expect(await auditOf(w.ctx, 'payment.auto_approved')).toHaveLength(1);
    await w.ctx.close();
  });

  it('switching reading off: what the phone read is neither stored nor judged, and the request waits as a typed one', async () => {
    const w = await world({ ...LIVE, read: false });
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(req.status).toBe('pending');
    expect(req.read).toBeUndefined();
    expect(req.auto).toBeUndefined();
    expect(req.transactionRef).toBe(goodRead(w.ctx).ref);
    expect((await row(w.ctx, req.id)).readJson).toBeNull();
    await w.ctx.close();
  });

  it('with the owner\'s defaults (nothing switched on) a read is stored and labelled as a dry run, never approved', async () => {
    const w = await world(null);
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(req.status).toBe('pending');
    expect(req.auto).toMatchObject({ mode: 'dry_run' });
    await w.ctx.close();
  });

  it('approves a PLAN payment at once too (the same money rules as a person\'s approval)', async () => {
    const w = await world();
    const read = goodRead(w.ctx, { amount: 30000 }, 'plan');
    const req = await submitRead(w, w.dentist, read, { kind: 'plan', planCode: 'basic', billing: 'monthly', topupAmount: undefined });
    expect(req.status).toBe('approved');
    const subs = await w.ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, w.dentist.id));
    expect(subs).toHaveLength(1);
    expect(subs[0]).toMatchObject({ status: 'active', sourceRequestId: req.id, pricePaid: 30000 });
    await w.ctx.close();
  });
});

describe('GET /v1/admin/payment-requests?auto=', () => {
  it('lists what the system approved, what it held live, and what a dry run labelled - with the undo window for the owner', async () => {
    const w = await world();
    const approved = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'x1'));
    const held = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 1 }, 'x2'));
    const manual = (await json(await submit(w, w.dentist, { fields: { transactionRef: 'MANUAL-1' } }))).request;
    await api(w.ctx, w.owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: { ...LIVE, dryRun: true } });
    const dry = await submitRead(w, w.dentist, goodRead(w.ctx, {}, 'x3'));

    const list = async (q: string) => (await json(await api(w.ctx, w.owner.token, `/v1/admin/payment-requests?${q}`))).items as any[];
    const a = await list('auto=approved');
    expect(a.map((r) => r.id)).toEqual([approved.id]);
    expect(a[0].status).toBe('approved');
    expect(a[0].auto.outcome).toBe('approve');
    expect(a[0].autoApprovedAt).toBe(approved.autoApprovedAt);
    expect(new Date(a[0].undoUntil).getTime() - new Date(a[0].autoApprovedAt).getTime()).toBe(3 * DAY_MS);
    expect((await list('auto=held')).map((r) => r.id)).toEqual([held.id]);
    expect((await list('auto=dry')).map((r) => r.id)).toEqual([dry.id]);
    // the plain list (pending) still has the dry-run and the held one and the typed one, with their labels
    const pending = await list('');
    expect(pending.map((r) => r.id).sort()).toEqual([held.id, manual.id, dry.id].sort());
    expect(pending.find((r) => r.id === dry.id).auto.mode).toBe('dry_run');
    expect((await api(w.ctx, w.owner.token, '/v1/admin/payment-requests?auto=nope')).status).toBe(422);
    await w.ctx.close();
  });
});

describe('POST /v1/admin/requests/:id/undo-auto', () => {
  const undo = (w: World, token: string | null, id: string) => api(w.ctx, token, `/v1/admin/requests/${id}/undo-auto`, { method: 'POST' });

  it('takes the credits back when they are still unused: balance, status, note, audit row, notice', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000);
    w.ctx.advance(60 * 60 * 1000);
    const res = await undo(w, w.owner.token, req.id);
    expect(res.status).toBe(200);
    const body = (await json(res)).request;
    expect(body).toMatchObject({ id: req.id, status: 'rejected', adminNote: UNDO_REVERSED_NOTE });
    expect(body.undoUntil).toBeUndefined();
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(0);
    const ledger = await w.ctx.db.select().from(walletLedger).where(eq(walletLedger.userId, w.dentist.id));
    expect(ledger.reduce((s, r) => s + r.amount, 0)).toBe(0);
    expect(ledger.find((r) => r.kind === 'adjustment')).toMatchObject({ amount: -11000, paymentRequestId: req.id });
    const [log] = await auditOf(w.ctx, 'payment.auto_undone');
    expect(log).toMatchObject({ actorId: w.owner.id, targetId: req.id, before: { status: 'approved' }, after: { status: 'rejected' } });
    expect(log!.data).toMatchObject({ reversed: true, userId: w.dentist.id });
    expect((await noticesOf(w.ctx, w.dentist.id, 'payment_rejected'))[0]!.data).toMatchObject({ note: UNDO_REVERSED_NOTE });
    // it is not in the automatic list as approved any more, and a second undo is refused
    expect((await undo(w, w.owner.token, req.id)).status).toBe(409);
    await w.ctx.close();
  });

  it('leaves the credits and marks the request when they were already used', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    w.ctx.advance(60 * 60 * 1000);
    // the dentist spent some of it
    await w.ctx.db.insert(walletLedger).values({ userId: w.dentist.id, kind: 'charge', amount: -500, caseRef: 'case-1', cycle: 1, createdAt: new Date(w.ctx.now()) });
    await syncBalanceStmt(w.ctx.db, w.dentist.id);
    const res = await undo(w, w.owner.token, req.id);
    expect(res.status).toBe(200);
    expect((await json(res)).request).toMatchObject({ status: 'rejected', adminNote: UNDO_USED_NOTE });
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(10500);
    expect((await w.ctx.db.select().from(walletLedger)).some((r) => r.kind === 'adjustment')).toBe(false);
    const [log] = await auditOf(w.ctx, 'payment.auto_undone');
    expect(log!.data).toMatchObject({ reversed: false, note: UNDO_USED_NOTE });
    await w.ctx.close();
  });

  it('is refused after the window, for a person\'s approval, for a pending request and for strangers', async () => {
    const w = await world();
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    const held = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 1 }, 'h'));
    const manual = await submit(w, w.dentist, { fields: { transactionRef: 'M-1' } });
    const manualId = (await json(manual)).request.id as string;
    await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${manualId}/approve`, { method: 'POST' });

    const notOwner = await makeUser(w.ctx, 'support');
    expect((await undo(w, notOwner.token, req.id)).status).toBe(403);
    expect((await undo(w, w.dentist.token, req.id)).status).toBe(403);
    expect((await undo(w, null, req.id)).status).toBe(401);
    expect((await undo(w, w.owner.token, manualId)).status).toBe(409);
    expect((await undo(w, w.owner.token, held.id)).status).toBe(409);
    expect((await undo(w, w.owner.token, randomUUID())).status).toBe(404);
    expect((await undo(w, w.owner.token, 'not-an-id')).status).toBe(404);

    w.ctx.advance(3 * DAY_MS + 1000);
    const late = await undo(w, w.owner.token, req.id);
    expect(late.status).toBe(409);
    expect((await json(late)).error.code).toBe('undo_window_over');
    expect(await balanceOf(w.ctx, w.dentist.id)).toBe(11000 + 11000);
    expect(await auditOf(w.ctx, 'payment.auto_undone')).toHaveLength(0);
    await w.ctx.close();
  });

  it('a role with the approve permission (payments) may undo; the same handler answers under the payment-requests path', async () => {
    const w = await world();
    const payments = await makeUser(w.ctx, 'payments');
    const req = await submitRead(w, w.dentist, goodRead(w.ctx));
    const res = await api(w.ctx, payments.token, `/v1/admin/payment-requests/${req.id}/undo-auto`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect((await auditOf(w.ctx, 'payment.auto_undone'))[0]!.actorId).toBe(payments.id);
    await w.ctx.close();
  });

  it('takes a pack back when no bonus case was used, and keeps it when one was', async () => {
    const w = await world();
    const pack = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 10000 }, 'pack-1'), { kind: 'pack', packCode: 'plus5', method: 'instapay', topupAmount: undefined });
    expect(pack.status).toBe('approved');
    expect(await w.ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, w.dentist.id))).toHaveLength(1);
    expect((await json(await undo(w, w.owner.token, pack.id))).request.adminNote).toBe(UNDO_REVERSED_NOTE);
    expect(await w.ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, w.dentist.id))).toHaveLength(0);

    const used = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 10000 }, 'pack-2'), { kind: 'pack', packCode: 'plus5', topupAmount: undefined });
    expect(used.status).toBe('approved');
    w.ctx.advance(1000);
    await w.ctx.db.insert(quotaLedger).values({ userId: w.dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'bonus', countedAt: new Date(w.ctx.now()) });
    expect((await json(await undo(w, w.owner.token, used.id))).request.adminNote).toBe(UNDO_USED_NOTE);
    expect(await w.ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, w.dentist.id))).toHaveLength(1);
    await w.ctx.close();
  });

  it('ends a plan nobody has used yet, and keeps one whose cases are being used', async () => {
    const w = await world();
    const plan = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 30000 }, 'plan-1'), { kind: 'plan', planCode: 'basic', billing: 'monthly', topupAmount: undefined });
    expect(plan.status).toBe('approved');
    w.ctx.advance(1000);
    expect((await json(await undo(w, w.owner.token, plan.id))).request.adminNote).toBe(UNDO_REVERSED_NOTE);
    expect((await w.ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, w.dentist.id)))[0]).toMatchObject({ status: 'cancelled', endedReason: 'admin_cancelled' });

    const again = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 30000 }, 'plan-2'), { kind: 'plan', planCode: 'basic', billing: 'monthly', topupAmount: undefined });
    expect(again.status).toBe('approved');
    w.ctx.advance(1000);
    await w.ctx.db.insert(quotaLedger).values({ userId: w.dentist.id, caseUuid: randomUUID(), eventId: randomUUID(), source: 'plan', countedAt: new Date(w.ctx.now()) });
    expect((await json(await undo(w, w.owner.token, again.id))).request.adminNote).toBe(UNDO_USED_NOTE);
    const live = (await w.ctx.db.select().from(subscriptions).where(eq(subscriptions.sourceRequestId, again.id)))[0]!;
    expect(live.status).toBe('active');
    await w.ctx.close();
  });
});

describe('what the dentist is told about the automatic decision', () => {
  /** Words that only the checks carry: if any of them reaches a dentist, the dentist learns what to change. */
  const NOTE_WORDS = ['picture 90 EGP', 'this picture was sent before', 'this transaction id was used before', 'first payment of this dentist', 'not our number or name', 'above ', 'daily limit', 'missing'];
  const leaks = (body: unknown) => {
    const text = JSON.stringify(body);
    return [...(text.includes('"checks"') ? ['"checks"'] : []), ...NOTE_WORDS.filter((w) => text.includes(w))];
  };

  it('no dentist endpoint carries the checks or their notes: the answer has only the mode, the outcome and the time', async () => {
    const w = await world({ ...LIVE, holdFirst: true });
    const clientRequestId = randomUUID();
    // first payment -> held ("first payment of this dentist"), and the amount is off -> a note with numbers in it
    const res = await submit(w, w.dentist, { read: goodRead(w.ctx, { amount: 9000 }), fields: { clientRequestId } });
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created.request.auto).toEqual({ mode: 'live', outcome: 'hold', at: expect.any(Number) });
    expect(leaks(created)).toEqual([]);
    // the same picture sent again -> "this picture was sent before" in the stored checks
    const again = await submit(w, w.dentist, { read: goodRead(w.ctx, { amount: 9000 }), fields: { clientRequestId: randomUUID() } });
    const dup = await json(again);
    expect(dup.request.auto).toEqual({ mode: 'live', outcome: 'hold', at: expect.any(Number) });
    expect(leaks(dup)).toEqual([]);
    // the stored decision does have the notes (so the console can show them)
    expect(JSON.stringify((await row(w.ctx, created.request.id)).autoJson)).toContain('picture 90 EGP');

    // a retry of the same submission (200), the dentist's list, and the cancel answer
    const retry = await submit(w, w.dentist, { read: goodRead(w.ctx, { amount: 9000 }), fields: { clientRequestId } });
    expect(retry.status).toBe(200);
    expect(leaks(await json(retry))).toEqual([]);
    const list = await json(await api(w.ctx, w.dentist.token, '/v1/payment-requests'));
    expect(list.requests).toHaveLength(2);
    expect(list.requests.every((r: any) => Object.keys(r.auto).sort().join() === 'at,mode,outcome')).toBe(true);
    expect(leaks(list)).toEqual([]);
    const cancelled = await api(w.ctx, w.dentist.token, `/v1/payment-requests/${created.request.id}/cancel`, { method: 'POST' });
    expect(cancelled.status).toBe(200);
    const cancelledBody = await json(cancelled);
    expect(cancelledBody.request.auto).toEqual({ mode: 'live', outcome: 'hold', at: expect.any(Number) });
    expect(leaks(cancelledBody)).toEqual([]);
    // nothing else the dentist reads embeds the requests
    for (const path of ['/v1/me', '/v1/notifications', '/v1/wallet']) {
      const other = await api(w.ctx, w.dentist.token, path);
      if (other.status === 200) expect(leaks(await json(other))).toEqual([]);
    }
    await w.ctx.close();
  });

  it('the console still gets every check with its note', async () => {
    const w = await world({ ...LIVE, holdFirst: true });
    const sent = await submitRead(w, w.dentist, goodRead(w.ctx, { amount: 9000 }));
    const listed = (await json(await api(w.ctx, w.owner.token, '/v1/admin/payment-requests?status=all'))).items.find((r: any) => r.id === sent.id);
    expect(listed.auto.checks).toHaveLength(AUTO_CHECKS.length);
    expect(listed.auto.checks.find((c: any) => c.id === 'amount').note).toBe('picture 90 EGP, request 100 EGP');
    expect(listed.auto.checks.find((c: any) => c.id === 'history').note).toBe('first payment of this dentist');
    // and the answer to the owner's own decision (approve) carries them too
    const approved = await json(await api(w.ctx, w.owner.token, `/v1/admin/payment-requests/${sent.id}/approve`, { method: 'POST' }));
    expect(approved.request?.auto?.checks ?? approved.auto?.checks).toHaveLength(AUTO_CHECKS.length);
    await w.ctx.close();
  });
});
