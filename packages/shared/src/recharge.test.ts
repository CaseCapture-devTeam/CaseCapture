import { describe, expect, it } from 'vitest';
import { AUTO_CHECKS, autoDecisionSchema, dentistAutoSchema, paymentsAutoSettingsSchema, receiptReadSchema } from './index.js';

describe('what a dentist may be told about the automatic decision', () => {
  const full = { mode: 'dry_run', outcome: 'approve', at: 5, checks: [{ id: 'image_unique', ok: false, note: 'this picture was sent before' }] };

  it('keeps only "approved", the time and one plain notice: no mode, no outcome, no checks, no notes', () => {
    expect(autoDecisionSchema.parse(full)).toEqual(full);
    const short = dentistAutoSchema.parse({ ...full, approved: false, notice: 'being_checked' });
    expect(short).toEqual({ approved: false, at: 5, notice: 'being_checked' });
    expect(JSON.stringify(short)).not.toMatch(/picture|dry_run|outcome|mode|checks/);
  });

  it('the notice is optional and must be one of the five plain ones', () => {
    expect(dentistAutoSchema.safeParse({ approved: true, at: 1 }).success).toBe(true);
    expect(dentistAutoSchema.safeParse({ approved: true, at: 1, notice: 'image_unique' }).success).toBe(false);
    for (const notice of ['method_mismatch', 'not_a_receipt', 'not_successful', 'amount_differs', 'being_checked']) {
      expect(dentistAutoSchema.safeParse({ approved: false, at: 1, notice }).success).toBe(true);
    }
  });
});

describe('the eleven checks', () => {
  it('are the old eight plus method, status and unedited', () => {
    expect([...AUTO_CHECKS]).toEqual(['method', 'status', 'amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap', 'unedited']);
  });

  it('an old stored decision with only the first eight checks still parses', () => {
    const old = { mode: 'dry_run', outcome: 'hold', at: 1, checks: ['amount', 'receiver', 'ref_unused', 'image_unique', 'recent', 'sender', 'history', 'cap'].map((id) => ({ id, ok: true })) };
    expect(autoDecisionSchema.safeParse(old).success).toBe(true);
    expect(autoDecisionSchema.safeParse({ ...old, checks: [{ id: 'made_up', ok: true }] }).success).toBe(false);
  });
});

describe('what was read', () => {
  it('takes the new optional fields and still takes an old read without them', () => {
    expect(receiptReadSchema.parse({ app: 'instapay', amount: 100, status: 'success', edited: false, by: 'server' })).toEqual({ app: 'instapay', amount: 100, status: 'success', edited: false, by: 'server' });
    expect(receiptReadSchema.parse({ app: 'instapay', amount: 100 })).toEqual({ app: 'instapay', amount: 100 });
    expect(receiptReadSchema.safeParse({ status: 'maybe' }).success).toBe(false);
    expect(receiptReadSchema.safeParse({ by: 'phone' }).success).toBe(false);
  });
});

describe('the owner\'s switches', () => {
  it('have the reader defaults when they are missing (an older stored value)', () => {
    const s = paymentsAutoSettingsSchema.parse({});
    expect(s).toMatchObject({ reader: 'workers_ai', readsPerHour: 10, aiDailyCapCents: 100, read: true, dryRun: true });
  });

  it('refuse odd reader values', () => {
    for (const bad of [{ reader: 'gpt' }, { readsPerHour: 0 }, { readsPerHour: 1.5 }, { aiDailyCapCents: -1 }]) expect(paymentsAutoSettingsSchema.safeParse(bad).success).toBe(false);
    expect(paymentsAutoSettingsSchema.safeParse({ reader: 'off', aiDailyCapCents: 0 }).success).toBe(true);
  });
});
