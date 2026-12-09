import { describe, expect, it } from 'vitest';
import { LIVE_CLOSE_INVALID_MESSAGE, LIVE_CLOSE_REPLACED, LIVE_MAX_SOCKETS, LIVE_SAFETY_EVERY_MS, liveMessageSchema } from '@casecapture/shared';
import { AccountLine, type LinePlatform, type LineSocket, type LineState } from './accountLine.js';

/** A socket as the hibernation API gives it, recording what happens to it. */
class FakeSocket implements LineSocket {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  attachment: unknown = null;
  failSend = false;
  send(message: string) {
    if (this.failSend) throw new Error('gone');
    this.sent.push(message);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  serializeAttachment(value: unknown) {
    this.attachment = JSON.parse(JSON.stringify(value));
  }
  deserializeAttachment() {
    return this.attachment;
  }
}

function setup(env: unknown = {}) {
  const accepted: FakeSocket[] = [];
  const autoResponses: unknown[] = [];
  const ctx: LineState = {
    acceptWebSocket: (s) => void accepted.push(s as FakeSocket),
    // The runtime returns sockets that are still open: a closed one is gone.
    getWebSockets: () => accepted.filter((s) => s.closed === null),
    setWebSocketAutoResponse: (pair) => void autoResponses.push(pair),
  };
  const platform: LinePlatform = {
    newPair: () => ({ client: { client: true }, server: new FakeSocket() }),
    newAutoResponse: (request, response) => ({ request, response }),
    upgradeResponse: (client) => new Response('upgraded', { status: 200, headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'x-client': JSON.stringify(client) } }),
    now: () => 1_700_000_000_000,
  };
  const line = new AccountLine(ctx, env, platform);
  const connect = (headers: Record<string, string> = { upgrade: 'websocket', 'x-user-id': 'u1' }) => line.fetch(new Request('https://line/connect', { headers }));
  const signal = (body: unknown) => line.fetch(new Request('https://line/signal', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));
  const nudge = (body: unknown) => line.fetch(new Request('https://line/nudge', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));
  return { line, accepted, autoResponses, connect, nudge, signal };
}

describe('AccountLine (the per-account object)', () => {
  it('answers ping with pong by itself (auto-response), so keep-alives never wake it', () => {
    const { autoResponses } = setup();
    expect(autoResponses).toEqual([{ request: 'ping', response: 'pong' }]);
  });

  it('accepts a line with the hibernation API, says hello once, and keeps no account data', async () => {
    const { connect, accepted } = setup();
    const res = await connect();
    expect(res.status).toBe(200);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.attachment).toEqual({});
    expect(accepted[0]!.sent).toHaveLength(1);
    const hello = liveMessageSchema.parse(JSON.parse(accepted[0]!.sent[0]!));
    expect(hello).toEqual({ type: 'hello', at: 1_700_000_000_000, everyMs: LIVE_SAFETY_EVERY_MS, mirror: true, notes: true });
  });

  it('hello tells which deployment runs the line (BUILD_ID), so a device that is behind learns it the moment it reconnects after a deploy', async () => {
    const { connect, accepted } = setup({ BUILD_ID: '71c7232a-mgq8x1k2' });
    await connect();
    const hello = liveMessageSchema.parse(JSON.parse(accepted[0]!.sent[0]!));
    expect(hello).toEqual({ type: 'hello', at: 1_700_000_000_000, everyMs: LIVE_SAFETY_EVERY_MS, mirror: true, notes: true, build: '71c7232a-mgq8x1k2' });
  });

  it.each([{}, undefined, { BUILD_ID: 'dev' }, { BUILD_ID: '' }, { BUILD_ID: 5 }, { BUILD_ID: 'x'.repeat(81) }])('no usable BUILD_ID (%j): hello carries no build', async (env) => {
    const { connect, accepted } = setup(env);
    await connect();
    expect(JSON.parse(accepted[0]!.sent[0]!)).not.toHaveProperty('build');
  });

  it('refuses a request that is not an upgrade, or that does not say whose line it is', async () => {
    const { connect, accepted } = setup();
    expect((await connect({ 'x-user-id': 'u1' })).status).toBe(426);
    expect((await connect({ upgrade: 'websocket' })).status).toBe(400);
    expect(accepted).toHaveLength(0);
  });

  it('broadcasts a nudge to every open line as { type: changed, part, at } and nothing else', async () => {
    const { connect, nudge, accepted } = setup();
    await connect();
    await connect();
    await connect();
    accepted[1]!.failSend = true; // one dead socket must not stop the others
    const res = await nudge({ part: 'bell', at: 42 });
    expect(await res.json()).toEqual({ sent: 2 });
    for (const i of [0, 2]) {
      expect(accepted[i]!.sent).toHaveLength(2); // hello + changed
      expect(JSON.parse(accepted[i]!.sent[1]!)).toEqual({ type: 'changed', part: 'bell', at: 42 });
      expect(Object.keys(JSON.parse(accepted[i]!.sent[1]!)).sort()).toEqual(['at', 'part', 'type']);
    }
  });

  it('a drive nudge may name cases, the library and the sending device: they go into the message, and only those', async () => {
    const { connect, nudge, accepted } = setup();
    await connect();
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    expect((await nudge({ part: 'drive', at: 7, cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' })).status).toBe(200);
    expect(JSON.parse(accepted[0]!.sent[1]!)).toEqual({ type: 'changed', part: 'drive', at: 7, cases: [{ code, at: 5 }], library: true, from: 'abcdef123456' });
    // Anything else in a case, a code that is not an anonymous code, or more than 20 cases: refused.
    expect((await nudge({ part: 'drive', at: 7, cases: [{ code, at: 5, name: 'Ahmed' }] })).status).toBe(400);
    expect((await nudge({ part: 'drive', at: 7, cases: [{ code: 'abc123', at: 5 }] })).status).toBe(400);
    expect((await nudge({ part: 'drive', at: 7, cases: Array.from({ length: 21 }, () => ({ code, at: 1 })) })).status).toBe(400);
    expect(accepted[0]!.sent).toHaveLength(2);
  });

  it('refuses a nudge with an unknown part, an extra field (nothing can ride along) or a broken body', async () => {
    const { connect, nudge, accepted } = setup();
    await connect();
    expect((await nudge({ part: 'cases', at: 1 })).status).toBe(400);
    expect((await nudge({ part: 'bell', at: 1, caseId: 'abc123' })).status).toBe(400);
    expect((await nudge({ part: 'bell' })).status).toBe(400);
    expect((await nudge('{not json')).status).toBe(400);
    expect(accepted[0]!.sent).toHaveLength(1); // only the hello
  });

  describe('the removal signal', () => {
    const code = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
    const identify = (line: AccountLine, socket: FakeSocket, deviceId: string) => line.webSocketMessage(socket, JSON.stringify({ type: 'identify', deviceId }));

    it('is sent to every line except the sender device, as { type: case, code, action, at, from } and nothing else', async () => {
      const { connect, line, signal, accepted } = setup();
      for (let i = 0; i < 3; i++) await connect();
      identify(line, accepted[0]!, 'phone-1');
      identify(line, accepted[1]!, 'tablet-2');
      identify(line, accepted[2]!, 'laptop-3');
      const res = await signal({ code, action: 'trashed', at: 77, from: 'phone-1' });
      expect(await res.json()).toEqual({ ok: true, delivered: 2 });
      expect(accepted[0]!.sent).toHaveLength(1); // only its hello
      for (const i of [1, 2]) {
        expect(accepted[i]!.sent).toHaveLength(2);
        const message = JSON.parse(accepted[i]!.sent[1]!);
        expect(message).toEqual({ type: 'case', code, action: 'trashed', at: 77, from: 'phone-1' });
        expect(liveMessageSchema.safeParse(message).success).toBe(true);
        expect(Object.keys(message).sort()).toEqual(['action', 'at', 'code', 'from', 'type']);
      }
    });

    it('without a sender every line gets it (and `from` is left out), and a line that never said who it is gets it too', async () => {
      const { connect, line, signal, accepted } = setup();
      await connect();
      await connect();
      identify(line, accepted[0]!, 'phone-1');
      expect(await (await signal({ code, action: 'deleted', at: 5, from: null })).json()).toEqual({ ok: true, delivered: 2 });
      expect(JSON.parse(accepted[0]!.sent[1]!)).toEqual({ type: 'case', code, action: 'deleted', at: 5 });
      expect(await (await signal({ code, action: 'restored', at: 6, from: 'phone-1' })).json()).toEqual({ ok: true, delivered: 1 });
      expect(accepted[1]!.sent).toHaveLength(3);
    });

    it('a dead socket does not stop the others, and no lines means delivered 0', async () => {
      const { connect, signal, accepted } = setup();
      expect(await (await signal({ code, action: 'trashed', at: 1, from: null })).json()).toEqual({ ok: true, delivered: 0 });
      await connect();
      await connect();
      accepted[0]!.failSend = true;
      expect(await (await signal({ code, action: 'trashed', at: 1, from: null })).json()).toEqual({ ok: true, delivered: 1 });
    });

    it('refuses a bad code or action, an extra field (nothing can ride along), a missing sender key or a broken body', async () => {
      const { connect, signal, accepted } = setup();
      await connect();
      expect((await signal({ code: 'case-1', action: 'trashed', at: 1, from: null })).status).toBe(400);
      expect((await signal({ code, action: 'archived', at: 1, from: null })).status).toBe(400);
      expect((await signal({ code, action: 'trashed', at: 1, from: null, name: 'Mona' })).status).toBe(400);
      expect((await signal({ code, action: 'trashed', at: 1 })).status).toBe(400);
      expect((await signal('{not json')).status).toBe(400);
      expect(accepted[0]!.sent).toHaveLength(1); // only the hello
    });
  });

  it('counts the open lines', async () => {
    const { connect, line, accepted } = setup();
    await connect();
    await connect();
    expect(await (await line.fetch(new Request('https://line/count'))).json()).toEqual({ count: 2 });
    accepted[0]!.closed = { code: 1000 };
    expect(await (await line.fetch(new Request('https://line/count'))).json()).toEqual({ count: 1 });
  });

  it('keeps at most 12 lines per account: the oldest is closed with 4001', async () => {
    const { connect, accepted } = setup();
    for (let i = 0; i < LIVE_MAX_SOCKETS; i++) await connect();
    expect(accepted.filter((s) => s.closed === null)).toHaveLength(LIVE_MAX_SOCKETS);
    await connect();
    expect(accepted[0]!.closed).toEqual({ code: LIVE_CLOSE_REPLACED, reason: 'too many lines' });
    expect(accepted[1]!.closed).toBeNull();
    expect(accepted.filter((s) => s.closed === null)).toHaveLength(LIVE_MAX_SOCKETS);
    await connect();
    expect(accepted[1]!.closed?.code).toBe(LIVE_CLOSE_REPLACED);
    expect(accepted.filter((s) => s.closed === null)).toHaveLength(LIVE_MAX_SOCKETS);
  });

  it('closes a line with 4003 for anything but a valid identify message', async () => {
    const { connect, line, accepted } = setup();
    const bad: (string | ArrayBuffer)[] = ['hello', '{}', '{"type":"identify"}', '{"type":"identify","deviceId":"a b"}', 'x'.repeat(600), new ArrayBuffer(4)];
    for (const message of bad) {
      await connect();
      const socket = accepted[accepted.length - 1]!;
      line.webSocketMessage(socket, message);
      expect(socket.closed?.code, String(message).slice(0, 30)).toBe(LIVE_CLOSE_INVALID_MESSAGE);
    }
  });

  it('ignores a message of a type it does not know (a newer app): the line stays open, both ways of older and newer keep working', async () => {
    const { connect, line, accepted } = setup();
    await connect();
    for (const message of ['{"type":"future","x":1}', '{"type":"mirror"}', '{"type":"mirror","box":"AAAA"}']) {
      line.webSocketMessage(accepted[0]!, message);
      expect(accepted[0]!.closed, message).toBeNull();
    }
  });

  it('remembers the device id of a line, and replaces an older line of the same device (not other devices)', async () => {
    const { connect, line, accepted } = setup();
    await connect();
    await connect();
    await connect();
    line.webSocketMessage(accepted[0]!, JSON.stringify({ type: 'identify', deviceId: 'phone-1' }));
    line.webSocketMessage(accepted[1]!, JSON.stringify({ type: 'identify', deviceId: 'tablet-2' }));
    expect(accepted[0]!.attachment).toEqual({ deviceId: 'phone-1' });
    expect(accepted.every((s) => s.closed === null)).toBe(true);
    line.webSocketMessage(accepted[2]!, JSON.stringify({ type: 'identify', deviceId: 'phone-1' }));
    expect(accepted[0]!.closed?.code).toBe(LIVE_CLOSE_REPLACED);
    expect(accepted[1]!.closed).toBeNull();
    expect(accepted[2]!.closed).toBeNull();
    expect(accepted[2]!.attachment).toEqual({ deviceId: 'phone-1' });
  });

  it('finishes the closing handshake on close and on error, and survives a socket that is already closed', async () => {
    const { connect, line, accepted } = setup();
    await connect();
    await connect();
    line.webSocketClose(accepted[0]!);
    expect(accepted[0]!.closed?.code).toBe(1000);
    line.webSocketError(accepted[1]!);
    expect(accepted[1]!.closed?.code).toBe(1011);
    accepted[0]!.close = () => {
      throw new Error('already closed');
    };
    expect(() => line.webSocketClose(accepted[0]!)).not.toThrow();
  });

  it('answers 404 to anything else', async () => {
    const { line } = setup();
    expect((await line.fetch(new Request('https://line/other'))).status).toBe(404);
    expect((await line.fetch(new Request('https://line/nudge'))).status).toBe(404); // GET
  });
});
