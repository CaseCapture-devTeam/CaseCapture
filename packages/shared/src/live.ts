import { z } from 'zod';
import { pulsePartName } from './pulse.js';

/**
 * THE LIVE LINE. A dentist's open devices keep one WebSocket each to a small object on the server (one per account). When something changes the server says,
 * in one short message, WHICH PART changed, and the other devices refresh just that part at once instead of waiting for their next pulse (GET /v1/me/pulse).
 *
 * PRIVACY: a message carries only the name of a part (the same names the pulse uses) and a time. Never content, never a case id, never anything readable.
 *
 * HOW A DEVICE USES IT
 *  1. While the app is open and the user is signed in: POST /v1/me/live-ticket (with the normal login) -> { ticket, expiresAt }. A ticket works ONCE and for
 *     LIVE_TICKET_TTL_S seconds (a browser WebSocket cannot send a login header, so the ticket is the proof, carried in the address).
 *  2. Open `wss://<same origin>/v1/me/live?ticket=<ticket>`. Optional: right after it opens, send { type: 'identify', deviceId } (see liveClientMessageSchema)
 *     so the server can tell this device's old, half-dead socket from a second device.
 *  3. The server sends { type: 'hello', at, everyMs } once. While the line is open the pulse becomes a rare safety check: ask it every `everyMs`
 *     (LIVE_SAFETY_EVERY_MS by default) instead of every 20 s, and do one pulse right away on hello (a change may have happened while the line was down).
 *  4. For every { type: 'changed', part, at }: refresh that part exactly as if the pulse's fingerprint for it had moved (build -> offer the update bar, prefs ->
 *     pull preferences, drive -> look at Drive soon, ...). Several messages for the same part inside a short time can be merged into one refresh.
 *  5. Keep the line alive: send the text `ping` every LIVE_PING_EVERY_MS. The server answers `pong` without waking its object (it costs nothing). Not
 *     answered in time (twice LIVE_PING_EVERY_MS), or the socket closes or errors: treat the line as down.
 *  6. When the line is down: the pulse goes back to its normal 20 s at once, and the device reconnects (a new ticket each time) with back-off 1 s, 2 s, 4 s ...
 *     up to LIVE_RECONNECT_MAX_MS, plus a little random spread. Close code 4001 = this socket was replaced because the account has too many open lines
 *     (or the same device opened a newer one): do not fight over it, reconnect only after the max back-off. Code 4003 = the server did not understand a message.
 *  7. A hidden or long-idle app may close the line to save battery and reconnect when it is visible again; the pulse safety check covers the gap.
 *
 * THE REMOVAL SIGNAL. A case removed on one device (moved to the trash, brought back, or deleted for good) must disappear from the dentist's other devices AT ONCE;
 * Google Drive alone takes 20 s to minutes. So the device that did it also sends POST /v1/me/case-signal { code, action, at } (see caseSignalSchema), and the
 * server relays `{ type: 'case', code, action, at, from? }` to every OTHER open line of the account.
 *  - `code` is the case's ANONYMOUS id (the random UUID the app keeps for it, never the local id, never a name, a photo or a note), `action` is one word,
 *    `at` is the time the action was stamped on the sender (the same stamp its trash fields / deletion note carry, so both sides agree).
 *  - The server stores NOTHING: no database row, no cache entry. It forwards what it got to the open sockets of the account and forgets it.
 *  - `from` is the sender's device id (the X-Team-Device header) when known; the sender's own line is skipped. A receiver that is the sender ignores it as well.
 *  - A receiver finds its case by `code`, applies the action exactly as the Drive pass would (older than what it knows -> ignored; same twice -> no change),
 *    and looks at Drive once so that Drive confirms it. A code it does not know is ignored (the Drive pass brings the state). A device that was offline
 *    simply never hears it: Drive and the pulse remain the safety net.
 *
 * THE DRIVE NOTICE NAMES THE CASE. `POST /v1/me/drive-beat` ("my Google Drive changed") may carry a small body (see driveBeatBodySchema): the anonymous codes of the cases
 * whose file was just put into Drive with the time of that version, whether the library file changed too, and a random id of the sending device. The live message
 * `{ type: 'changed', part: 'drive' }` then carries the same optional fields. A device that finds all the named codes among its own cases fetches just those cases from
 * Drive instead of looking at everything; no `cases` means "something changed, look at everything". An older app sends no body and ignores the extra fields. The server keeps
 * nothing of it but the time (as before): the codes only travel to the account's open lines.
 */

/** The text a device sends to keep the line alive, and what the server answers (auto-response: it never wakes the object). */
export const LIVE_PING_TEXT = 'ping';
export const LIVE_PONG_TEXT = 'pong';
export const LIVE_PING_EVERY_MS = 25_000;
/** A ticket for opening the line lives this long (and works once). */
export const LIVE_TICKET_TTL_S = 60;
/** While the line is open the pulse runs this often (a safety check, in case a message was lost). */
export const LIVE_SAFETY_EVERY_MS = 300_000;
/** Reconnect back-off: starts at the minimum, doubles, stops at the maximum. */
export const LIVE_RECONNECT_MIN_MS = 1_000;
export const LIVE_RECONNECT_MAX_MS = 60_000;
/** How many open lines one account may have; the oldest is closed with LIVE_CLOSE_REPLACED when a new one arrives. */
export const LIVE_MAX_SOCKETS = 12;
export const LIVE_CLOSE_REPLACED = 4001;
export const LIVE_CLOSE_INVALID_MESSAGE = 4003;

/** Answer of POST /v1/me/live-ticket. */
export const liveTicketResponseSchema = z.object({
  ticket: z.string().min(16).max(200),
  /** The server's clock (ms) after which the ticket no longer works. */
  expiresAt: z.number().int().min(0),
});
export type LiveTicketResponse = z.infer<typeof liveTicketResponseSchema>;

/** What was done to the case: moved to the trash, brought back from it, or deleted for good. */
export const caseSignalAction = z.enum(['trashed', 'restored', 'deleted']);
export type CaseSignalAction = z.infer<typeof caseSignalAction>;

/** A device id as the live line knows it (the same shape as `identify`). */
export const liveDeviceId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Body of POST /v1/me/case-signal: a case code and the action (and when), nothing else. */
export const caseSignalSchema = z.object({ code: z.string().uuid(), action: caseSignalAction, at: z.number().int().min(0) }).strict();
export type CaseSignal = z.infer<typeof caseSignalSchema>;

/** Answer of POST /v1/me/case-signal: how many open lines it was sent to. */
export const caseSignalResponseSchema = z.object({ ok: z.literal(true), delivered: z.number().int().min(0) });
export type CaseSignalResponse = z.infer<typeof caseSignalResponseSchema>;

/** At most this many cases are named in one notice (more are not named: the receiving device then looks at everything). */
export const DRIVE_BEAT_MAX_CASES = 20;
/** One case in a Drive notice, going out of a device: the case's anonymous code and the time (`updatedAt`) of the version that was put into Drive. */
export const driveBeatCaseSchema = z.object({ code: z.string().uuid(), at: z.number().int().min(0) }).strict();
export type DriveBeatCase = z.infer<typeof driveBeatCaseSchema>;
/**
 * Body of POST /v1/me/drive-beat. Every field is optional (an older app sends no body at all). Strict on purpose: anything else in it (a name, a note) makes the server
 * ignore the whole body and treat the request as the plain "my Drive changed" it always was.
 */
export const driveBeatBodySchema = z
  .object({
    /** The cases whose file was just put into Drive (their anonymous codes). Absent: something else changed too, or it is not known which: look at everything. */
    cases: z.array(driveBeatCaseSchema).max(DRIVE_BEAT_MAX_CASES).optional(),
    /** The library file (templates, learned words) was put into Drive too. */
    library: z.boolean().optional(),
    /** A random id this device made for itself (kept on the device), so it can tell its own notice from another device's. */
    from: liveDeviceId.optional(),
  })
  .strict();
export type DriveBeatBody = z.infer<typeof driveBeatBodySchema>;
/** The same on its way to a device: not strict inside (a newer server may add fields; an older app ignores them). */
const liveBeatCaseSchema = z.object({ code: z.string().uuid(), at: z.number().int().min(0) });

/** A message from the server to a device. Not strict: a newer server may add fields, an older app ignores them. */
export const liveMessageSchema = z.discriminatedUnion('type', [
  /** Sent once when the line opens. `everyMs`: how often the pulse safety check should run while the line is open. */
  z.object({ type: z.literal('hello'), at: z.number().int().min(0), everyMs: z.number().int().min(1000) }),
  /** One part of the account changed (its name and the server's clock; nothing else). */
  z.object({
    type: z.literal('changed'),
    part: pulsePartName,
    at: z.number().int().min(0),
    /** Only on `drive`: which cases were just put into Drive, whether the library was too, and which device did it (see THE DRIVE NOTICE NAMES THE CASE). */
    cases: z.array(liveBeatCaseSchema).max(DRIVE_BEAT_MAX_CASES).optional(),
    library: z.boolean().optional(),
    from: liveDeviceId.optional(),
  }),
  /** A case was removed / brought back / deleted for good on another device (see THE REMOVAL SIGNAL above). `code` is the case's anonymous id. */
  z.object({ type: z.literal('case'), code: z.string().uuid(), action: caseSignalAction, at: z.number().int().min(0), from: liveDeviceId.optional() }),
]);
export type LiveMessage = z.infer<typeof liveMessageSchema>;

/** The only message a device may send (besides the `ping` text). Anything else closes the line with LIVE_CLOSE_INVALID_MESSAGE. */
export const liveClientMessageSchema = z.object({
  type: z.literal('identify'),
  deviceId: liveDeviceId,
});
export type LiveClientMessage = z.infer<typeof liveClientMessageSchema>;

/** What the Worker tells the account's object to broadcast (internal: Worker -> object). Part and time only. */
export const liveNudgeSchema = z
  .object({
    part: pulsePartName,
    at: z.number().int().min(0),
    // (Only for `drive`: what the notice names. Codes, times and the sending device's id; nothing else can ride along.)
    cases: z.array(driveBeatCaseSchema).max(DRIVE_BEAT_MAX_CASES).optional(),
    library: z.boolean().optional(),
    from: liveDeviceId.optional(),
  })
  .strict();
export type LiveNudge = z.infer<typeof liveNudgeSchema>;

/** What the Worker tells the account's object to relay for a removal (internal: Worker -> object). `from`: the sending device, or null when unknown. */
export const liveCaseSignalSchema = caseSignalSchema.extend({ from: liveDeviceId.nullable() }).strict();
export type LiveCaseSignal = z.infer<typeof liveCaseSignalSchema>;
