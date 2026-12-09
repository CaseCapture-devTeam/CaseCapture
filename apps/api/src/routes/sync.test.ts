import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { verifyLicence } from '@casecapture/shared';
import { createTestContext, type TestContext } from '../test/helpers.js';
import { appSettings, caseFingerprints, quotaLedger, usageEvents } from '../db/schema.js';

const VALID_REGISTER = {
  name: 'Dr Mona Ali',
  phone: '01012345678',
  email: 'mona@example.com',
  password: 'goodpass1',
};

async function register(ctx: TestContext, overrides: Partial<typeof VALID_REGISTER> = {}) {
  const res = await ctx.app.request('/v1/auth/register', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
    body: JSON.stringify({ ...VALID_REGISTER, ...overrides }),
  });
  const body = (await res.json()) as any;
  return { token: body.accessToken as string, userId: body.user.id as string };
}

const DEVICE = randomUUID();

function postSync(ctx: TestContext, token: string | null, body: unknown, raw = false) {
  return ctx.app.request('/v1/sync', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

function makeEvents(ctx: TestContext) {
  const at = ctx.now() - 1000;
  const ev = (type: string, data: unknown, at2 = at) => ({ id: randomUUID(), type, at: at2, data });
  return {
    ev,
    created: (caseId: string) => ev('case_created', { caseId, specialty: 'ortho', caseTypeIndex: 1 }),
    counted: (caseId: string) => ev('case_counted', { caseId, specialty: 'ortho' }),
    exported: (caseId: string, formats: string[] = ['pptx'], photoCount = 10, slideCount = 5, at2 = at) =>
      ev('case_exported', { caseId, specialty: 'ortho', caseTypeIndex: 1, formats, slideCount, photoCount }, at2),
  };
}

async function ledgerRows(ctx: TestContext, userId: string) {
  return ctx.db.select().from(quotaLedger).where(eq(quotaLedger.userId, userId));
}

describe('POST /v1/sync', () => {
  it('requires authentication', async () => {
    const ctx = await createTestContext();
    const res = await postSync(ctx, null, { deviceId: DEVICE, events: [] });
    expect(res.status).toBe(401);
  });

  it('accepts an empty batch and returns a fresh v2 licence that verifies', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const res = await postSync(ctx, token, { deviceId: DEVICE, events: [] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.accepted).toEqual([]);
    expect(body.notifications).toEqual([]);
    const claims = await verifyLicence(body.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(claims.v).toBe(2);
    expect(claims.sub).toBe(userId);
    expect(claims.plan).toEqual({ id: 'trial', name: 'Free trial', billing: null });
    expect(claims.features).toEqual({ formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: true, templates: true });
    expect(claims.quota).toEqual({
      monthlyLimit: null,
      usedThisPeriod: 0,
      periodStart: 0,
      periodEnd: 0,
      period: 'month',
      bonusRemaining: 0,
      trialLimit: 3,
      trialUsed: 0,
      isTrial: true,
    });
    expect(claims.subscriptionEnd).toBeNull();
    await ctx.close();
  });

  it('counts a repeated identical batch once (idempotent) and records the fingerprint', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const caseId = randomUUID();
    const events = [e.created(caseId), e.exported(caseId, ['pptx', 'pdf'], 12, 7), e.counted(caseId), e.ev('app_opened', {})];
    const batch = { deviceId: DEVICE, events };

    const first = await postSync(ctx, token, batch);
    const second = await postSync(ctx, token, batch);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const b1 = (await first.json()) as any;
    const b2 = (await second.json()) as any;
    expect(b1.accepted).toEqual(events.map((x) => x.id));
    expect(b2.accepted).toEqual(events.map((x) => x.id));

    const ledger = await ledgerRows(ctx, userId);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ caseUuid: caseId, source: 'trial', overage: false });

    const stored = await ctx.db.select().from(usageEvents).where(eq(usageEvents.userId, userId));
    expect(stored).toHaveLength(4);

    const [fp] = await ctx.db.select().from(caseFingerprints).where(eq(caseFingerprints.userId, userId));
    expect(fp).toMatchObject({
      caseUuid: caseId,
      specialty: 'ortho',
      caseTypeIndex: 1,
      status: 'draft',
      exportCount: 1,
      formats: ['pdf', 'pptx'],
      photoCount: 12,
      slideCount: 7,
      deletedAt: null,
    });
    expect(fp!.firstExportedAt).not.toBeNull();

    const claims = await verifyLicence(b2.licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(claims.quota.trialUsed).toBe(1);
    await ctx.close();
  });

  it('unions formats and increments export_count across different export events', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const caseId = randomUUID();
    const t = ctx.now() - 10_000;
    await postSync(ctx, token, {
      deviceId: DEVICE,
      events: [e.created(caseId), e.exported(caseId, ['pptx'], 10, 5, t), e.exported(caseId, ['html', 'pptx'], 14, 9, t + 5000)],
    });
    const [fp] = await ctx.db.select().from(caseFingerprints).where(eq(caseFingerprints.userId, userId));
    expect(fp).toMatchObject({ exportCount: 2, formats: ['html', 'pptx'], photoCount: 14, slideCount: 9 });
    expect(fp!.firstExportedAt!.getTime()).toBe(t);
    expect(fp!.lastExportedAt!.getTime()).toBe(t + 5000);
    await ctx.close();
  });

  it('applies status changes and deletions to the fingerprint', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const caseId = randomUUID();
    await postSync(ctx, token, {
      deviceId: DEVICE,
      events: [e.created(caseId), e.ev('case_status_changed', { caseId, status: 'completed' }), e.ev('case_deleted', { caseId })],
    });
    const [fp] = await ctx.db.select().from(caseFingerprints).where(eq(caseFingerprints.userId, userId));
    expect(fp!.status).toBe('completed');
    expect(fp!.deletedAt).not.toBeNull();
    await ctx.close();
  });

  it('rejects the whole batch with invalid_event when an event carries an extra key, storing nothing', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const good = e.created(randomUUID());
    const bad = e.ev('case_created', { caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1, patientName: 'Secret Patient' });
    const res = await postSync(ctx, token, { deviceId: DEVICE, events: [good, bad] });
    expect(res.status).toBe(422);
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.error.code).toBe('invalid_event');
    expect(body.error.index).toBe(1);
    expect(body.error.fields.length).toBeGreaterThan(0);
    expect(text).not.toContain('Secret Patient');

    expect(await ctx.db.select().from(usageEvents).where(eq(usageEvents.userId, userId))).toHaveLength(0);
    expect(await ctx.db.select().from(caseFingerprints).where(eq(caseFingerprints.userId, userId))).toHaveLength(0);
    await ctx.close();
  });

  it('accepts the anonymous "connected Google Drive backup" usage event and stores nothing but the feature word', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const res = await postSync(ctx, token, { deviceId: DEVICE, events: [e.ev('feature_used', { feature: 'drive_backup' })] });
    expect(res.status).toBe(200);
    const rows = await ctx.db.select().from(usageEvents).where(eq(usageEvents.userId, userId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'feature_used', data: { feature: 'drive_backup' } });
    await ctx.close();
  });

  it('accepts the anonymous photo editor, specialty template and Drive export usage events (feature word and specialty only)', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const res = await postSync(ctx, token, {
      deviceId: DEVICE,
      events: [e.ev('feature_used', { feature: 'photo_edit', specialty: 'ortho' }), e.ev('feature_used', { feature: 'before_after', specialty: 'ortho' }), e.ev('feature_used', { feature: 'specialty_template', specialty: 'ortho' }), e.ev('feature_used', { feature: 'drive_export_save', specialty: 'ortho' })],
    });
    expect(res.status).toBe(200);
    const rows = await ctx.db.select().from(usageEvents).where(eq(usageEvents.userId, userId));
    expect(rows.map((r) => (r.data as { feature: string }).feature).sort()).toEqual(['before_after', 'drive_export_save', 'photo_edit', 'specialty_template']);
    await ctx.close();
  });

  it('rejects free text, unknown types and malformed requests', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const e = makeEvents(ctx);

    const text = await postSync(ctx, token, {
      deviceId: DEVICE,
      events: [e.ev('case_created', { caseId: randomUUID(), specialty: 'Patient John has pain', caseTypeIndex: 1 })],
    });
    expect(text.status).toBe(422);
    expect(((await text.json()) as any).error).toMatchObject({ code: 'invalid_event', index: 0 });

    const unknown = await postSync(ctx, token, { deviceId: DEVICE, events: [e.ev('patient_note', {})] });
    expect(unknown.status).toBe(422);
    expect(((await unknown.json()) as any).error.code).toBe('invalid_event');

    const noDevice = await postSync(ctx, token, { events: [] });
    expect(noDevice.status).toBe(422);
    expect(((await noDevice.json()) as any).error.code).toBe('validation_failed');

    const notJson = await postSync(ctx, token, 'nope{', true);
    expect(notJson.status).toBe(422);
    expect(((await notJson.json()) as any).error.code).toBe('invalid_json');
    await ctx.close();
  });

  it('rejects an oversized body', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    const res = await postSync(ctx, token, JSON.stringify({ deviceId: DEVICE, events: [], pad: 'x'.repeat(300 * 1024) }), true);
    expect(res.status).toBe(413);
    await ctx.close();
  });

  it('rate limits at 120 requests per minute per user', async () => {
    const ctx = await createTestContext();
    const { token } = await register(ctx);
    let last = 200;
    for (let i = 0; i < 121; i++) {
      last = (await postSync(ctx, token, { deviceId: DEVICE, events: [] })).status;
    }
    expect(last).toBe(429);
    await ctx.close();
  });

  describe('count rule', () => {
    it("'export' (default): case_counted counts, case_created alone does not", async () => {
      const ctx = await createTestContext();
      const { token, userId } = await register(ctx);
      const e = makeEvents(ctx);
      const a = randomUUID();
      const b = randomUUID();
      await postSync(ctx, token, { deviceId: DEVICE, events: [e.created(a), e.created(b), e.counted(b)] });
      const rows = await ledgerRows(ctx, userId);
      expect(rows.map((r) => r.caseUuid)).toEqual([b]);
      await ctx.close();
    });

    it("'create': case_created counts and case_counted is ignored", async () => {
      const ctx = await createTestContext();
      await ctx.db.update(appSettings).set({ value: 'create' }).where(eq(appSettings.key, 'count_rule'));
      const { token, userId } = await register(ctx);
      const e = makeEvents(ctx);
      const a = randomUUID();
      const b = randomUUID();
      const res = await postSync(ctx, token, { deviceId: DEVICE, events: [e.created(a), e.counted(b)] });
      expect(res.status).toBe(200);
      const rows = await ledgerRows(ctx, userId);
      expect(rows.map((r) => r.caseUuid)).toEqual([a]);
      const claims = await verifyLicence(((await res.json()) as any).licence, ctx.config.LICENCE_PUBLIC_JWK!);
      expect(claims.countRule).toBe('create');
      await ctx.close();
    });
  });

  it('counts a case once even if a second case_counted event (different id) arrives', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const caseId = randomUUID();
    await postSync(ctx, token, { deviceId: DEVICE, events: [e.counted(caseId)] });
    await postSync(ctx, token, { deviceId: randomUUID(), events: [e.counted(caseId)] });
    expect(await ledgerRows(ctx, userId)).toHaveLength(1);
    await ctx.close();
  });

  it('reflects trial exhaustion in the licence and still records a 4th case as overage', async () => {
    const ctx = await createTestContext();
    const { token, userId } = await register(ctx);
    const e = makeEvents(ctx);
    const cases = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];

    const res3 = await postSync(ctx, token, { deviceId: DEVICE, events: cases.slice(0, 3).map((c) => e.counted(c)) });
    const claims3 = await verifyLicence(((await res3.json()) as any).licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(claims3.quota.trialUsed).toBe(3);
    expect(claims3.quota.trialLimit).toBe(3);

    const res4 = await postSync(ctx, token, { deviceId: randomUUID(), events: [e.counted(cases[3]!)] });
    expect(res4.status).toBe(200);
    const rows = await ledgerRows(ctx, userId);
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => r.overage).map((r) => r.caseUuid)).toEqual([cases[3]]);
    expect(rows.every((r) => r.source === 'trial')).toBe(true);
    const claims4 = await verifyLicence(((await res4.json()) as any).licence, ctx.config.LICENCE_PUBLIC_JWK!);
    expect(claims4.quota.trialUsed).toBe(4);
    await ctx.close();
  });

  it('isolates users from each other', async () => {
    const ctx = await createTestContext();
    const a = await register(ctx);
    const b = await register(ctx, { email: 'b@example.com', phone: '01112345678', name: 'Dr Bee Two' });
    const e = makeEvents(ctx);
    const shared = randomUUID();
    const ev = e.counted(shared);
    await postSync(ctx, a.token, { deviceId: DEVICE, events: [ev] });
    // Same event id + same case uuid from another account must not collide or be swallowed.
    await postSync(ctx, b.token, { deviceId: DEVICE, events: [ev] });
    expect(await ledgerRows(ctx, a.userId)).toHaveLength(1);
    expect(await ledgerRows(ctx, b.userId)).toHaveLength(1);
    await ctx.close();
  });
});
