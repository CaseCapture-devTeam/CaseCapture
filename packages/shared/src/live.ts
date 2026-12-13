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
 * THE INSTANT MIRROR. Small changes of a case (a tick, a typed word, a chart mark) can travel straight between the dentist's own devices through this line, LOCKED
 * on the sending device with the account's key (see `liveMirrorSchema`). The server only RELAYS the locked text to the account's OTHER open lines: it cannot open it,
 * and it stores nothing, logs nothing and never puts any of it in an address. Google Drive stays the store (the sending device uploads the same version as always;
 * the receiving device treats the mirrored copy as "a newer copy from Drive, seen early"). A device that has no account key sends nothing and ignores what it gets.
 *  - A client sends { type: 'mirror', box, code, at, from } (or the same in up to LIVE_MIRROR_MAX_CHUNKS parts, `n` = [index, total] with a shared random `id`).
 *    `box` is base64url text: the case file without any picture bytes, compressed and locked. `code` is the case's anonymous id (like the removal signal's), `at` its
 *    time, `from` the sending device's random id (the Drive notice's).
 *  - The object hands the same message to every OTHER open socket of the account, byte for byte the validated fields. Nothing else is done with it.
 *  - The server says `mirror: true` in its `hello` when it understands this. A client sends mirrors ONLY to a server that said so (an older server closes the line
 *    for a message it does not know). An older client ignores a mirror it is sent (a message it cannot parse is skipped).
 *
 * CHANGE NOTES (the fast lane). The smallest changes of a case (one tick, one typed word) can travel as a few small NOTES instead of the whole case: each note says "this one point of
 * this case became this" (or "was removed"). The notes of one edit travel together as a batch, LOCKED on the sending device with the account's key exactly like the instant mirror
 * (see `liveNotesSchema`); the server only RELAYS the locked text to the account's OTHER open lines: it cannot open it, and it stores nothing, logs nothing, counts nothing by case and
 * never puts any of it in an address. The plain envelope holds the case's anonymous code, the sending device's random id and the first and last number of the batch (a device numbers its
 * own notes 1, 2, 3 ...; a receiver that sees a number missing knows it missed something and asks Google Drive, where each device also keeps its notes in small files of the dentist's own).
 *  - The server says `notes: true` in its `hello` when it understands this. A client sends notes ONLY to a server that said so. An older client ignores a notes message (a message it cannot parse is skipped).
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

/** One message of the instant mirror may not be larger than this many characters in all (the server drops a bigger frame without a word). */
export const LIVE_MIRROR_MAX_FRAME_CHARS = 256 * 1024;
/** The locked text of one message (the case is split into at most LIVE_MIRROR_MAX_CHUNKS of these; a case that needs more is not mirrored: Drive carries it). */
export const LIVE_MIRROR_MAX_BOX_CHARS = 240_000;
export const LIVE_MIRROR_MAX_CHUNKS = 4;
/** The server lets one line send this many mirror messages a minute (and a burst of LIVE_MIRROR_BURST); the rest are dropped without a word. */
export const LIVE_MIRROR_PER_MINUTE = 120;
export const LIVE_MIRROR_BURST = 20;
/** Chunks of one locked text are put back together within this long, or dropped. */
export const LIVE_MIRROR_ASSEMBLE_MS = 10_000;

/** One notes message may carry at most this many characters of locked text (a batch that is bigger is not sent live: Google Drive carries it). */
export const LIVE_NOTES_MAX_BOX_CHARS = 120_000;
/** The server lets one line send this many notes messages a minute (and a burst of LIVE_NOTES_BURST); the rest are dropped without a word. */
export const LIVE_NOTES_PER_MINUTE = 600;
export const LIVE_NOTES_BURST = 60;
/** The largest number a device may put in a batch range (guards the envelope; a device numbers its notes from 1). */
export const LIVE_NOTES_MAX_SEQ = 2 ** 40;

/** The fields every mirror message has, in either direction. */
const mirrorFields = {
  type: z.literal('mirror'),
  /** The locked case file (base64url): never readable by the server. */
  box: z.string().min(1).max(LIVE_MIRROR_MAX_BOX_CHARS).regex(/^[A-Za-z0-9_-]+$/),
  /** The case's anonymous id (`syncId`), the very one the removal signal and the Drive notice use. */
  code: z.string().uuid(),
  /** The case's `updatedAt` in this version. */
  at: z.number().int().min(0),
  /** The sending device's random id (the Drive notice's `from`). */
  from: liveDeviceId,
  /** Part `n[0]` (counting from 0) of `n[1]` parts of one locked text; the parts share `id`. */
  n: z.tuple([z.number().int().min(0).max(LIVE_MIRROR_MAX_CHUNKS - 1), z.number().int().min(2).max(LIVE_MIRROR_MAX_CHUNKS)]).optional(),
  id: z.string().regex(/^[A-Za-z0-9_-]{8,32}$/).optional(),
};
const mirrorShape = (m: { n?: [number, number] | undefined; id?: string | undefined }): boolean => (m.n === undefined) === (m.id === undefined) && (m.n === undefined || m.n[0] < m.n[1]);

/** A mirror message going from a device to the server: strict (nothing can ride along). */
export const liveMirrorSchema = z.object(mirrorFields).strict().refine(mirrorShape, { message: 'chunk fields must come together' });
export type LiveMirror = z.infer<typeof liveMirrorSchema>;
/** The same on its way to a device: not strict (a newer server may add fields; an older app ignores them). */
const liveMirrorFromServer = z.object(mirrorFields).refine(mirrorShape, { message: 'chunk fields must come together' });

/** The fields every notes message has, in either direction. */
const notesFields = {
  type: z.literal('notes'),
  /** The locked batch of notes (base64url): never readable by the server. */
  box: z.string().min(1).max(LIVE_NOTES_MAX_BOX_CHARS).regex(/^[A-Za-z0-9_-]+$/),
  /** The case's anonymous id (`syncId`), the very one the mirror and the removal signal use. */
  code: z.string().uuid(),
  /** The sending device's random id (the Drive notice's `from`). */
  from: liveDeviceId,
  /** The numbers of the first and the last note of the batch, counted by the sending device. */
  first: z.number().int().min(1).max(LIVE_NOTES_MAX_SEQ),
  last: z.number().int().min(1).max(LIVE_NOTES_MAX_SEQ),
};
const notesShape = (m: { first: number; last: number }): boolean => m.first <= m.last;

/** A notes message going from a device to the server: strict (nothing can ride along). */
export const liveNotesSchema = z.object(notesFields).strict().refine(notesShape, { message: 'first must not be after last' });
export type LiveNotes = z.infer<typeof liveNotesSchema>;
/** The same on its way to a device: not strict (a newer server may add fields; an older app ignores them). */
const liveNotesFromServer = z.object(notesFields).refine(notesShape, { message: 'first must not be after last' });

/** A message from the server to a device. Not strict: a newer server may add fields, an older app ignores them. */
export const liveMessageSchema = z.discriminatedUnion('type', [
  /**
   * Sent once when the line opens. `everyMs`: how often the pulse safety check should run while the line is open. `mirror: true`: this server relays the instant mirror.
   * `build`: the id of the deployment that runs this line (the same id the pulse carries). After a deploy every open line drops and comes back, so each device learns of a newer
   * version the moment it reconnects, without waiting for the next pulse. Not account data: the same text for everybody.
   */
  z.object({ type: z.literal('hello'), at: z.number().int().min(0), everyMs: z.number().int().min(1000), mirror: z.boolean().optional(), notes: z.boolean().optional(), build: z.string().min(1).max(80).optional() }),
  /** Another device's locked case copy (see THE INSTANT MIRROR). */
  liveMirrorFromServer,
  /** Another device's locked batch of change notes (see CHANGE NOTES). */
  liveNotesFromServer,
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

/** `identify`: "I am device X" (sent once after the line opens). */
export const liveIdentifySchema = z.object({
  type: z.literal('identify'),
  deviceId: liveDeviceId,
});
/**
 * What a device may send (besides the `ping` text): `identify`, and the instant mirror. A line that sends something that is not JSON, or an `identify` that is
 * malformed, is closed with LIVE_CLOSE_INVALID_MESSAGE; a message of a type this server does not know (from a newer app) is ignored, never a reason to close.
 */
export const liveClientMessageSchema = z.discriminatedUnion('type', [liveIdentifySchema, liveMirrorSchema, liveNotesSchema]);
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
