import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_MIRROR_BURST, LIVE_MIRROR_MAX_BOX_CHARS, LIVE_MIRROR_MAX_FRAME_CHARS, LIVE_MIRROR_PER_MINUTE, liveMessageSchema } from '@casecapture/shared';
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

const CODE = '3b1f2c4e-5d6a-4b7c-8d9e-0f1a2b3c4d5e';
const mirror = (extra: Record<string, unknown> = {}) => ({ type: 'mirror', box: 'QUJD-_xyz0123', code: CODE, at: 1_900_000_000_123, from: 'abcdef123456', ...extra });

/** One account's object: sockets, a clock the test moves, and a state that records any use of storage or alarms. */
function account() {
  const accepted: FakeSocket[] = [];
  const touched: string[] = [];
  const clock = { now: 1_700_000_000_000 };
  // A durable object's state also has `storage`; any use of it (or of an alarm) is recorded. A mirror must not cause any.
  const watch = <T extends object>(name: string, target: T): T => new Proxy(target, { get: (t, k, r) => (touched.push(`${name}.${String(k)}`), Reflect.get(t, k, r)) });
  const base: LineState = {
    acceptWebSocket: (s) => void accepted.push(s as FakeSocket),
    getWebSockets: () => accepted.filter((s) => s.closed === null),
    setWebSocketAutoResponse: () => undefined,
  };
  const ctx = Object.assign(base, { storage: watch('storage', {}), waitUntil: () => touched.push('waitUntil'), blockConcurrencyWhile: () => touched.push('blockConcurrencyWhile') }) as LineState;
  const platform: LinePlatform = {
    newPair: () => ({ client: { client: true }, server: new FakeSocket() }),
    newAutoResponse: (request, response) => ({ request, response }),
    upgradeResponse: () => new Response('upgraded', { status: 200 }),
    now: () => clock.now,
  };
  const line = new AccountLine(ctx, {}, platform);
  const connect = async () => {
    await line.fetch(new Request('https://line/connect', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', upgrade: 'websocket', 'x-user-id': 'u1' } }));
    return accepted[accepted.length - 1]!;
  };
  return { line, ctx, accepted, touched, clock, connect, platform };
}

const send = (line: AccountLine, from: FakeSocket, message: unknown) => line.webSocketMessage(from, typeof message === 'string' ? message : JSON.stringify(message));
const relayed = (s: FakeSocket) => s.sent.filter((m) => (JSON.parse(m) as { type: string }).type === 'mirror');

afterEach(() => vi.restoreAllMocks());

describe('the instant mirror in the account object', () => {
  it('hands a valid mirror, unchanged, to every OTHER open socket and never back to the sender', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    const c = await connect();
    const message = mirror();
    send(line, a, message);
    expect(relayed(a)).toHaveLength(0);
    for (const s of [b, c]) {
      expect(relayed(s)).toHaveLength(1);
      const got = JSON.parse(relayed(s)[0]!);
      expect(got).toEqual(message);
      expect(liveMessageSchema.safeParse(got).success).toBe(true);
    }
    // The chunk fields travel too.
    send(line, b, mirror({ n: [1, 3], id: 'AbCdEf12_-xy' }));
    expect(JSON.parse(relayed(a)[0]!)).toMatchObject({ n: [1, 3], id: 'AbCdEf12_-xy' });
    expect(relayed(b)).toHaveLength(1); // (b's own message never came back to b)
  });

  it('never reaches another account: each account has its own object and its own sockets', async () => {
    const one = account();
    const two = account();
    const a1 = await one.connect();
    const b1 = await one.connect();
    const a2 = await two.connect();
    send(one.line, a1, mirror());
    expect(relayed(b1)).toHaveLength(1);
    expect(relayed(a2)).toHaveLength(0);
    expect(two.accepted.flatMap((s) => relayed(s))).toHaveLength(0);
  });

  it('does nothing else: no storage use, no alarm, no waitUntil, no log line (the nothing-kept rule)', async () => {
    const { line, connect, touched } = account();
    const a = await connect();
    await connect();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    for (let i = 0; i < 5; i++) send(line, a, mirror({ at: 1000 + i }));
    send(line, a, mirror({ box: '!!not base64!!' }));
    send(line, a, '{"type":"mirror"}');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(touched).toEqual([]);
    // The object keeps no copy of what it relayed: its own fields hold no part of the message.
    const kept = JSON.stringify(Object.entries(line as unknown as Record<string, unknown>).filter(([k]) => k !== 'ctx' && k !== 'platform'), (_k, v: unknown) => (typeof v === 'function' ? undefined : v));
    expect(kept).not.toContain('QUJD');
    expect(kept).not.toContain(CODE);
  });

  it('drops without a word: bad shapes, a bad code, a box that is not base64url, a too long box, half chunk fields, extra fields (the line stays open)', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    const bad: unknown[] = [
      mirror({ code: 'case-1' }),
      mirror({ code: undefined }),
      mirror({ box: '' }),
      mirror({ box: 'has space' }),
      mirror({ box: 'A'.repeat(LIVE_MIRROR_MAX_BOX_CHARS + 1) }),
      mirror({ at: -1 }),
      mirror({ at: 1.5 }),
      mirror({ from: 'has space' }),
      mirror({ n: [0, 2] }),
      mirror({ id: 'AbCdEf12_-xy' }),
      mirror({ n: [2, 2], id: 'AbCdEf12_-xy' }),
      mirror({ n: [0, 5], id: 'AbCdEf12_-xy' }),
      mirror({ n: [0, 1], id: 'AbCdEf12_-xy' }),
      mirror({ patient: 'Mona' }),
      mirror({ n: [0, 2], id: 'short' }),
    ];
    for (const message of bad) send(line, a, message);
    expect(relayed(b)).toHaveLength(0);
    expect(a.closed).toBeNull();
    expect(line.dropped).toBe(bad.length);
  });

  it('drops a frame over 256 KB without parsing it and keeps the line open; a frame of exactly the cap that is valid goes through', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    send(line, a, 'x'.repeat(LIVE_MIRROR_MAX_FRAME_CHARS + 1));
    expect(a.closed).toBeNull();
    expect(relayed(b)).toHaveLength(0);
    // The biggest box the contract allows still fits in one frame.
    const big = mirror({ box: 'A'.repeat(LIVE_MIRROR_MAX_BOX_CHARS) });
    expect(JSON.stringify(big).length).toBeLessThan(LIVE_MIRROR_MAX_FRAME_CHARS);
    send(line, a, big);
    expect(relayed(b)).toHaveLength(1);
  });

  it('caps what one socket may send: a burst of 20, then 120 a minute; the rest is dropped silently, other sockets are not affected', async () => {
    const { line, connect, clock } = account();
    const a = await connect();
    const b = await connect();
    const c = await connect();
    for (let i = 0; i < LIVE_MIRROR_BURST + 10; i++) send(line, a, mirror({ at: i }));
    expect(relayed(c)).toHaveLength(LIVE_MIRROR_BURST);
    expect(line.dropped).toBe(10);
    expect(a.closed).toBeNull();
    // Another socket has its own allowance.
    send(line, b, mirror({ at: 999 }));
    expect(relayed(c)).toHaveLength(LIVE_MIRROR_BURST + 1);
    // Half a second later a socket has earned one more (120 a minute is 2 a second).
    clock.now += 500;
    send(line, a, mirror({ at: 2000 }));
    expect(relayed(c)).toHaveLength(LIVE_MIRROR_BURST + 2);
    send(line, a, mirror({ at: 2001 }));
    expect(relayed(c)).toHaveLength(LIVE_MIRROR_BURST + 2);
    // A whole minute of quiet fills it up again, never past the burst.
    clock.now += 60_000;
    for (let i = 0; i < LIVE_MIRROR_BURST + 5; i++) send(line, a, mirror({ at: 3000 + i }));
    expect(relayed(c)).toHaveLength(LIVE_MIRROR_BURST + 2 + LIVE_MIRROR_BURST);
    expect(LIVE_MIRROR_PER_MINUTE).toBe(120);
  });

  it('a dead socket does not stop the others', async () => {
    const { line, connect } = account();
    const a = await connect();
    const dead = await connect();
    const c = await connect();
    dead.failSend = true;
    send(line, a, mirror());
    expect(relayed(c)).toHaveLength(1);
  });

  it('works after the object woke up again (hibernation): a new object over the same sockets relays, with no memory needed', async () => {
    const { line, ctx, platform, connect } = account();
    const a = await connect();
    const b = await connect();
    send(line, a, mirror());
    expect(relayed(b)).toHaveLength(1);
    const woken = new AccountLine(ctx, {}, platform); // (everything in the old object's memory is gone; the sockets remain)
    send(woken, a, mirror({ at: 5 }));
    expect(relayed(b)).toHaveLength(2);
    expect(JSON.parse(relayed(b)[1]!).at).toBe(5);
  });

  it('a message type it does not know, or an identify that is fine, is not a mirror and is not relayed; garbage that is not JSON still closes the line', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    send(line, a, { type: 'future', box: 'AAAA' });
    send(line, a, { type: 'identify', deviceId: 'phone-1' });
    expect(relayed(b)).toHaveLength(0);
    expect(a.closed).toBeNull();
    send(line, a, 'not json at all');
    expect(a.closed?.code).toBe(4003);
  });
});
