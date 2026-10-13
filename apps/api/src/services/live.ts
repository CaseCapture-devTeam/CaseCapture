import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context, MiddlewareHandler } from 'hono';
import { LIVE_TICKET_TTL_S, liveDeviceId, type CaseSignal, type DriveBeatBody, type LiveCaseSignal, type LiveNudge, type LiveTicketResponse, type PulsePartName } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import type { JsonCache } from './cache.js';

/**
 * THE LIVE LINE, Worker side (the object itself is src/live/accountLine.ts; the message shapes are packages/shared/src/live.ts).
 *
 *  - NUDGES. A writer that changes a part of an account calls `emitNudge(userId, part)` (no database call, no waiting). The app-wide middleware below hands what
 *    collected during the request to the account's object AFTER the handler has answered (Workers: `ctx.waitUntil`), so a nudge never delays an answer, never
 *    adds a database call, and a failure never fails the request. Same idea as the push outbox (pushOutbox.ts): the service deep in the request does not know the
 *    request. Outside a request (the daily cron, a plain service test) there is no outbox and `emitNudge` does nothing; the pulse safety check covers those.
 *    The same part twice for the same account in one request is sent once. Without the ACCOUNT_LINE binding (tests, local development) nothing is sent.
 *  - TICKETS. A browser WebSocket cannot send a login header, so a signed-in device first asks POST /v1/me/live-ticket for a one-use token (kept in KV for
 *    60 seconds) and opens GET /v1/me/live?ticket=...
 *
 * PRIVACY: what leaves for the object is `{ part, at }` and nothing else (checked by the object's schema as well).
 */

/** The part of a Durable Object namespace the Worker uses (so this file needs no Workers types). */
export interface LineNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
}

/** What a `drive` nudge may name besides the part (case codes, times, whether the library changed, and the sending device's id: nothing else). */
export type NudgeDetail = Pick<DriveBeatBody, 'cases' | 'library' | 'from'>;

interface Pending {
  userId: string;
  part: PulsePartName;
  detail?: NudgeDetail;
}

const outbox = new AsyncLocalStorage<Map<string, Pending>>();

/** Called by a writer once its change is in the batch it is about to run: "this part of this account changed". A no-op outside a request. */
export function emitNudge(userId: string, part: PulsePartName, detail?: NudgeDetail): void {
  outbox.getStore()?.set(`${userId}|${part}`, { userId, part, ...(detail ? { detail } : {}) });
}

/** Tell one account's line that a part changed. Never throws, never waits longer than the call itself. */
export async function nudge(line: LineNamespaceLike | undefined, userId: string, part: PulsePartName, at: number, detail?: NudgeDetail): Promise<void> {
  if (!line) return;
  try {
    const body: LiveNudge = { part, at, ...(detail?.cases ? { cases: detail.cases } : {}), ...(detail?.library !== undefined ? { library: detail.library } : {}), ...(detail?.from ? { from: detail.from } : {}) };
    const stub = line.get(line.idFromName(userId));
    const res = await stub.fetch('https://line/nudge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    // The answer is small JSON; read it so the connection is released.
    await res.text().catch(() => undefined);
  } catch {
    // The line is a convenience: the pulse safety check finds the change anyway.
  }
}

/** The function that sends what a request collected. It returns at once; the sends are handed to the runtime. */
export function createNudgeDispatcher(deps: AppDeps): (c: Context, pending: readonly Pending[]) => void {
  return (c, pending) => {
    const line = deps.line;
    if (!line || pending.length === 0) return;
    const at = deps.now();
    const task = Promise.allSettled(pending.map((p) => nudge(line, p.userId, p.part, at, p.detail)));
    if (deps.defer) {
      deps.defer(task);
      return;
    }
    try {
      c.executionCtx.waitUntil(task);
    } catch {
      // No ExecutionContext (Node, tests): the promise simply runs on. `nudge` never rejects.
    }
  };
}

/** Gives every request its outbox and sends what collected once the handler is done. `dispatch` never throws. */
export function nudgeOutboxMiddleware(dispatch: (c: Context, pending: readonly Pending[]) => void): MiddlewareHandler {
  return async (c, next) => {
    const pending = new Map<string, Pending>();
    try {
      await outbox.run(pending, next);
    } finally {
      if (pending.size > 0) dispatch(c, [...pending.values()]);
    }
  };
}

// ---------------------------------------------------------------- the removal signal

/** The sending device from the `X-Team-Device` header, or null when it is missing or not a device id. */
export function senderDevice(header: string | undefined | null): string | null {
  return header != null && liveDeviceId.safeParse(header).success ? header : null;
}

/**
 * POST /v1/me/case-signal: relay "this case was trashed / restored / deleted" to the account's OTHER open lines. What leaves for the object is the case's anonymous code,
 * one word, a time and the sender's device id, and nothing is stored anywhere (no database, no cache). Returns how many lines it was sent to; 0 when there is no line
 * binding or the object could not be reached (the Drive pass carries the removal anyway). Never throws.
 */
export async function relayCaseSignal(line: LineNamespaceLike | undefined, userId: string, signal: CaseSignal, from: string | null): Promise<number> {
  if (!line) return 0;
  try {
    const body: LiveCaseSignal = { code: signal.code, action: signal.action, at: signal.at, from };
    const stub = line.get(line.idFromName(userId));
    const res = await stub.fetch('https://line/signal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const answer = (await res.json().catch(() => null)) as { delivered?: unknown } | null;
    return typeof answer?.delivered === 'number' ? answer.delivered : 0;
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------- tickets

const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;
const ticketKey = (ticket: string) => `live:${ticket}`;

function randomTicket(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A one-use ticket for `userId`: 32 random bytes, kept for LIVE_TICKET_TTL_S seconds. Nothing in the database. */
export async function issueLiveTicket(cache: JsonCache, userId: string, now: number): Promise<LiveTicketResponse> {
  const ticket = randomTicket();
  await cache.put(ticketKey(ticket), JSON.stringify({ userId }), LIVE_TICKET_TTL_S);
  return { ticket, expiresAt: now + LIVE_TICKET_TTL_S * 1000 };
}

/** The user a ticket was issued to, or null (unknown, used, expired, malformed). The ticket is deleted when found: it works once. One read and one delete. */
export async function redeemLiveTicket(cache: JsonCache, ticket: string | null | undefined): Promise<string | null> {
  if (!ticket || !TICKET_RE.test(ticket)) return null;
  const stored = await cache.get(ticketKey(ticket));
  if (stored === null) return null;
  await cache.delete(ticketKey(ticket));
  try {
    const userId = (JSON.parse(stored) as { userId?: unknown }).userId;
    return typeof userId === 'string' && userId.length > 0 ? userId : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- opening the line

const problem = (status: number, code: string, message: string) => new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/**
 * GET /v1/me/live?ticket=...: check the ticket and hand the WebSocket to the account's object. No login header is possible on a browser WebSocket, the ticket is
 * the proof. 400 when it is not a WebSocket upgrade, 401 for a missing, used, expired or unknown ticket. The Worker calls this directly for upgrades (before the
 * Hono app), because the app's header middleware would copy the 101 answer; the Hono route of the same path serves everything else (and the tests).
 */
export async function connectLine(deps: { cache: JsonCache; line?: LineNamespaceLike }, request: Request): Promise<Response> {
  if ((request.headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') return problem(400, 'bad_request', 'This address opens a live connection (WebSocket).');
  const userId = await redeemLiveTicket(deps.cache, new URL(request.url).searchParams.get('ticket'));
  if (!userId) return problem(401, 'unauthorized', 'The live ticket is missing, used or expired.');
  if (!deps.line) return problem(503, 'unavailable', 'The live connection is not available.');
  const stub = deps.line.get(deps.line.idFromName(userId));
  return stub.fetch('https://line/connect', { headers: { upgrade: 'websocket', 'x-user-id': userId } });
}
