import { z } from 'zod';
import { PATIENT_PAGE_ID_RE } from './patientPage.js';

/**
 * Phone notifications (Web Push) for every dentist (team cases, support replies, payments and the plan, rewards): the CONTRACT the API and the web app both code against. It imports nothing from either.
 *
 * A device that the dentist allowed registers its push SUBSCRIPTION (the browser's endpoint URL + the two keys of that subscription) with
 * `PUT /v1/me/push`; the server keeps one row per endpoint and, whenever it writes a notice for that dentist (a team notice, a payment decision, a reward, ...) or staff answers their support chat, also sends a
 * push to every device of theirs. Signing out, or switching the phone's alerts off, removes the row (`DELETE /v1/me/push`).
 *
 * Privacy: a push carries the notice TYPE and the language to word it in, and for a team notice also the team-case id, the name of the dentist who acted, the
 * entry kind and the stage id of a mention (structural, e.g. `p:1`). Never a comment, a stage title, a tooth, the patient, the case key, an amount, a plan name,
 * the note of a rejected payment or the text of a support message. The payload is encrypted to the device by the Web Push standard
 * (RFC 8291), so the push service of the phone's maker cannot read it either.
 *
 * The server signs its pushes with ONE key pair (VAPID, RFC 8292) that it makes itself the first time it is needed and keeps in
 * `app_settings` (key `push_vapid`); the public half is what `GET /v1/push/key` hands to the browser.
 */

/** A dentist keeps at most this many devices; the one that was seen longest ago is replaced. */
export const PUSH_MAX_DEVICES = 10;
/** A push the phone was not there to receive is dropped by the push service after this many seconds. */
export const PUSH_TTL_SECONDS = 60 * 60 * 12;

/** URL-safe base64 without padding. */
const b64url = (min: number, max: number) => z.string().regex(/^[A-Za-z0-9_-]+$/).min(min).max(max);

/** `GET /v1/push/key` (signed in): the server's public key, the uncompressed P-256 point (65 bytes) as base64url: `applicationServerKey`. */
export const pushKeyResponseSchema = z.object({ key: b64url(80, 100) }).strict();
export type PushKeyResponse = z.infer<typeof pushKeyResponseSchema>;

export const PUSH_LANGS = ['en', 'ar'] as const;
export type PushLang = (typeof PUSH_LANGS)[number];

/** `PUT /v1/me/push`: this device's subscription, exactly as `PushSubscription.toJSON()` gives it, plus the app language of that device. */
export const putPushBodySchema = z
  .object({
    endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://'), 'push_endpoint_invalid'),
    keys: z.object({ p256dh: b64url(80, 100), auth: b64url(16, 32) }).strict(),
    lang: z.enum(PUSH_LANGS),
  })
  .strict();
export type PutPushBody = z.infer<typeof putPushBodySchema>;

/** `DELETE /v1/me/push`: forget this device (sign-out, or the switch turned off). Idempotent. */
export const deletePushBodySchema = z.object({ endpoint: z.string().url().max(1000) }).strict();
export type DeletePushBody = z.infer<typeof deletePushBodySchema>;

export const pushOkResponseSchema = z.object({ ok: z.literal(true) }).strict();

/** The team notice types that also buzz the phone (the owner chose: all team events). */
export const PUSH_TEAM_TYPES = ['shared_activity', 'shared_mention', 'shared_turn', 'shared_invited', 'shared_joined', 'shared_suggested', 'shared_removed'] as const;
export type PushTeamType = (typeof PUSH_TEAM_TYPES)[number];

/**
 * The account events that buzz the phone of EVERY dentist (not only team users): a reply from our support team, a payment decided, the plan about to end,
 * a level reached, an invitation reward, a colleague naming you specialist for a stage, a staff role given, a case you follow updated by its sharer (the sharer's name only). All of them are bell notices except
 * `support_reply` (the chat has no bell row: the push is all there is).
 */
export const PUSH_ACCOUNT_TYPES = [
  'support_reply',
  'payment_approved',
  'payment_rejected',
  'subscription_expiring',
  'level_reached',
  'referral_reward',
  'stage_specialist',
  'team_promoted',
  'share_signup',
  'share_updated',
  'share_ask',
] as const;
export type PushAccountType = (typeof PUSH_ACCOUNT_TYPES)[number];

/** Every notice type that buzzes the phone. */
export const PUSH_NOTICE_TYPES = [...PUSH_TEAM_TYPES, ...PUSH_ACCOUNT_TYPES] as const;
export type PushNoticeType = (typeof PUSH_NOTICE_TYPES)[number];

export const isPushTeamType = (type: unknown): type is PushTeamType => (PUSH_TEAM_TYPES as readonly unknown[]).includes(type);

/**
 * What a push carries (JSON, at most a few hundred bytes). Two shapes, both strict:
 *  - a TEAM push: the type, the team-case id, the name of the dentist who acted, optionally the entry kind of a `shared_activity` notice (`comment`, `step`, ...,
 *    so the phone can say "commented" rather than "updated") and the stage id of a mention, and the language;
 *  - an ACCOUNT push: the type and the language, and for `stage_specialist` only the name of the colleague who named you. NOTHING else.
 * The service worker words it from this; it holds no other data. Anything more must pass a privacy review first: never a comment, a stage title, a tooth, the
 * patient, an amount, a plan name, the note of a rejected payment, a message of the support chat, a key.
 */
const lang = z.enum(PUSH_LANGS);

/**
 * PATIENT PUSHES (see patientRetention.ts). The dentist gets a generic `patient_answer` (an answer arrived on a patient's page) or `patient_call` (a patient asked for a call): the type and the language,
 * nothing about the patient. A PATIENT's phone gets `patient_news`: the page id (random, the key to nothing) and the language; the service worker words it ("News about your treatment") and finds the clinic's
 * name and the page's address on the phone itself.
 */
export const PUSH_PATIENT_TYPES = ['patient_answer', 'patient_call', 'patient_low'] as const;
export type PushPatientType = (typeof PUSH_PATIENT_TYPES)[number];
export const patientNewsPayloadSchema = z.object({ type: z.literal('patient_news'), page: z.string().regex(PATIENT_PAGE_ID_RE), lang }).strict();
export type PatientNewsPayload = z.infer<typeof patientNewsPayloadSchema>;
const teamPayloadSchema = z
  .object({
    type: z.enum(PUSH_TEAM_TYPES),
    teamCaseId: z.string().min(1).max(64),
    fromName: z.string().max(120),
    kind: z.string().max(20).optional(),
    stageId: z.string().regex(/^[A-Za-z0-9_:-]{1,40}$/).optional(),
    /** `shared_invited` only: the one-use invitation id, so the tap opens the accept screen (never a key or a patient detail). */
    inviteId: z.string().regex(/^[A-Za-z0-9_-]{16}$/).optional(),
    lang,
  })
  .strict();
const accountPayloadSchema = z
  .object({
    type: z.enum([...PUSH_ACCOUNT_TYPES, ...PUSH_PATIENT_TYPES]),
    /** Only on `stage_specialist` ("Dr X named you specialist for a stage") and `share_updated` ("Dr X updated a case you follow"); never on another account type. */
    fromName: z.string().max(120).optional(),
    lang,
  })
  .strict()
  .refine((p) => p.fromName === undefined || p.type === 'stage_specialist' || p.type === 'share_updated', { path: ['fromName'], message: 'push_field_not_allowed' });
export const pushPayloadSchema = z.union([teamPayloadSchema, accountPayloadSchema, patientNewsPayloadSchema]);
export type PushPayload = z.infer<typeof pushPayloadSchema>;
export type TeamPushPayload = z.infer<typeof teamPayloadSchema>;
export type AccountPushPayload = z.infer<typeof accountPayloadSchema>;

/**
 * Where a tap on the notification goes: the same place the bell sends the same notice (NotificationBell.tsx, `noticeTarget` in billing/logic.ts; a test pins
 * that). Pure, so the service worker's copy and the tests agree. A support reply opens Home, which opens the support chat for `?support=1`.
 */
export function pushLink(p: { type: PushNoticeType | PushPatientType; teamCaseId?: string | undefined; stageId?: string | undefined; inviteId?: string | undefined }): string {
  switch (p.type) {
    case 'support_reply':
      return '/?support=1';
    case 'payment_approved':
    case 'payment_rejected':
    case 'subscription_expiring':
    case 'level_reached':
    case 'referral_reward':
      return '/subscription';
    case 'stage_specialist':
      return '/cases';
    case 'share_signup':
      return '/';
    case 'share_updated':
    case 'patient_answer':
    case 'patient_call':
      return '/cases';
    case 'patient_low':
      return '/feedback';
    case 'share_ask':
      return '/cases';
    case 'team_promoted':
      return '/admin';
    default:
      break;
  }
  if (!p.teamCaseId || p.type === 'shared_removed') return '/cases/shared';
  const base = `/cases/shared/${encodeURIComponent(p.teamCaseId)}`;
  if (p.type === 'shared_invited' && p.inviteId && /^[A-Za-z0-9_-]{16}$/.test(p.inviteId)) return `${base}?invite=${p.inviteId}`;
  if (p.type === 'shared_mention') return p.stageId ? `${base}?tab=journey&comments=${encodeURIComponent(p.stageId)}` : `${base}?tab=journey`;
  if (p.type === 'shared_activity') return `${base}?tab=activity`;
  return `${base}?tab=overview`;
}

/** Error codes of the push routes. */
export const PUSH_ERROR = { endpointInvalid: 'push_endpoint_invalid', unavailable: 'push_unavailable' } as const;
