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

/** A message from the server to a device. Not strict: a newer server may add fields, an older app ignores them. */
export const liveMessageSchema = z.discriminatedUnion('type', [
  /** Sent once when the line opens. `everyMs`: how often the pulse safety check should run while the line is open. */
  z.object({ type: z.literal('hello'), at: z.number().int().min(0), everyMs: z.number().int().min(1000) }),
  /** One part of the account changed (its name and the server's clock; nothing else). */
  z.object({ type: z.literal('changed'), part: pulsePartName, at: z.number().int().min(0) }),
]);
export type LiveMessage = z.infer<typeof liveMessageSchema>;

/** The only message a device may send (besides the `ping` text). Anything else closes the line with LIVE_CLOSE_INVALID_MESSAGE. */
export const liveClientMessageSchema = z.object({
  type: z.literal('identify'),
  deviceId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});
export type LiveClientMessage = z.infer<typeof liveClientMessageSchema>;

/** What the Worker tells the account's object to broadcast (internal: Worker -> object). Part and time only. */
export const liveNudgeSchema = z.object({ part: pulsePartName, at: z.number().int().min(0) }).strict();
export type LiveNudge = z.infer<typeof liveNudgeSchema>;
