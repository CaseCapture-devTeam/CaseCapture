import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { ReceiptRead } from '@casecapture/shared';
import { paymentRequests } from '../db/schema.js';
import { FakeReceiptReader, fakeOk } from '../services/receiptReader/fake.js';
import type { TestContext } from './helpers.js';
import { createTestContext } from './helpers.js';
import { api, json, makeUser, type TestUser } from './adminHelpers.js';

/**
 * Helpers for the tests of "the AI reads the payment screenshot on our server". Nothing here calls a real AI: a scripted reader (services/receiptReader/fake.ts)
 * answers with the raw JSON a model would send, and the server's own `normalizeAiRead` turns it into the facts it judges.
 */

export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
export const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
export const PHONE = '+201012345678';
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Everything on, live, nothing held for being new: the settings most tests start from. */
export const LIVE = { read: true, auto: { instapay: true, vodafone_cash: true }, dryRun: false, holdFirst: false, holdAbove: 50000, dailyCap: 100000, undoDays: 3, recentHours: 24 };

/** "2026-10-13T15:02": the Cairo wall-clock time of an instant, in the form the model is asked to answer with. */
export function cairoLocal(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const g = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

/** The raw JSON a model would answer with for a screenshot that says `read` (the inverse of `normalizeAiRead`, for the fields tests use). */
export function rawOf(read: ReceiptRead & { sender?: string; receiverName?: string; fee?: number; total?: number }): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  if (read.status) raw.status = read.status;
  if (read.app) raw.app = read.app === 'unknown' ? 'other' : read.app;
  if (read.amount !== undefined) {
    raw.amount = read.amount / 100;
    raw.amount_text = String(read.amount / 100);
    raw.currency = 'EGP';
  }
  if (read.fee !== undefined) raw.fee = read.fee / 100;
  if (read.total !== undefined) raw.total = read.total / 100;
  if (read.ref) raw.reference = read.ref;
  if (read.receiver) raw.receiver = read.receiver;
  if (read.sender) raw.sender = read.sender;
  if (read.receiverName) raw.receiver_name_masked = read.receiverName;
  if (read.paidAt) raw.paid_at = cairoLocal(read.paidAt);
  if (read.confidence !== undefined) raw.confidence = read.confidence;
  if (read.edited !== undefined) raw.looks_edited = { value: read.edited, reason: read.edited ? 'fonts differ' : null };
  return raw;
}

export const goodRead = (ctx: TestContext, extra: Partial<ReceiptRead> = {}, seed = 'pic-1'): ReceiptRead => ({
  app: 'instapay',
  status: 'success',
  amount: 10000,
  ref: `REF${hashOf(seed).slice(0, 8).toUpperCase()}`,
  receiver: 'casecapture@instapay',
  paidAt: ctx.now() - 60 * 1000,
  confidence: 0.92,
  ...extra,
});

export interface World {
  ctx: TestContext;
  owner: TestUser;
  dentist: TestUser;
  reader: FakeReceiptReader;
}

export async function world(settings: Record<string, unknown> | null = LIVE, opts: { reader?: boolean } = {}): Promise<World> {
  const reader = new FakeReceiptReader();
  const ctx = await createTestContext(opts.reader === false ? {} : { receiptReader: reader });
  const owner = await makeUser(ctx, 'owner');
  const dentist = await makeUser(ctx, 'user', { phone: PHONE });
  if (settings) {
    const res = await api(ctx, owner.token, '/v1/admin/settings/payments-auto', { method: 'PUT', body: settings });
    if (res.status !== 200) throw new Error(`settings ${res.status}`);
  }
  return { ctx, owner, dentist, reader };
}

export interface Fields {
  [key: string]: unknown;
}

/** POST /v1/payment-requests as the app does it: text fields and the picture as `receipt`. `clientRead` is what an OLD app would send as `read` (the server must ignore it). */
export async function submit(w: World, user: TestUser, opts: { fields?: Fields; bytes?: Uint8Array; clientRead?: unknown; mime?: string } = {}) {
  const form = new FormData();
  const fields: Fields = { kind: 'topup', topupAmount: '10000', method: 'instapay', senderPhone: '01012345678', clientRequestId: randomUUID(), ...opts.fields };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
  if (opts.clientRead !== undefined) form.append('read', typeof opts.clientRead === 'string' ? opts.clientRead : JSON.stringify(opts.clientRead));
  // Every screenshot is its own picture: the same bytes twice IS the same picture (the server fingerprints them).
  const bytes = opts.bytes ?? Uint8Array.from([...PNG, ...randomUUID().split('').map((c) => c.charCodeAt(0))]);
  form.append('receipt', new File([bytes as Uint8Array<ArrayBuffer>], 'receipt.png', opts.mime ? { type: opts.mime } : undefined));
  return w.ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${user.token}` }, body: form });
}

export const row = async (ctx: TestContext, id: string) => (await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, id)))[0]!;

/**
 * The AI "reads" `read` off the picture, the request is sent, and the answer comes back as the CONSOLE sees it: the dentist's own answer has no checks, no mode and
 * no read (see 'what the dentist is told'), but most tests are about what the checks said, so `auto` and `read` are filled in from what the server stored.
 */
export async function submitRead(w: World, user: TestUser, read: ReceiptRead | Record<string, unknown>, fields: Fields = {}, bytes?: Uint8Array) {
  w.reader.push(fakeOk(rawOf(read as ReceiptRead)));
  const res = await submit(w, user, { fields, bytes });
  if (res.status !== 201) throw new Error(`submit failed ${res.status} ${await res.text()}`);
  const request = (await json(res)).request as any;
  const stored = await row(w.ctx, request.id);
  return { ...request, auto: stored.autoJson ?? undefined, read: stored.readJson ?? undefined };
}
