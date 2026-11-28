import { describe, expect, it } from 'vitest';
import {
  PUSH_ACCOUNT_TYPES,
  PUSH_NOTICE_TYPES,
  PUSH_TEAM_TYPES,
  deletePushBodySchema,
  isPushTeamType,
  pushKeyResponseSchema,
  pushLink,
  pushPayloadSchema,
  putPushBodySchema,
  type PushNoticeType,
} from './push.js';
import { NOTIFICATION_TYPES } from './billing.js';

const key65 = 'B'.repeat(87);
const sub = { endpoint: 'https://push.example.test/send/abc', keys: { p256dh: key65, auth: 'a'.repeat(22) }, lang: 'en' as const };

/** One valid payload per type: what the server may send, nothing more. */
const valid = (type: PushNoticeType, lang: 'en' | 'ar' = 'en'): Record<string, unknown> =>
  isPushTeamType(type) ? { type, teamCaseId: 'abcDEF123_-', fromName: 'Dr Sara', lang } : type === 'stage_specialist' || type === 'share_updated' ? { type, fromName: 'Dr Sara', lang } : { type, lang };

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

  it('knows exactly the seven team types and the eleven account types, and every one of them but the chat reply is a bell notice', () => {
    expect([...PUSH_TEAM_TYPES]).toEqual(['shared_activity', 'shared_mention', 'shared_turn', 'shared_invited', 'shared_joined', 'shared_suggested', 'shared_removed']);
    expect([...PUSH_ACCOUNT_TYPES].sort()).toEqual(
      ['level_reached', 'payment_approved', 'payment_rejected', 'referral_reward', 'share_ask', 'share_signup', 'share_updated', 'stage_specialist', 'subscription_expiring', 'support_reply', 'team_promoted'],
    );
    expect(PUSH_NOTICE_TYPES).toHaveLength(18);
    // `payment_request_submitted` is for staff: it must never buzz a phone
    expect(PUSH_NOTICE_TYPES).not.toContain('payment_request_submitted' as never);
    for (const type of PUSH_NOTICE_TYPES) if (type !== 'support_reply') expect(NOTIFICATION_TYPES).toContain(type);
  });

  it('a push carries the notice and nothing about the patient: every type, both languages', () => {
    for (const type of PUSH_NOTICE_TYPES) {
      for (const lang of ['en', 'ar'] as const) {
        const ok = valid(type, lang);
        expect(pushPayloadSchema.safeParse(ok).success, `${type} ${lang}`).toBe(true);
        // no extra key of any kind, whatever it is called
        for (const extra of ['text', 'comment', 'stageTitle', 'note', 'amount', 'planName', 'message', 'title', 'email', 'key', 'caseKey', 'tooth', 'patient']) {
          expect(pushPayloadSchema.safeParse({ ...ok, [extra]: 'x' }).success, `${type} must refuse "${extra}"`).toBe(false);
        }
        expect(pushPayloadSchema.safeParse({ ...ok, lang: 'fr' }).success, `${type} language`).toBe(false);
        expect(pushPayloadSchema.safeParse({ ...ok, type: undefined }).success).toBe(false);
      }
    }
    expect(pushPayloadSchema.safeParse({ ...valid('shared_mention'), stageId: 'p:1', kind: 'comment' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'payment_request_submitted', lang: 'en' }).success).toBe(false);
    expect(pushPayloadSchema.safeParse({ type: 'something_else', lang: 'en' }).success).toBe(false);
  });

  it('a team push needs its case id and the name of who acted; an account push may not carry a case id, a kind or a stage', () => {
    for (const type of PUSH_TEAM_TYPES) {
      const { teamCaseId: _id, ...withoutCase } = valid(type);
      const { fromName: _name, ...withoutName } = valid(type);
      expect(pushPayloadSchema.safeParse(withoutCase).success, `${type} without a case id`).toBe(false);
      expect(pushPayloadSchema.safeParse({ ...valid(type), teamCaseId: '' }).success, `${type} with an empty case id`).toBe(false);
      expect(pushPayloadSchema.safeParse(withoutName).success, `${type} without a name`).toBe(false);
    }
    for (const type of PUSH_ACCOUNT_TYPES) {
      expect(pushPayloadSchema.safeParse({ ...valid(type), teamCaseId: 'abcDEF123_-' }).success, `${type} with a case id`).toBe(false);
      expect(pushPayloadSchema.safeParse({ ...valid(type), kind: 'comment' }).success, `${type} with a kind`).toBe(false);
      expect(pushPayloadSchema.safeParse({ ...valid(type), stageId: 'p:1' }).success, `${type} with a stage`).toBe(false);
    }
  });

  it('only a stage naming and a followed-case update carry a name; no other account push may', () => {
    for (const type of PUSH_ACCOUNT_TYPES) {
      expect(pushPayloadSchema.safeParse({ type, fromName: 'Dr Sara', lang: 'en' }).success, type).toBe(type === 'stage_specialist' || type === 'share_updated');
    }
    // and a stage naming without a name still reads fine on the phone ("A colleague named you ...")
    expect(pushPayloadSchema.safeParse({ type: 'stage_specialist', lang: 'ar' }).success).toBe(true);
    expect(pushPayloadSchema.safeParse({ type: 'stage_specialist', fromName: 'x'.repeat(121), lang: 'ar' }).success).toBe(false);
  });

  it('a tap opens the same place the bell does (the bell side of this is pinned in the web app: billing/logic.test.ts)', () => {
    expect(pushLink({ type: 'shared_turn', teamCaseId: 'T1' })).toBe('/cases/shared/T1?tab=overview');
    expect(pushLink({ type: 'shared_activity', teamCaseId: 'T1' })).toBe('/cases/shared/T1?tab=activity');
    expect(pushLink({ type: 'shared_mention', teamCaseId: 'T1', stageId: 'p:1' })).toBe('/cases/shared/T1?tab=journey&comments=p%3A1');
    expect(pushLink({ type: 'shared_mention', teamCaseId: 'T1' })).toBe('/cases/shared/T1?tab=journey');
    expect(pushLink({ type: 'shared_invited', teamCaseId: 'T1', inviteId: 'AbCdEfGhIjKlMnOp' })).toBe('/cases/shared/T1?invite=AbCdEfGhIjKlMnOp');
    expect(pushLink({ type: 'shared_removed', teamCaseId: 'T1' })).toBe('/cases/shared');
    expect(pushLink({ type: 'shared_joined' })).toBe('/cases/shared');
    for (const type of ['payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward'] as const) expect(pushLink({ type }), type).toBe('/subscription');
    expect(pushLink({ type: 'stage_specialist' })).toBe('/cases');
    expect(pushLink({ type: 'share_updated' })).toBe('/cases');
    expect(pushLink({ type: 'team_promoted' })).toBe('/admin');
    expect(pushLink({ type: 'support_reply' })).toBe('/?support=1');
    // every link is an address inside the app: one slash, never two
    for (const type of PUSH_NOTICE_TYPES) {
      const link = pushLink({ type, teamCaseId: 'T1' });
      expect(link.startsWith('/') && !link.startsWith('//'), type).toBe(true);
    }
  });
});
