import {
  LIVE_CLOSE_INVALID_MESSAGE,
  LIVE_CLOSE_REPLACED,
  LIVE_MAX_SOCKETS,
  LIVE_MIRROR_BURST,
  LIVE_MIRROR_MAX_FRAME_CHARS,
  LIVE_MIRROR_PER_MINUTE,
  LIVE_NOTES_BURST,
  LIVE_NOTES_PER_MINUTE,
  LIVE_PING_TEXT,
  LIVE_PONG_TEXT,
  LIVE_SAFETY_EVERY_MS,
  liveCaseSignalSchema,
  liveIdentifySchema,
  liveMirrorSchema,
  liveNotesSchema,
  liveNudgeSchema,
  type LiveMessage,
} from '@casecapture/shared';

/**
 * THE ACCOUNT LINE: one Durable Object per account (`idFromName(userId)`), holding the open WebSockets of that dentist's devices.
 * It uses the WebSocket HIBERNATION API: the sockets stay connected while the object itself is evicted from memory, so an idle line costs nothing.
 * (`ping` is answered by the platform itself through the auto-response pair, which does not wake the object either.)
 *
 * It holds NO data of the account: it never reads the database, stores nothing, and what it sends is only `{ type: 'changed', part, at }` or a removal signal `{ type: 'case', code, action, at, from? }` (an anonymous case code and one word;
 * see packages/shared/src/live.ts). The Worker has already checked who the user is (ticket) and says so in `x-user-id`; the object is addressed by that id.
 *
 * Calls over `fetch` (internal only; the Worker is the only caller):
 *   GET  /connect  (Upgrade: websocket)  open a line for a device
 *   POST /nudge    { part, at }          tell every open line of the account "this part changed"
 *   POST /signal   { code, action, at, from }  relay a removal ("this case was trashed / restored / deleted") to every open line EXCEPT the sender's device;
 *                                         the message is built from those fields only and nothing is stored. Answers { ok: true, delivered }.
 *   GET  /count                          how many lines are open (tests, console)
 *
 * THE INSTANT MIRROR (a message a device sends over its own line, see packages/shared/src/live.ts): the object hands the validated message, unchanged, to every OTHER open
 * socket of this account and does NOTHING else with it: no storage write, no log line, no alarm, no memory kept (only a counter of how many messages one socket sent
 * lately, to cap them). What it relays is locked on the sending device with the account's key; the object cannot open it.
 *
 * CHANGE NOTES (the fast lane): a `notes` message is relayed exactly like a mirror (handed, unchanged, to every OTHER open socket; nothing stored, logged or kept) but on a bucket of its own, because a busy minute of typing
 * is many small messages. The batch inside is locked on the sending device with the account's key; the object cannot open it.
 *
 * The Cloudflare types are described here in the few members used, so this file (and its tests) needs no Workers type package and no `cloudflare:workers` import.
 */

/** The server half of a WebSocket as the hibernation API gives it. */
export interface LineSocket {
  send(message: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

/** The part of `DurableObjectState` this class uses. */
export interface LineState {
  acceptWebSocket(socket: LineSocket): void;
  getWebSockets(): LineSocket[];
  setWebSocketAutoResponse(pair: unknown): void;
}

/** The workerd globals, injectable so a test can run the class on plain Node. */
export interface LinePlatform {
  /** `new WebSocketPair()`: the end given to the device (`client`) and the end the object keeps (`server`). */
  newPair(): { client: unknown; server: LineSocket };
  /** `new WebSocketRequestResponsePair(request, response)`. */
  newAutoResponse(request: string, response: string): unknown;
  /** A 101 answer carrying the client end (`new Response(null, { status: 101, webSocket })`). */
  upgradeResponse(client: unknown): Response;
  now(): number;
}

const workerdPlatform: LinePlatform = {
  newPair() {
    const g = globalThis as unknown as { WebSocketPair: new () => Record<'0' | '1', unknown> };
    const pair = new g.WebSocketPair();
    return { client: pair[0], server: pair[1] as LineSocket };
  },
  newAutoResponse(request, response) {
    const g = globalThis as unknown as { WebSocketRequestResponsePair: new (a: string, b: string) => unknown };
    return new g.WebSocketRequestResponsePair(request, response);
  },
  upgradeResponse(client) {
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  },
  now: () => Date.now(),
};

/** What is kept with each socket while the object sleeps (a few bytes, never data of the account). */
interface Attachment {
  deviceId?: string;
}

/** A message that is not a mirror is tiny (`identify`); anything longer that is not a mirror is not ours. */
const MAX_CLIENT_MESSAGE_CHARS = 512;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function attachmentOf(socket: LineSocket): Attachment {
  try {
    const value = socket.deserializeAttachment();
    return value && typeof value === 'object' ? (value as Attachment) : {};
  } catch {
    return {};
  }
}

function closeQuietly(socket: LineSocket, code: number, reason: string): void {
  try {
    socket.close(code, reason);
  } catch {
    // Already closed.
  }
}

export class AccountLine {
  private readonly build: string | null;

  constructor(
    private readonly ctx: LineState,
    env?: unknown,
    private readonly platform: LinePlatform = workerdPlatform,
  ) {
    const build = (env as { BUILD_ID?: unknown } | undefined)?.BUILD_ID;
    // The id of the running deployment, told to every device on connect (see `hello.build` in packages/shared/src/live.ts). Not account data.
    this.build = typeof build === 'string' && build !== '' && build !== 'dev' && build.length <= 80 ? build : null;
    // `ping` -> `pong` is answered by the runtime without waking this object.
    ctx.setWebSocketAutoResponse(platform.newAutoResponse(LIVE_PING_TEXT, LIVE_PONG_TEXT));
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/connect' && request.method === 'GET') return this.connect(request);
    if (path === '/nudge' && request.method === 'POST') return this.nudge(request);
    if (path === '/signal' && request.method === 'POST') return this.signal(request);
    if (path === '/count' && request.method === 'GET') return json({ count: this.ctx.getWebSockets().length });
    return json({ error: 'not_found' }, 404);
  }

  private connect(request: Request): Response {
    if ((request.headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') return json({ error: 'expected_websocket' }, 426);
    if (!request.headers.get('x-user-id')) return json({ error: 'missing_user' }, 400);

    // Room for the new line: at most LIVE_MAX_SOCKETS per account, the oldest ones are closed (they were opened first).
    const open = this.ctx.getWebSockets();
    const excess = open.length - (LIVE_MAX_SOCKETS - 1);
    for (let i = 0; i < excess; i++) closeQuietly(open[i]!, LIVE_CLOSE_REPLACED, 'too many lines');

    const { client, server } = this.platform.newPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({} satisfies Attachment);
    // `mirror: true` / `notes: true`: this object relays the instant mirror and change notes (a device sends them only to a server that says so).
    const hello: LiveMessage = { type: 'hello', at: this.platform.now(), everyMs: LIVE_SAFETY_EVERY_MS, mirror: true, notes: true, ...(this.build ? { build: this.build } : {}) };
    server.send(JSON.stringify(hello));
    return this.platform.upgradeResponse(client);
  }

  private async nudge(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'invalid_nudge' }, 400);
    }
    const parsed = liveNudgeSchema.safeParse(body);
    if (!parsed.success) return json({ error: 'invalid_nudge' }, 400);
    // The message is built from the two validated fields only: nothing else can ride along.
    const { part, at, cases, library, from } = parsed.data;
    const message: LiveMessage = { type: 'changed', part, at, ...(cases ? { cases } : {}), ...(library !== undefined ? { library } : {}), ...(from ? { from } : {}) };
    const text = JSON.stringify(message);
    let sent = 0;
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
        sent++;
      } catch {
        // A socket that is already gone: the runtime reports it through webSocketClose / webSocketError.
      }
    }
    return json({ sent });
  }

  private async signal(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: 'invalid_signal' }, 400);
    }
    const parsed = liveCaseSignalSchema.safeParse(body);
    if (!parsed.success) return json({ error: 'invalid_signal' }, 400);
    const { code, action, at, from } = parsed.data;
    // Built from the validated fields only; nothing is kept after the send.
    const message: LiveMessage = { type: 'case', code, action, at, ...(from ? { from } : {}) };
    const text = JSON.stringify(message);
    let delivered = 0;
    for (const socket of this.ctx.getWebSockets()) {
      // The device that did it already knows: its own line is skipped (a line that never said which device it is cannot be told apart and gets it).
      if (from && attachmentOf(socket).deviceId === from) continue;
      try {
        socket.send(text);
        delivered++;
      } catch {
        // A socket that is already gone: the runtime reports it through webSocketClose / webSocketError.
      }
    }
    return json({ ok: true, delivered });
  }

  /**
   * How many mirror messages each socket may still send right now (a token bucket: LIVE_MIRROR_BURST at most, refilled at LIVE_MIRROR_PER_MINUTE a minute). Kept in memory
   * only, per socket object: when the object wakes up after a sleep the buckets are simply full again, which is harmless. `dropped` is a bare count for tests.
   */
  private readonly buckets = new WeakMap<LineSocket, { tokens: number; at: number }>();
  dropped = 0;

  private readonly noteBuckets = new WeakMap<LineSocket, { tokens: number; at: number }>();

  private take(buckets: WeakMap<LineSocket, { tokens: number; at: number }>, socket: LineSocket, burst: number, perMinute: number): boolean {
    const now = this.platform.now();
    const have = buckets.get(socket) ?? { tokens: burst, at: now };
    const refilled = Math.min(burst, have.tokens + (Math.max(0, now - have.at) * perMinute) / 60_000);
    if (refilled < 1) {
      buckets.set(socket, { tokens: refilled, at: now });
      return false;
    }
    buckets.set(socket, { tokens: refilled - 1, at: now });
    return true;
  }

  private allow(socket: LineSocket): boolean {
    return this.take(this.buckets, socket, LIVE_MIRROR_BURST, LIVE_MIRROR_PER_MINUTE);
  }

  private allowNotes(socket: LineSocket): boolean {
    return this.take(this.noteBuckets, socket, LIVE_NOTES_BURST, LIVE_NOTES_PER_MINUTE);
  }

  /** Called by the runtime for each text/binary message a device sends (`ping` never gets here: it is auto-answered). */
  webSocketMessage(socket: LineSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    // Bigger than any message of ours can be: dropped without a word (the line stays; nothing of it is read).
    if (message.length > LIVE_MIRROR_MAX_FRAME_CHARS) {
      this.dropped++;
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(message);
    } catch {
      return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    }
    const type = body !== null && typeof body === 'object' ? (body as { type?: unknown }).type : undefined;
    if (typeof type !== 'string') return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    if (type === 'mirror') return this.relayMirror(socket, body);
    if (type === 'notes') return this.relayNotes(socket, body);
    if (type !== 'identify') return; // a message type this server does not know (a newer app): ignored, the line stays
    const parsed = message.length > MAX_CLIENT_MESSAGE_CHARS ? null : liveIdentifySchema.safeParse(body);
    if (!parsed || !parsed.success) return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    // "I am device X": an older line of the same device (a half-dead one the network never closed) is replaced by this one.
    const { deviceId } = parsed.data;
    for (const other of this.ctx.getWebSockets()) {
      if (other !== socket && attachmentOf(other).deviceId === deviceId) closeQuietly(other, LIVE_CLOSE_REPLACED, 'replaced');
    }
    socket.serializeAttachment({ deviceId } satisfies Attachment);
  }

  /**
   * The instant mirror: hand a valid message, as it is, to every OTHER open socket of this account. Nothing is stored, logged, counted by case or kept. A message that is not
   * valid, or that comes faster than the cap, is dropped without a word (the line is never closed for it: Google Drive carries the change anyway).
   */
  private relayMirror(from: LineSocket, body: unknown): void {
    const parsed = liveMirrorSchema.safeParse(body);
    if (!parsed.success || !this.allow(from)) {
      this.dropped++;
      return;
    }
    // Built from the validated fields only (a strict schema: nothing else can ride along).
    const text = JSON.stringify(parsed.data);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === from) continue;
      try {
        socket.send(text);
      } catch {
        // A socket that is already gone: the runtime reports it through webSocketClose / webSocketError.
      }
    }
  }

  /**
   * Change notes: hand a valid message, as it is, to every OTHER open socket of this account. Nothing is stored, logged, counted by case or kept. A message that is not valid, or that comes faster
   * than the cap, is dropped without a word (the line is never closed for it: the sending device keeps the batch and Google Drive carries it).
   */
  private relayNotes(from: LineSocket, body: unknown): void {
    const parsed = liveNotesSchema.safeParse(body);
    if (!parsed.success || !this.allowNotes(from)) {
      this.dropped++;
      return;
    }
    // Built from the validated fields only (a strict schema: nothing else can ride along).
    const text = JSON.stringify(parsed.data);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === from) continue;
      try {
        socket.send(text);
      } catch {
        // A socket that is already gone: the runtime reports it through webSocketClose / webSocketError.
      }
    }
  }

  webSocketClose(socket: LineSocket): void {
    // Finish the closing handshake (the code a device sent may be one that cannot be sent back, so a plain 1000 answers all).
    closeQuietly(socket, 1000, 'bye');
  }

  webSocketError(socket: LineSocket): void {
    closeQuietly(socket, 1011, 'error');
  }
}
