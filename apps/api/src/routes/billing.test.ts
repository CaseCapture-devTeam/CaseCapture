import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { verifyLicence } from '@casecapture/shared';
import { ADMIN_EMAIL, createTestContext, type TestContext } from '../test/helpers.js';
import { adminAuditLog, bonusCredits, notifications, paymentRequests, plans, quotaLedger, subscriptions } from '../db/schema.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';
import { REFERENCE_CODE_RE } from '../lib/referenceCode.js';

type Marked = { marked: number };
type Listed = { notifications: unknown[]; unreadCount: number };

const DOCTOR = { name: 'Dr Mona Ali', phone: '01012345678', email: 'mona@example.com', password: 'goodpass1' };

async function register(ctx: TestContext, overrides: Partial<typeof DOCTOR> = {}) {
  const res = await ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
    body: JSON.stringify({ ...DOCTOR, ...overrides }),
  });
  const body = (await res.json()) as any;
  return { token: body.accessToken as string, userId: body.user.id as string };
}

async function registerAdmin(ctx: TestContext) {
  const res = await ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Owner', phone: '01099999999', email: ADMIN_EMAIL, password: 'goodpass1' }),
  });
  const body = (await res.json()) as any;
  const verifyMail = ctx.mailer.lastTo(ADMIN_EMAIL)!;
  const verifyToken = new URL(verifyMail.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
  await ctx.app.request('/v1/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CC-Auth': '1' }, body: JSON.stringify({ token: verifyToken }) });
  return { token: body.accessToken as string, userId: body.user.id as string };
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2];

interface Upload {
  bytes: Uint8Array;
  name?: string;
}
const upload = (bytes: number[] | Uint8Array, name = 'receipt.png'): Upload => ({ bytes: Uint8Array.from(bytes), name });

function planFields(planCode = 'basic', billing = 'monthly', extra: Record<string, string> = {}) {
  return { kind: 'plan', planCode, billing, method: 'instapay', senderPhone: '01011112222', transactionRef: 'TX-1001', clientRequestId: randomUUID(), ...extra };
}
function packFields(packCode = 'plus5', extra: Record<string, string> = {}) {
  return { kind: 'pack', packCode, method: 'vodafone_cash', senderPhone: '01011112222', transactionRef: 'TX-2002', clientRequestId: randomUUID(), ...extra };
}

function submit(ctx: TestContext, token: string | null, fields: Record<string, string>, file: Upload | null = upload(PNG)) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append('receipt', new File([file.bytes as Uint8Array<ArrayBuffer>], file.name ?? 'receipt.png'));
  return ctx.app.request('/v1/payment-requests', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
}

function api(ctx: TestContext, token: string, path: string, init: { method?: string; body?: unknown } = {}) {
  return ctx.app.request(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(path.startsWith('/v1/auth') ? { 'X-CC-Auth': '1' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

async function submitOk(ctx: TestContext, token: string, fields: Record<string, string>, file?: Upload) {
  const res = await submit(ctx, token, fields, file);
  expect(res.status).toBe(201);
  return ((await res.json()) as any).request as any;
}

async function approve(ctx: TestContext, adminToken: string, id: string) {
  return api(ctx, adminToken, `/v1/admin/payment-requests/${id}/approve`, { method: 'POST' });
}

async function licenceOf(ctx: TestContext, token: string) {
  const res = await api(ctx, token, '/v1/licence');
  return verifyLicence(((await res.json()) as any).licence, ctx.config.LICENCE_PUBLIC_JWK!);
}

async function overview(ctx: TestContext, token: string) {
  return (await (await api(ctx, token, '/v1/subscription')).json()) as any;
}

/** Register a dentist + the admin, with a Basic-monthly request already approved at the current fake time. */
async function withBasicMonthly(ctx: TestContext) {
  const doc = await register(ctx);
  const admin = await registerAdmin(ctx);
  const req = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
  expect((await approve(ctx, admin.token, req.id)).status).toBe(200);
  return { doc, admin, req };
}

describe('GET /v1/plans', () => {
  it('is public and lists the seeded plans, pack, payment instructions and currency', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/plans');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.currency).toBe('EGP');
    expect(body.plans.map((p: any) => p.code)).toEqual(['basic', 'pro']);
    expect(body.plans[0]).toMatchObject({
      code: 'basic',
      name: { en: 'Basic', ar: 'الأساسية' },
      priceMonthly: 30000,
      priceYearly: 300000,
      casesPerMonth: 20,
      badge: null,
      features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false },
    });
    expect(body.plans[1]).toMatchObject({ code: 'pro', casesPerMonth: null, badge: 'popular', priceMonthly: 60000, priceYearly: 600000 });
    expect(body.packs).toEqual([{ code: 'plus5', name: { en: '+5 cases', ar: '+5 حالات' }, cases: 5, price: 10000 }]);
    expect(body.payment.instapay.ipa).toBe('casecapture@instapay');
    expect(body.payment.vodafone_cash.number).toBe('+201000000000');
    await ctx.close();
  });

  it('hides inactive plans', async () => {
    const ctx = await createTestContext();
    await ctx.db.update(plans).set({ active: false }).where(eq(plans.code, 'basic'));
    const body = (await (await ctx.app.request('/v1/plans')).json()) as any;
    expect(body.plans.map((p: any) => p.code)).toEqual(['pro']);
    await ctx.close();
  });
});

describe('POST /v1/payment-requests: validation and receipts', () => {
  it('requires a login', async () => {
    const ctx = await createTestContext();
    expect((await submit(ctx, null, planFields())).status).toBe(401);
    await ctx.close();
  });

  it('rejects a request without a receipt (422)', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await submit(ctx, token, planFields(), null);
    expect(res.status).toBe(422);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('validation_failed');
    expect(body.error.fields).toContainEqual({ path: 'receipt', code: 'receipt_required' });
    await ctx.close();
  });

  it('rejects a non-multipart request (415)', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await api(ctx, token, '/v1/payment-requests', { body: planFields() });
    expect(res.status).toBe(415);
    await ctx.close();
  });

  it('reports every invalid text field by code', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await submit(ctx, token, planFields('basic', 'monthly', { method: 'card', senderPhone: '12', transactionRef: '<b>' }));
    expect(res.status).toBe(422);
    const codes = ((await res.json()) as any).error.fields.map((f: any) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['method_invalid', 'phone_invalid', 'transaction_ref_invalid']));
    await ctx.close();
  });

  it('accepts a PDF (by its %PDF- bytes) even when it is named .jpg', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const pdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const request = await submitOk(ctx, token, planFields(), { bytes: pdf, name: 'looks-like-a-photo.jpg' });
    expect(request.receiptMime).toBe('application/pdf');
    await ctx.close();
  });

  it('accepts JPEG, PNG and WebP bytes whatever the file name says', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    expect((await submitOk(ctx, token, planFields(), upload(JPEG, 'a.pdf'))).receiptMime).toBe('image/jpeg');
    expect((await submitOk(ctx, token, planFields(), upload(PNG, 'b.jpg'))).receiptMime).toBe('image/png');
    expect((await submitOk(ctx, token, planFields(), upload(WEBP, 'c.png'))).receiptMime).toBe('image/webp');
    await ctx.close();
  });

  it('rejects a fake image (text with a .png name)', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const fake = { bytes: new TextEncoder().encode('<script>alert(1)</script> not an image'), name: 'receipt.png' };
    const res = await submit(ctx, token, planFields(), fake);
    expect(res.status).toBe(422);
    expect(((await res.json()) as any).error.fields).toContainEqual({ path: 'receipt', code: 'receipt_type_invalid' });
    expect(ctx.storage.files.size).toBe(0);
    await ctx.close();
  });

  it('rejects an empty file', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await submit(ctx, token, planFields(), { bytes: new Uint8Array(0), name: 'r.png' });
    expect(res.status).toBe(422);
    await ctx.close();
  });

  it('rejects a receipt over 8 MB (413) but accepts exactly 8 MB', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const big = new Uint8Array(8 * 1024 + 8 * 1024 * 1024);
    big.set(PNG);
    const tooBig = await submit(ctx, token, planFields(), { bytes: big.subarray(0, 8 * 1024 * 1024 + 1), name: 'big.png' });
    expect(tooBig.status).toBe(413);
    expect(((await tooBig.json()) as any).error.code).toBe('receipt_too_large');
    const exact = await submit(ctx, token, planFields(), { bytes: big.subarray(0, 8 * 1024 * 1024), name: 'big.png' });
    expect(exact.status).toBe(201);
    await ctx.close();
  });

  it('refuses a whole request body over 9 MB (413)', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const huge = new Uint8Array(9 * 1024 * 1024 + 1024);
    huge.set(PNG);
    const res = await submit(ctx, token, planFields(), { bytes: huge, name: 'huge.png' });
    expect(res.status).toBe(413);
    await ctx.close();
  });

  it('never trusts a client amount: an amount field is rejected and the stored amount is the plan price', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const cheat = await submit(ctx, token, planFields('basic', 'monthly', { amount: '1' }));
    expect(cheat.status).toBe(422);
    expect(((await cheat.json()) as any).error.fields.map((f: any) => f.code)).toContain('unrecognized_key');

    const request = await submitOk(ctx, token, planFields('pro', 'yearly'));
    expect(request.amount).toBe(600_000);
    expect(request.preview.amount).toBe(600_000);
    const [row] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, request.id));
    expect(row!.amount).toBe(600_000);
    await ctx.close();
  });

  it('rejects an unknown or inactive plan and pack', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await submit(ctx, token, planFields('nope'));
    expect(res.status).toBe(422);
    expect(((await res.json()) as any).error.fields).toContainEqual({ path: 'planCode', code: 'plan_not_found' });
    await ctx.db.update(plans).set({ active: false }).where(eq(plans.code, 'basic'));
    expect((await submit(ctx, token, planFields('basic'))).status).toBe(422);
    const pack = await submit(ctx, token, packFields('nope'));
    expect(((await pack.json()) as any).error.fields).toContainEqual({ path: 'packCode', code: 'pack_not_found' });
    await ctx.close();
  });

  it('creates the request with a reference code, snapshot, preview and a random storage key', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const request = await submitOk(ctx, token, planFields('basic', 'monthly'), upload(PNG, '../../etc/passwd.png'));
    expect(request).toMatchObject({
      kind: 'plan',
      planCode: 'basic',
      planName: { en: 'Basic', ar: 'الأساسية' },
      billing: 'monthly',
      packCode: null,
      amount: 30_000,
      method: 'instapay',
      senderPhone: '+201011112222',
      transactionRef: 'TX-1001',
      status: 'pending',
      adminNote: null,
      receiptMime: 'image/png',
    });
    expect(request.referenceCode).toMatch(REFERENCE_CODE_RE);
    expect(request.receiptUrl).toBe(`/v1/payment-requests/${request.id}/receipt`);
    expect(request.preview).toMatchObject({ kind: 'plan', amount: 30_000, isUpgrade: false, extraDays: 0, scheduled: false });
    // Internal fields never reach the dentist.
    expect(request).not.toHaveProperty('currentPlan');
    expect(request).not.toHaveProperty('decidedBy');
    expect(request).not.toHaveProperty('user');

    const [row] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, request.id));
    expect(row!.userId).toBe(userId);
    expect(row!.currentPlanSnapshot).toEqual({ planId: 'trial', name: 'Free trial', billing: null, endsAt: null, trialRemaining: 3 });
    const keys = [...ctx.storage.files.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[a-f0-9]{48}$/);
    await ctx.close();
  });

  it('rate limits to 10 requests per hour per dentist', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    for (let i = 0; i < 10; i++) expect((await submit(ctx, token, planFields())).status).toBe(201);
    expect((await submit(ctx, token, planFields())).status).toBe(429);
    ctx.advance(61 * 60 * 1000);
    expect((await submit(ctx, token, planFields())).status).toBe(201);
    await ctx.close();
  });
});

describe('POST /v1/payment-requests: idempotent retries (clientRequestId)', () => {
  it('rejects a missing or malformed clientRequestId (422 client_request_id_invalid)', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const { clientRequestId: _drop, ...without } = planFields();
    const missing = await submit(ctx, token, without);
    expect(missing.status).toBe(422);
    expect(((await missing.json()) as any).error.fields).toContainEqual({ path: 'clientRequestId', code: 'client_request_id_invalid' });
    const bad = await submit(ctx, token, planFields('basic', 'monthly', { clientRequestId: 'not-a-uuid' }));
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as any).error.fields).toContainEqual({ path: 'clientRequestId', code: 'client_request_id_invalid' });
    expect(await ctx.db.select().from(paymentRequests)).toHaveLength(0);
    await ctx.close();
  });

  it('the same clientRequestId twice: one row, second answer is 200 with the same request, admin told once, one stored file', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const fields = planFields('pro', 'monthly');
    const first = await submit(ctx, doc.token, fields);
    expect(first.status).toBe(201);
    const a = ((await first.json()) as any).request;
    ctx.advance(60_000);
    // The retry may even carry a different file: it is ignored.
    const second = await submit(ctx, doc.token, fields, upload(JPEG, 'again.jpg'));
    expect(second.status).toBe(200);
    const b = ((await second.json()) as any).request;
    expect(b).toEqual(a);

    expect(await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.userId, doc.userId))).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(1);
    const list = (await (await api(ctx, admin.token, '/v1/notifications')).json()) as any;
    expect(list.notifications.filter((n: any) => n.type === 'payment_request_submitted')).toHaveLength(1);
    expect(ctx.mailer.sent.filter((m) => m.to === ADMIN_EMAIL && m.subject.includes(a.referenceCode))).toHaveLength(1);
    await ctx.close();
  });

  it('two identical submissions at once still create exactly one request and keep one file', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const fields = planFields();
    const [r1, r2] = await Promise.all([submit(ctx, doc.token, fields), submit(ctx, doc.token, fields)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 201]);
    expect(((await r1.json()) as any).request.id).toBe(((await r2.json()) as any).request.id);
    expect(await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.userId, doc.userId))).toHaveLength(1);
    expect(ctx.storage.files.size).toBe(1);
    const list = (await (await api(ctx, admin.token, '/v1/notifications')).json()) as any;
    expect(list.notifications.filter((n: any) => n.type === 'payment_request_submitted')).toHaveLength(1);
    await ctx.close();
  });

  it('different clientRequestIds make separate requests', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const a = await submitOk(ctx, token, planFields());
    const b = await submitOk(ctx, token, planFields());
    expect(a.id).not.toBe(b.id);
    expect(await ctx.db.select().from(paymentRequests)).toHaveLength(2);
    await ctx.close();
  });

  it('the same id from another dentist is a different request (ids are scoped per user)', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const other = await register(ctx, { email: 'other@example.com', phone: '01055555555' });
    const id = randomUUID();
    const a = await submitOk(ctx, doc.token, planFields('basic', 'monthly', { clientRequestId: id }));
    const b = await submitOk(ctx, other.token, planFields('basic', 'monthly', { clientRequestId: id }));
    expect(a.id).not.toBe(b.id);
    await ctx.close();
  });
});

describe('POST /v1/payment-requests/preview', () => {
  it('previews a plan for a trial dentist: full price, starts now, no extra days', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await api(ctx, token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'yearly' } });
    expect(res.status).toBe(200);
    const { preview } = (await res.json()) as any;
    expect(preview).toEqual({
      kind: 'plan',
      amount: 300_000,
      isUpgrade: false,
      extraDays: 0,
      startsAt: new Date(ctx.now()).toISOString(),
      endsAt: new Date(endAfterDays(ctx.now(), 365)).toISOString(),
      scheduled: false,
      renewsNow: false,
      casesLeft: null,
      // A yearly Basic (20 cases a month in this catalogue) is one pool of the whole year's cases, fixed at request time.
      poolCases: 240,
    });
    // The same plan paid monthly has no pool.
    const monthly = ((await (await api(ctx, token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic', billing: 'monthly' } })).json()) as any).preview;
    expect(monthly.poolCases).toBeNull();
    await ctx.close();
  });

  it('previews a pack', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const { preview } = (await (await api(ctx, token, '/v1/payment-requests/preview', { body: { kind: 'pack', packCode: 'plus5' } })).json()) as any;
    expect(preview).toMatchObject({ kind: 'pack', amount: 10_000, startsAt: null, endsAt: null, extraDays: 0 });
    await ctx.close();
  });

  it('shows the extra days before paying: Basic monthly on day 10, upgrading to Pro monthly, is 10 extra days', async () => {
    const ctx = await createTestContext();
    const { doc } = await withBasicMonthly(ctx);
    ctx.advance(10 * DAY_MS);
    const { preview } = (await (await api(ctx, doc.token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'pro', billing: 'monthly' } })).json()) as any;
    expect(preview).toMatchObject({ amount: 60_000, isUpgrade: true, extraDays: 10, scheduled: false });
    expect(preview.endsAt).toBe(new Date(endAfterDays(ctx.now(), 40)).toISOString());
    await ctx.close();
  });

  it('validates the body and unknown plans', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    expect((await api(ctx, token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'basic' } })).status).toBe(422);
    expect((await api(ctx, token, '/v1/payment-requests/preview', { body: { kind: 'plan', planCode: 'zzz', billing: 'monthly' } })).status).toBe(422);
    expect((await ctx.app.request('/v1/payment-requests/preview', { method: 'POST' })).status).toBe(401);
    await ctx.close();
  });
});

describe('admin access', () => {
  it('a non-admin cannot list, approve or reject (403); anonymous gets 401', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const request = await submitOk(ctx, token, planFields());
    expect((await api(ctx, token, '/v1/admin/payment-requests')).status).toBe(403);
    expect((await approve(ctx, token, request.id)).status).toBe(403);
    expect((await api(ctx, token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'no' } })).status).toBe(403);
    expect((await ctx.app.request(`/v1/admin/payment-requests/${request.id}/approve`, { method: 'POST' })).status).toBe(401);
    const [row] = await ctx.db.select().from(paymentRequests).where(eq(paymentRequests.id, request.id));
    expect(row!.status).toBe('pending');
    await ctx.close();
  });

  it('lists requests with the dentist, snapshot, receipt link and paginates with a cursor', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const a = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
    ctx.advance(1000);
    const b = await submitOk(ctx, doc.token, packFields());
    ctx.advance(1000);
    const c = await submitOk(ctx, doc.token, planFields('pro', 'yearly'));
    expect((await approve(ctx, admin.token, a.id)).status).toBe(200);

    const pending1 = (await (await api(ctx, admin.token, '/v1/admin/payment-requests?status=pending&limit=1')).json()) as any;
    expect(pending1.items).toHaveLength(1);
    expect(pending1.items[0].id).toBe(c.id); // newest first
    expect(pending1.items[0]).toMatchObject({
      kind: 'plan',
      planCode: 'pro',
      billing: 'yearly',
      amount: 600_000,
      method: 'instapay',
      senderPhone: '+201011112222',
      transactionRef: 'TX-1001',
      status: 'pending',
      user: { id: doc.userId, name: 'Dr Mona Ali', phone: '+201012345678', email: 'mona@example.com' },
      receiptUrl: `/v1/payment-requests/${c.id}/receipt`,
    });
    expect(pending1.items[0].referenceCode).toMatch(REFERENCE_CODE_RE);
    // The snapshot reflects what the dentist had when they asked (the first request was still pending: trial).
    expect(pending1.items[0].currentPlan).toMatchObject({ planId: 'trial', name: 'Free trial', trialRemaining: 3 });
    expect(pending1.nextCursor).toBeTruthy();

    const pending2 = (await (await api(ctx, admin.token, `/v1/admin/payment-requests?status=pending&limit=1&cursor=${pending1.nextCursor}`)).json()) as any;
    expect(pending2.items.map((i: any) => i.id)).toEqual([b.id]);
    expect(pending2.nextCursor).toBeNull();

    const all = (await (await api(ctx, admin.token, '/v1/admin/payment-requests?status=all')).json()) as any;
    expect(all.items.map((i: any) => i.id)).toEqual([c.id, b.id, a.id]);
    const approved = (await (await api(ctx, admin.token, '/v1/admin/payment-requests?status=approved')).json()) as any;
    expect(approved.items.map((i: any) => i.id)).toEqual([a.id]);
    // Default is pending.
    const dflt = (await (await api(ctx, admin.token, '/v1/admin/payment-requests')).json()) as any;
    expect(dflt.items).toHaveLength(2);
    expect((await api(ctx, admin.token, '/v1/admin/payment-requests?cursor=garbage')).status).toBe(422);
    expect((await api(ctx, admin.token, '/v1/admin/payment-requests?status=weird')).status).toBe(422);
    await ctx.close();
  });
});

describe('approval: plans', () => {
  it('a trial dentist paying for Basic monthly: the licence shows the plan, the monthly limit and the end date', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const before = await licenceOf(ctx, doc.token);
    expect(before.plan.id).toBe('trial');

    const request = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
    const res = await approve(ctx, admin.token, request.id);
    expect(res.status).toBe(200);
    const approved = ((await res.json()) as any).request;
    expect(approved).toMatchObject({ status: 'approved', user: { id: doc.userId } });
    expect(approved.decidedAt).toBe(new Date(ctx.now()).toISOString());

    const licence = await licenceOf(ctx, doc.token);
    expect(licence.plan).toEqual({ id: 'basic', name: 'Basic', billing: 'monthly' });
    expect(licence.quota).toMatchObject({ isTrial: false, monthlyLimit: 20, usedThisPeriod: 0, bonusRemaining: 0, trialLimit: 3 });
    expect(licence.quota.periodStart).toBe(ctx.now());
    expect(licence.subscriptionEnd).toBe(endAfterDays(ctx.now(), 30));
    expect(licence.features).toEqual({ formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true });

    const sub = await overview(ctx, doc.token);
    expect(sub.current).toMatchObject({ planCode: 'basic', billing: 'monthly', status: 'active', extraDays: 0, pricePaid: 30_000 });
    expect(sub.scheduled).toEqual([]);
    expect(sub.usage).toMatchObject({ monthlyLimit: 20, usedThisPeriod: 0, bonusRemaining: 0 });
    await ctx.close();
  });

  it('upgrade Basic -> Pro on day 10: starts immediately, 10 extra days, old plan cancelled, monthly period reset', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    const startedAt = ctx.now();
    ctx.advance(10 * DAY_MS);

    const request = await submitOk(ctx, doc.token, planFields('pro', 'monthly'));
    expect(request.preview).toMatchObject({ isUpgrade: true, extraDays: 10 });
    expect(request.currentPlan).toBeUndefined();
    expect((await approve(ctx, admin.token, request.id)).status).toBe(200);

    const licence = await licenceOf(ctx, doc.token);
    expect(licence.plan).toEqual({ id: 'pro', name: 'Pro', billing: 'monthly' });
    expect(licence.quota.monthlyLimit).toBeNull();
    expect(licence.features.driveBackup).toBe(true);
    expect(licence.quota.periodStart).toBe(ctx.now());
    // 30 days for the month paid + 10 extra days converted from the unused 20 days of Basic (200 EGP / 20 EGP a day).
    expect(licence.subscriptionEnd).toBe(endAfterDays(ctx.now(), 40));

    const sub = await overview(ctx, doc.token);
    expect(sub.current).toMatchObject({ planCode: 'pro', status: 'active', extraDays: 10, pricePaid: 60_000, startsAt: new Date(ctx.now()).toISOString() });
    expect(sub.history).toHaveLength(1);
    expect(sub.history[0]).toMatchObject({ planCode: 'basic', status: 'cancelled', endedReason: 'upgraded', endsAt: new Date(ctx.now()).toISOString(), startsAt: new Date(startedAt).toISOString() });
    await ctx.close();
  });

  it('upgrade evaluates the leftover at approval time (the admin took 10 days to approve)', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    const request = await submitOk(ctx, doc.token, planFields('pro', 'monthly'));
    expect(request.preview.extraDays).toBe(15); // asked on day 0: all 300 EGP left = 15 Pro days
    ctx.advance(10 * DAY_MS);
    await approve(ctx, admin.token, request.id);
    const sub = await overview(ctx, doc.token);
    expect(sub.current).toMatchObject({ planCode: 'pro', extraDays: 10 }); // approved on day 10: 200 EGP left = 10 Pro days
    await ctx.close();
  });

  it('a yearly upgrade: Basic monthly, day 10 -> Pro yearly earns 12 extra days on top of 365', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    ctx.advance(10 * DAY_MS);
    const request = await submitOk(ctx, doc.token, planFields('pro', 'yearly'));
    expect(request.preview).toMatchObject({ isUpgrade: true, extraDays: 12 });
    await approve(ctx, admin.token, request.id);
    const licence = await licenceOf(ctx, doc.token);
    expect(licence.plan).toEqual({ id: 'pro', name: 'Pro', billing: 'yearly' });
    expect(licence.subscriptionEnd).toBe(endAfterDays(ctx.now(), 365 + 12));
    await ctx.close();
  });

  it('renewal approved before expiry is queued, then becomes active when the clock passes the end', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    const firstEnd = endAfterDays(ctx.now(), 30);
    ctx.advance(20 * DAY_MS);

    const renewal = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
    expect(renewal.preview).toMatchObject({ isUpgrade: false, extraDays: 0, scheduled: true, startsAt: new Date(firstEnd).toISOString() });
    expect((await approve(ctx, admin.token, renewal.id)).status).toBe(200);

    // Still on the first subscription; the renewal waits.
    let sub = await overview(ctx, doc.token);
    expect(sub.current).toMatchObject({ status: 'active', endsAt: new Date(firstEnd).toISOString() });
    expect(sub.scheduled).toHaveLength(1);
    expect(sub.scheduled[0]).toMatchObject({ status: 'scheduled', startsAt: new Date(firstEnd).toISOString(), endsAt: new Date(endAfterDays(firstEnd, 30)).toISOString() });
    let licence = await licenceOf(ctx, doc.token);
    expect(licence.subscriptionEnd).toBe(firstEnd);

    // Time passes the first end: the queued one takes over by itself.
    ctx.setNow(firstEnd + DAY_MS);
    licence = await licenceOf(ctx, doc.token);
    expect(licence.plan.id).toBe('basic');
    expect(licence.subscriptionEnd).toBe(endAfterDays(firstEnd, 30));
    expect(licence.quota.periodStart).toBe(firstEnd); // the monthly window restarts on the renewal
    sub = await overview(ctx, doc.token);
    expect(sub.current).toMatchObject({ status: 'active', startsAt: new Date(firstEnd).toISOString() });
    expect(sub.scheduled).toEqual([]);
    expect(sub.history.map((h: any) => h.status)).toEqual(['expired']);

    // And once everything has ended the dentist is back on the trial entitlement.
    ctx.setNow(firstEnd + 31 * DAY_MS);
    expect((await licenceOf(ctx, doc.token)).plan.id).toBe('trial');
    await ctx.close();
  });

  it('a cheaper plan requested mid-subscription is queued, not started', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const pro = await submitOk(ctx, doc.token, planFields('pro', 'monthly'));
    await approve(ctx, admin.token, pro.id);
    const proEnd = endAfterDays(ctx.now(), 30);
    ctx.advance(5 * DAY_MS);
    const basic = await submitOk(ctx, doc.token, planFields('basic', 'yearly'));
    expect(basic.preview).toMatchObject({ isUpgrade: false, scheduled: true, startsAt: new Date(proEnd).toISOString() });
    await approve(ctx, admin.token, basic.id);
    expect((await licenceOf(ctx, doc.token)).plan.id).toBe('pro');
    ctx.setNow(proEnd + 1000);
    const licence = await licenceOf(ctx, doc.token);
    expect(licence.plan).toEqual({ id: 'basic', name: 'Basic', billing: 'yearly' });
    expect(licence.subscriptionEnd).toBe(endAfterDays(proEnd, 365));
    await ctx.close();
  });

  it('an upgrade re-queues renewals that were waiting behind the old plan (their paid days are kept)', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    const renewal = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
    await approve(ctx, admin.token, renewal.id); // queued: days 30-60
    ctx.advance(10 * DAY_MS);
    const upgrade = await submitOk(ctx, doc.token, planFields('pro', 'monthly'));
    expect(upgrade.preview.extraDays).toBe(10);
    await approve(ctx, admin.token, upgrade.id); // Pro: day 10 -> day 50

    const sub = await overview(ctx, doc.token);
    const proEnd = endAfterDays(ctx.now(), 40);
    expect(sub.current).toMatchObject({ planCode: 'pro', endsAt: new Date(proEnd).toISOString() });
    expect(sub.scheduled).toHaveLength(1);
    expect(sub.scheduled[0]).toMatchObject({ planCode: 'basic', startsAt: new Date(proEnd).toISOString(), endsAt: new Date(endAfterDays(proEnd, 30)).toISOString() });
    await ctx.close();
  });

  it('two approvals of the same request at once: exactly one wins, one subscription is created', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());
    const [r1, r2] = await Promise.all([approve(ctx, admin.token, request.id), approve(ctx, admin.token, request.id)]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    expect(await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, doc.userId))).toHaveLength(1);
    await ctx.close();
  });

  it('approving twice returns 409 the second time and changes nothing', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());
    expect((await approve(ctx, admin.token, request.id)).status).toBe(200);
    const second = await approve(ctx, admin.token, request.id);
    expect(second.status).toBe(409);
    expect(((await second.json()) as any).error.code).toBe('request_not_pending');
    expect(await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, doc.userId))).toHaveLength(1);
    const rejectAfter = await api(ctx, admin.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'too late' } });
    expect(rejectAfter.status).toBe(409);
    await ctx.close();
  });

  it('unknown or malformed request ids give 404', async () => {
    const ctx = await createTestContext();
    const admin = await registerAdmin(ctx);
    expect((await approve(ctx, admin.token, randomUUID())).status).toBe(404);
    expect((await approve(ctx, admin.token, 'not-a-uuid')).status).toBe(404);
    await ctx.close();
  });

  it('emails the dentist (English + Arabic) and writes an in-app notification on approval', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());
    await approve(ctx, admin.token, request.id);
    const mail = ctx.mailer.lastTo(DOCTOR.email)!;
    expect(mail.subject).toContain('Payment approved');
    expect(mail.text).toContain(request.referenceCode);
    expect(mail.text).toContain('الباقة');
    const rows = await ctx.db.select().from(notifications).where(eq(notifications.userId, doc.userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('payment_approved');
    expect(rows[0]!.data).toMatchObject({ requestId: request.id, planCode: 'basic', billing: 'monthly', amount: 30_000, extraDays: 0, scheduled: false });
    await ctx.close();
  });
});

describe('approval: packs', () => {
  it('a pack adds never-expiring bonus cases that are used AFTER the monthly allowance', async () => {
    const ctx = await createTestContext();
    const { doc, admin } = await withBasicMonthly(ctx);
    await ctx.db.update(plans).set({ casesPerMonth: 2 }).where(eq(plans.code, 'basic')); // small allowance to exercise the order

    const pack = await submitOk(ctx, doc.token, packFields());
    expect(pack).toMatchObject({ kind: 'pack', packCode: 'plus5', packCases: 5, amount: 10_000, billing: null, planCode: null });
    expect((await approve(ctx, admin.token, pack.id)).status).toBe(200);

    const bonus = await ctx.db.select().from(bonusCredits).where(eq(bonusCredits.userId, doc.userId));
    expect(bonus).toHaveLength(1);
    expect(bonus[0]).toMatchObject({ cases: 5, source: `pack:${pack.id}` });
    expect((await overview(ctx, doc.token)).usage.bonusRemaining).toBe(5);
    expect((await licenceOf(ctx, doc.token)).quota.bonusRemaining).toBe(5);

    // Count three cases through /v1/sync: two from the plan allowance, the third from the pack.
    const at = ctx.now() - 1000;
    const caseIds = [randomUUID(), randomUUID(), randomUUID()];
    const events = caseIds.map((caseId) => ({ id: randomUUID(), type: 'case_counted', at, data: { caseId, specialty: 'ortho' } }));
    const sync = await api(ctx, doc.token, '/v1/sync', { body: { deviceId: randomUUID(), events } });
    expect(sync.status).toBe(200);
    const ledger = await ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, doc.userId));
    expect(ledger.map((l) => l.source).sort()).toEqual(['bonus', 'plan', 'plan']);
    expect(ledger.every((l) => !l.overage)).toBe(true);
    expect((await overview(ctx, doc.token)).usage).toMatchObject({ usedThisPeriod: 2, bonusRemaining: 4 });

    // Pack cases never expire: they survive the subscription ending.
    ctx.advance(400 * DAY_MS);
    expect((await licenceOf(ctx, doc.token)).quota.bonusRemaining).toBe(4);
    await ctx.close();
  });

  it('a pack works during the trial too, and the extra cases show up right away', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const pack = await submitOk(ctx, doc.token, packFields());
    await approve(ctx, admin.token, pack.id);
    const licence = await licenceOf(ctx, doc.token);
    expect(licence.plan.id).toBe('trial');
    expect(licence.quota.bonusRemaining).toBe(5);
    const mail = ctx.mailer.lastTo(DOCTOR.email)!;
    expect(mail.text).toContain('5 extra cases');
    await ctx.close();
  });
});

describe('rejection and cancellation', () => {
  it('reject stores the note, notifies and emails the dentist, and changes no entitlement', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());

    expect((await api(ctx, admin.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: '   ' } })).status).toBe(422);
    expect((await api(ctx, admin.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'x'.repeat(501) } })).status).toBe(422);

    const res = await api(ctx, admin.token, `/v1/admin/payment-requests/${request.id}/reject`, { body: { note: 'The receipt is blurry' } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).request).toMatchObject({ status: 'rejected', adminNote: 'The receipt is blurry' });

    const sync = (await (await api(ctx, doc.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).json()) as any;
    expect(sync.notifications).toHaveLength(1);
    expect(sync.notifications[0]).toMatchObject({ type: 'payment_rejected', readAt: null, data: { requestId: request.id, referenceCode: request.referenceCode, note: 'The receipt is blurry' } });
    expect(ctx.mailer.lastTo(DOCTOR.email)!.text).toContain('The receipt is blurry');
    expect((await licenceOf(ctx, doc.token)).plan.id).toBe('trial');
    expect(await ctx.db.select().from(subscriptions)).toHaveLength(0);

    const mine = (await (await api(ctx, doc.token, '/v1/payment-requests')).json()) as any;
    expect(mine.requests[0]).toMatchObject({ status: 'rejected', adminNote: 'The receipt is blurry' });
    await ctx.close();
  });

  it('a dentist can cancel their own pending request; then it can no longer be approved', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const other = await register(ctx, { email: 'other@example.com', phone: '01055555555' });
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());

    expect((await api(ctx, other.token, `/v1/payment-requests/${request.id}/cancel`, { method: 'POST' })).status).toBe(404);
    const res = await api(ctx, doc.token, `/v1/payment-requests/${request.id}/cancel`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).request.status).toBe('cancelled');
    expect((await api(ctx, doc.token, `/v1/payment-requests/${request.id}/cancel`, { method: 'POST' })).status).toBe(409);
    expect((await approve(ctx, admin.token, request.id)).status).toBe(409);
    expect((await api(ctx, doc.token, '/v1/payment-requests/not-a-uuid/cancel', { method: 'POST' })).status).toBe(404);
    await ctx.close();
  });

  it('an approved request cannot be cancelled', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());
    await approve(ctx, admin.token, request.id);
    expect((await api(ctx, doc.token, `/v1/payment-requests/${request.id}/cancel`, { method: 'POST' })).status).toBe(409);
    await ctx.close();
  });
});

describe('notifications', () => {
  it('admins are notified in-app and by email when a request is submitted', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields('pro', 'monthly'));

    const list = (await (await api(ctx, admin.token, '/v1/notifications')).json()) as any;
    expect(list.unreadCount).toBe(1);
    expect(list.notifications[0]).toMatchObject({
      type: 'payment_request_submitted',
      data: { requestId: request.id, referenceCode: request.referenceCode, kind: 'plan', name: 'Pro', billing: 'monthly', amount: 60_000, userId: doc.userId, userName: 'Dr Mona Ali' },
    });
    const mail = ctx.mailer.lastTo(ADMIN_EMAIL)!;
    expect(mail.subject).toContain(request.referenceCode);
    expect(mail.text).toContain('Dr Mona Ali');
    expect(mail.text).toContain('600.00 EGP');
    // The dentist gets no admin notification.
    expect(((await (await api(ctx, doc.token, '/v1/notifications')).json()) as any).notifications).toEqual([]);
    await ctx.close();
  });

  it('the admin email escapes user-supplied text', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx, { name: 'Dr <img src=x onerror=alert(1)>' });
    await registerAdmin(ctx);
    await submitOk(ctx, doc.token, planFields());
    const mail = ctx.mailer.lastTo(ADMIN_EMAIL)!;
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img');
    await ctx.close();
  });

  it('approval notices arrive in the /v1/sync response and can be marked read', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields());
    await approve(ctx, admin.token, request.id);

    const sync1 = (await (await api(ctx, doc.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).json()) as any;
    expect(sync1.notifications).toHaveLength(1);
    const notice = sync1.notifications[0];
    expect(notice).toMatchObject({ type: 'payment_approved', readAt: null, data: { planCode: 'basic' } });

    // Someone else's ids and unknown ids are ignored; the owner's is marked.
    const bogus = await api(ctx, admin.token, '/v1/notifications/read', { body: { ids: [notice.id] } });
    expect(((await bogus.json()) as any).marked).toBe(0);
    const marked = await api(ctx, doc.token, '/v1/notifications/read', { body: { ids: [notice.id, randomUUID()] } });
    expect(((await marked.json()) as any).marked).toBe(1);

    const sync2 = (await (await api(ctx, doc.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).json()) as any;
    expect(sync2.notifications).toEqual([]);
    const list = (await (await api(ctx, doc.token, '/v1/notifications')).json()) as any;
    expect(list.unreadCount).toBe(0);
    expect(list.notifications).toHaveLength(1);
    expect(list.notifications[0].readAt).not.toBeNull();

    expect((await api(ctx, doc.token, '/v1/notifications/read', { body: { ids: [] } })).status).toBe(422);
    expect((await api(ctx, doc.token, '/v1/notifications/read', { body: { ids: ['x'] } })).status).toBe(422);
    await ctx.close();
  });

  it('{ all: true } marks every unread notice of the user, even those beyond the list of 50, and only theirs', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const other = await register(ctx, { email: 'sara@example.com', phone: '01022222222' });
    const base = ctx.now();
    await ctx.db.insert(notifications).values(
      Array.from({ length: 60 }, (_, i) => ({ userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base - 100_000 + i) })),
    );
    await ctx.db.insert(notifications).values([{ userId: other.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base - 50_000) }]);
    const before = (await (await api(ctx, doc.token, '/v1/notifications')).json()) as Listed;
    expect(before.notifications).toHaveLength(50);
    expect(before.unreadCount).toBe(60);

    const res = await api(ctx, doc.token, '/v1/notifications/read', { body: { all: true } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Marked).marked).toBe(60);
    const after = (await (await api(ctx, doc.token, '/v1/notifications')).json()) as Listed;
    expect(after.unreadCount).toBe(0);
    const theirs = (await (await api(ctx, other.token, '/v1/notifications')).json()) as Listed;
    expect(theirs.unreadCount).toBe(1);
    // Nothing left: a second call changes nothing.
    expect(((await (await api(ctx, doc.token, '/v1/notifications/read', { body: { all: true } })).json()) as Marked).marked).toBe(0);
    await ctx.close();
  });

  it('{ all: true, upTo } leaves newer notices unread', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const base = ctx.now();
    await ctx.db.insert(notifications).values([
      { userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base - 3000) },
      { userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base - 2000) },
      { userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base - 500) },
      { userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(base + 5000) },
    ]);
    const res = await api(ctx, doc.token, '/v1/notifications/read', { body: { all: true, upTo: new Date(base - 1000).toISOString() } });
    expect(((await res.json()) as Marked).marked).toBe(2);
    const list = (await (await api(ctx, doc.token, '/v1/notifications')).json()) as Listed;
    expect(list.unreadCount).toBe(2);
    await ctx.close();
  });

  it('mark-read rejects bodies that are neither ids nor { all: true }', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    for (const body of [{}, { all: false }, { all: true, upTo: 'soon' }, { all: true, ids: [randomUUID()] }, { upTo: new Date().toISOString() }]) {
      expect((await api(ctx, doc.token, '/v1/notifications/read', { body })).status).toBe(422);
    }
    await ctx.close();
  });

  it('the sync response returns at most 20 unread notices', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    await ctx.db.insert(notifications).values(
      Array.from({ length: 25 }, () => ({ userId: doc.userId, type: 'subscription_expiring', data: {}, createdAt: new Date(ctx.now()) })),
    );
    const sync = (await (await api(ctx, doc.token, '/v1/sync', { body: { deviceId: randomUUID(), events: [] } })).json()) as any;
    expect(sync.notifications).toHaveLength(20);
    await ctx.close();
  });
});

describe('audit log', () => {
  it('records every approve and reject with the admin, target and details', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const admin = await registerAdmin(ctx);
    const a = await submitOk(ctx, doc.token, planFields('basic', 'monthly'));
    const b = await submitOk(ctx, doc.token, packFields());
    await approve(ctx, admin.token, a.id);
    await api(ctx, admin.token, `/v1/admin/payment-requests/${b.id}/reject`, { body: { note: 'Wrong amount' } });
    await approve(ctx, admin.token, a.id); // 409: must NOT add a row

    const rows = await ctx.db.select().from(adminAuditLog);
    expect(rows).toHaveLength(2);
    const approveRow = rows.find((r) => r.action === 'payment_request.approve')!;
    expect(approveRow).toMatchObject({ actorId: admin.userId, targetType: 'payment_request', targetId: a.id });
    expect(approveRow.data).toMatchObject({ userId: doc.userId, kind: 'plan', amount: 30_000, referenceCode: a.referenceCode, isUpgrade: false, extraDays: 0, scheduled: false });
    const rejectRow = rows.find((r) => r.action === 'payment_request.reject')!;
    expect(rejectRow).toMatchObject({ actorId: admin.userId, targetId: b.id });
    expect(rejectRow.data).toMatchObject({ note: 'Wrong amount', amount: 10_000 });
    await ctx.close();
  });
});

describe('receipt download', () => {
  it('streams the file to the owner and to an admin with private, non-cacheable headers; hides it from others', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const other = await register(ctx, { email: 'other@example.com', phone: '01055555555' });
    const admin = await registerAdmin(ctx);
    const request = await submitOk(ctx, doc.token, planFields(), upload(PNG, 'anything.pdf'));

    for (const token of [doc.token, admin.token]) {
      const res = await api(ctx, token, request.receiptUrl);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('content-disposition')).toBe('inline');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect([...new Uint8Array(await res.arrayBuffer())]).toEqual(PNG);
    }
    expect((await api(ctx, other.token, request.receiptUrl)).status).toBe(404);
    expect((await ctx.app.request(request.receiptUrl)).status).toBe(401);
    expect((await api(ctx, admin.token, `/v1/payment-requests/${randomUUID()}/receipt`)).status).toBe(404);
    expect((await api(ctx, admin.token, '/v1/payment-requests/nope/receipt')).status).toBe(404);
    await ctx.close();
  });

  it('serves a PDF receipt as application/pdf', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const pdf = new TextEncoder().encode('%PDF-1.4 hello');
    const request = await submitOk(ctx, doc.token, planFields(), { bytes: pdf, name: 'r.jpg' });
    const res = await api(ctx, doc.token, request.receiptUrl);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    await ctx.close();
  });
});

describe('GET /v1/payment-requests and /v1/subscription', () => {
  it('lists only my requests, newest first', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const other = await register(ctx, { email: 'other@example.com', phone: '01055555555' });
    const a = await submitOk(ctx, doc.token, planFields());
    ctx.advance(1000);
    const b = await submitOk(ctx, doc.token, packFields());
    await submitOk(ctx, other.token, planFields());
    const list = (await (await api(ctx, doc.token, '/v1/payment-requests')).json()) as any;
    expect(list.requests.map((r: any) => r.id)).toEqual([b.id, a.id]);
    expect((await ctx.app.request('/v1/payment-requests')).status).toBe(401);
    await ctx.close();
  });

  it('a trial dentist sees no subscription, the trial counter and a null period', async () => {
    const ctx = await createTestContext();
    const doc = await register(ctx);
    const sub = await overview(ctx, doc.token);
    expect(sub).toEqual({
      current: null,
      scheduled: [],
      history: [],
      trial: { limit: 3, used: 0, remaining: 3 },
      usage: { monthlyLimit: null, usedThisPeriod: 0, periodStart: null, periodEnd: null, period: 'month', bonusRemaining: 0 },
    });
    expect((await ctx.app.request('/v1/subscription')).status).toBe(401);
    await ctx.close();
  });
});

describe('a demoted admin', () => {
  it('loses admin access immediately even with an old token', async () => {
    const ctx = await createTestContext();
    const admin = await registerAdmin(ctx);
    expect((await api(ctx, admin.token, '/v1/admin/payment-requests')).status).toBe(200);
    const { users } = await import('../db/schema.js');
    await ctx.db.update(users).set({ role: 'user' }).where(eq(users.id, admin.userId));
    expect((await api(ctx, admin.token, '/v1/admin/payment-requests')).status).toBe(403);
    await ctx.close();
  });
});
