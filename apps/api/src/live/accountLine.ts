import {
  LIVE_CLOSE_INVALID_MESSAGE,
  LIVE_CLOSE_REPLACED,
  LIVE_MAX_SOCKETS,
  LIVE_PING_TEXT,
  LIVE_PONG_TEXT,
  LIVE_SAFETY_EVERY_MS,
  liveCaseSignalSchema,
  liveClientMessageSchema,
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
  constructor(
    private readonly ctx: LineState,
    _env?: unknown,
    private readonly platform: LinePlatform = workerdPlatform,
  ) {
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
    const hello: LiveMessage = { type: 'hello', at: this.platform.now(), everyMs: LIVE_SAFETY_EVERY_MS };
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

  /** Called by the runtime for each text/binary message a device sends (`ping` never gets here: it is auto-answered). */
  webSocketMessage(socket: LineSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string' || message.length > MAX_CLIENT_MESSAGE_CHARS) return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    let parsed: ReturnType<typeof liveClientMessageSchema.safeParse>;
    try {
      parsed = liveClientMessageSchema.safeParse(JSON.parse(message));
    } catch {
      return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    }
    if (!parsed.success) return closeQuietly(socket, LIVE_CLOSE_INVALID_MESSAGE, 'invalid message');
    // "I am device X": an older line of the same device (a half-dead one the network never closed) is replaced by this one.
    const { deviceId } = parsed.data;
    for (const other of this.ctx.getWebSockets()) {
      if (other !== socket && attachmentOf(other).deviceId === deviceId) closeQuietly(other, LIVE_CLOSE_REPLACED, 'replaced');
    }
    socket.serializeAttachment({ deviceId } satisfies Attachment);
  }

  webSocketClose(socket: LineSocket): void {
    // Finish the closing handshake (the code a device sent may be one that cannot be sent back, so a plain 1000 answers all).
    closeQuietly(socket, 1000, 'bye');
  }

  webSocketError(socket: LineSocket): void {
    closeQuietly(socket, 1011, 'error');
  }
}
