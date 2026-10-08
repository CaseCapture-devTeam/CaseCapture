import { z } from 'zod';

/**
 * Phone notifications (Web Push) for team cases: the CONTRACT the API and the web app both code against. It imports nothing from either.
 *
 * A device that the dentist allowed registers its push SUBSCRIPTION (the browser's endpoint URL + the two keys of that subscription) with
 * `PUT /v1/me/push`; the server keeps one row per endpoint and, whenever it writes a team notice for that dentist, also sends a push to
 * every device of theirs. Signing out, or switching the phone's alerts off, removes the row (`DELETE /v1/me/push`).
 *
 * Privacy: a push carries exactly what a team notice carries and nothing else: the notice type, the team-case id, the name of the dentist
 * who acted, the stage id for a mention (structural, e.g. `p:1`) and the language to word it in. Never a comment, a stage name, a tooth, the
 * patient or the case key (the server cannot read any of those anyway). The payload is encrypted to the device by the Web Push standard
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
export const PUSH_NOTICE_TYPES = ['shared_activity', 'shared_mention', 'shared_turn', 'shared_invited', 'shared_joined', 'shared_suggested', 'shared_removed'] as const;
export type PushNoticeType = (typeof PUSH_NOTICE_TYPES)[number];

/**
 * What a push carries (JSON, at most a few hundred bytes). `kind` is the entry kind of a `shared_activity` notice (`comment`, `step`, ...), so
 * the phone can say "commented" rather than "updated". The service worker words it from this; it holds no other data.
 */
export const pushPayloadSchema = z
  .object({
    type: z.enum(PUSH_NOTICE_TYPES),
    teamCaseId: z.string().min(1).max(64),
    fromName: z.string().max(120),
    kind: z.string().max(20).optional(),
    stageId: z.string().regex(/^[A-Za-z0-9_:-]{1,40}$/).optional(),
    lang: z.enum(PUSH_LANGS),
  })
  .strict();
export type PushPayload = z.infer<typeof pushPayloadSchema>;

/** Where a tap on the notification goes (the same places the bell links to). Pure, so the service worker's copy and the tests agree. */
export function pushLink(p: Pick<PushPayload, 'type' | 'teamCaseId' | 'stageId'>): string {
  const base = `/cases/shared/${encodeURIComponent(p.teamCaseId)}`;
  if (p.type === 'shared_removed') return '/cases/shared';
  if (p.type === 'shared_mention') return p.stageId ? `${base}?tab=journey&comments=${encodeURIComponent(p.stageId)}` : `${base}?tab=journey`;
  if (p.type === 'shared_activity') return `${base}?tab=activity`;
  return `${base}?tab=overview`;
}

/** Error codes of the push routes. */
export const PUSH_ERROR = { endpointInvalid: 'push_endpoint_invalid', unavailable: 'push_unavailable' } as const;
