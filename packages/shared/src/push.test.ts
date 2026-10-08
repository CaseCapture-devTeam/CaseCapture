import { describe, expect, it } from 'vitest';
import { deletePushBodySchema, pushKeyResponseSchema, pushLink, pushPayloadSchema, putPushBodySchema } from './push.js';

const key65 = 'B'.repeat(87);
const sub = { endpoint: 'https://push.example.test/send/abc', keys: { p256dh: key65, auth: 'a'.repeat(22) }, lang: 'en' as const };

describe('the push contract', () => {
  it('accepts a browser subscription and refuses anything that is not https or has extra fields', () => {
    expect(putPushBodySchema.safeParse(sub).success).toBe(true);
    expect(putPushBodySchema.safeParse({ ...sub, endpoint: 'http://push.example.test/x' }).success).toBe(false);
    expect(putPushBodySchema.safeParse({ ...sub, keys: { ...sub.keys, auth: 'bad key!' } }).success).toBe(false);
    expect(putPushBodySchema.safeParse({ ...sub, lang: 'fr' }).success).toBe(false);
    expect(putPushBodySchema.safeParse({ ...sub, extra: 1 }).success).toBe(false);
    expect(deletePushBodySchema.safeParse({ endpoint: sub.endpoint }).success).toBe(true);
    expect(pushKeyResponseSchema.safeParse({ key: key65 }).success).toBe(true);
  });

  it('a push carries the notice and nothing about the patient', () => {
    const ok = { type: 'shared_mention', teamCaseId: 'abcDEF123_-', fromName: 'Dr Sara', stageId: 'p:1', lang: 'ar' };
    expect(pushPayloadSchema.safeParse(ok).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ ...ok, text: 'a comment' }).success).toBe(false);
    expect(pushPayloadSchema.safeParse({ ...ok, type: 'payment_approved' }).success).toBe(false);
  });

  it('a tap opens the same place the bell does', () => {
    expect(pushLink({ type: 'shared_turn', teamCaseId: 'T1' })).toBe('/cases/shared/T1?tab=overview');
    expect(pushLink({ type: 'shared_activity', teamCaseId: 'T1' })).toBe('/cases/shared/T1?tab=activity');
    expect(pushLink({ type: 'shared_mention', teamCaseId: 'T1', stageId: 'p:1' })).toBe('/cases/shared/T1?tab=journey&comments=p%3A1');
    expect(pushLink({ type: 'shared_removed', teamCaseId: 'T1' })).toBe('/cases/shared');
  });
});
