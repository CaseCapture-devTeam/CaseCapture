import { describe, expect, it } from 'vitest';
import { paymentPreviewSchema, paymentRequestFieldsSchema, rejectRequestSchema, markNotificationsReadSchema, planFeaturesSchema, yearlyPoolCases } from './billing.js';

describe('yearlyPoolCases', () => {
  it('is cases per month x 12 plus the yearly bonus', () => {
    expect(yearlyPoolCases(15, 0)).toBe(180);
    expect(yearlyPoolCases(15, 20)).toBe(200);
    expect(yearlyPoolCases(1, 0)).toBe(12);
  });
  it('a missing, null, negative or invalid bonus counts as 0 (old cached price lists have none)', () => {
    expect(yearlyPoolCases(15)).toBe(180);
    expect(yearlyPoolCases(15, undefined)).toBe(180);
    expect(yearlyPoolCases(15, null)).toBe(180);
    expect(yearlyPoolCases(15, -5)).toBe(180);
    expect(yearlyPoolCases(15, Number.NaN)).toBe(180);
    expect(yearlyPoolCases(15, Number.POSITIVE_INFINITY)).toBe(180);
  });
  it('an unlimited plan stays unlimited (null), whatever the bonus', () => {
    expect(yearlyPoolCases(null, 0)).toBeNull();
    expect(yearlyPoolCases(null, 50)).toBeNull();
    expect(yearlyPoolCases(undefined, 50)).toBeNull();
  });
  it('only whole cases are counted', () => {
    expect(yearlyPoolCases(15, 2.9)).toBe(182);
  });
});

const PLAN = { kind: 'plan', planCode: 'basic', billing: 'monthly', method: 'instapay', senderPhone: '01012345678', transactionRef: 'TX-123 abc', clientRequestId: '5b0d3b0e-6f0a-4c1d-9a55-0f3c3f0e9a11' };

function codes(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.success ? [] : result.error!.issues.map((i) => i.message);
}

describe('paymentRequestFieldsSchema', () => {
  it('accepts a plan request and normalises the sender phone to E.164', () => {
    const r = paymentRequestFieldsSchema.safeParse(PLAN);
    expect(r.success).toBe(true);
    if (r.success && r.data.kind === 'plan') {
      expect(r.data.senderPhone).toBe('+201012345678');
      expect(r.data.billing).toBe('monthly');
    }
  });

  it('accepts a pack request without billing', () => {
    const r = paymentRequestFieldsSchema.safeParse({ kind: 'pack', packCode: 'plus5', method: 'vodafone_cash', senderPhone: '+201012345678', transactionRef: 'abc', clientRequestId: PLAN.clientRequestId });
    expect(r.success).toBe(true);
  });

  it('rejects a client-supplied amount (the server always recomputes it)', () => {
    expect(paymentRequestFieldsSchema.safeParse({ ...PLAN, amount: 1 }).success).toBe(false);
  });

  it('rejects an unknown kind, method and billing with clear codes', () => {
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, kind: 'gift' }))).toContain('kind_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, method: 'card' }))).toContain('method_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, billing: 'weekly' }))).toContain('billing_invalid');
  });

  it('rejects a bad phone and bad transaction references', () => {
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, senderPhone: '12' }))).toContain('phone_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, transactionRef: '' }))).toContain('transaction_ref_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, transactionRef: 'x'.repeat(65) }))).toContain('transaction_ref_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, transactionRef: '<script>' }))).toContain('transaction_ref_invalid');
  });

  it('requires a valid clientRequestId (uuid) with a clear code', () => {
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, clientRequestId: undefined }))).toContain('client_request_id_invalid');
    expect(codes(paymentRequestFieldsSchema.safeParse({ ...PLAN, clientRequestId: 'not-a-uuid' }))).toContain('client_request_id_invalid');
    expect(paymentRequestFieldsSchema.safeParse({ ...PLAN, clientRequestId: PLAN.clientRequestId.toUpperCase() }).success).toBe(true);
  });

  describe('the read of a payment screenshot (recharge without typing)', () => {
    const { transactionRef: _typed, ...NO_REF } = PLAN;
    const READ = { app: 'instapay', amount: 30000, ref: 'REF123456', receiver: 'casecapture@instapay', paidAt: 1_790_000_000_000, confidence: 0.9, imageHash: 'a'.repeat(64) };

    it('lets the id be left out when the picture gave one, and keeps it typed when both are there', () => {
      const r = paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: JSON.stringify(READ) });
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data.transactionRef).toBeUndefined();
        expect(r.data.read).toEqual(READ);
      }
      const both = paymentRequestFieldsSchema.safeParse({ ...PLAN, read: JSON.stringify(READ) });
      expect(both.success && both.data.transactionRef).toBe('TX-123 abc');
    });

    it('still needs the id when there is no read, or the read has none', () => {
      expect(codes(paymentRequestFieldsSchema.safeParse(NO_REF))).toContain('transaction_ref_invalid');
      expect(codes(paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: JSON.stringify({ amount: 100 }) }))).toContain('transaction_ref_invalid');
    });

    it('refuses a read that is not JSON or breaks the contract, and drops keys it does not know', () => {
      expect(paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: '{nope' }).success).toBe(false);
      expect(paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: JSON.stringify({ ...READ, amount: -1 }) }).success).toBe(false);
      expect(paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: JSON.stringify({ ...READ, imageHash: 'xyz' }) }).success).toBe(false);
      const r = paymentRequestFieldsSchema.safeParse({ ...NO_REF, read: JSON.stringify({ ...READ, rawText: 'secret' }) });
      expect(r.success && r.data.read).toEqual(READ);
    });
  });

  it('requires a plan code for plan requests and a pack code for pack requests', () => {
    expect(paymentRequestFieldsSchema.safeParse({ ...PLAN, planCode: undefined }).success).toBe(false);
    expect(paymentRequestFieldsSchema.safeParse({ kind: 'pack', method: 'instapay', senderPhone: '01012345678', transactionRef: 'a', clientRequestId: PLAN.clientRequestId }).success).toBe(false);
  });
});

describe('other schemas', () => {
  it('previews accept plan+billing or pack', () => {
    expect(paymentPreviewSchema.safeParse({ kind: 'plan', planCode: 'pro', billing: 'yearly' }).success).toBe(true);
    expect(paymentPreviewSchema.safeParse({ kind: 'pack', packCode: 'plus5' }).success).toBe(true);
    expect(paymentPreviewSchema.safeParse({ kind: 'plan', planCode: 'pro' }).success).toBe(false);
  });

  it('reject note is 1-500 chars', () => {
    expect(rejectRequestSchema.safeParse({ note: 'Receipt unclear' }).success).toBe(true);
    expect(rejectRequestSchema.safeParse({ note: '   ' }).success).toBe(false);
    expect(rejectRequestSchema.safeParse({ note: 'x'.repeat(501) }).success).toBe(false);
    expect(rejectRequestSchema.safeParse({ note: 'x'.repeat(500) }).success).toBe(true);
  });

  it('mark-read needs 1-100 uuids', () => {
    expect(markNotificationsReadSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ ids: ['nope'] }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ ids: ['5b0d3b0e-6f0a-4c1d-9a55-0f3c3f0e9a11'] }).success).toBe(true);
  });

  it('mark-read also takes { all: true } with an optional ISO upTo, and nothing mixed', () => {
    expect(markNotificationsReadSchema.safeParse({ all: true }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ all: true, upTo: '2026-10-08T10:00:00.000Z' }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ all: false }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ all: true, upTo: 'yesterday' }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ all: true, ids: ['5b0d3b0e-6f0a-4c1d-9a55-0f3c3f0e9a11'] }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ upTo: '2026-10-08T10:00:00.000Z' }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({}).success).toBe(false);
  });

  it('plan features are strict', () => {
    const ok = { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true, maxDevices: 2, prioritySupport: false };
    expect(planFeaturesSchema.safeParse(ok).success).toBe(true);
    expect(planFeaturesSchema.safeParse({ ...ok, maxDevices: 0 }).success).toBe(false);
    expect(planFeaturesSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
