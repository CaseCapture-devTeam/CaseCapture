import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_NOTES_BURST, LIVE_NOTES_MAX_BOX_CHARS, LIVE_NOTES_PER_MINUTE, LIVE_MIRROR_MAX_FRAME_CHARS, liveMessageSchema } from '@casecapture/shared';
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
const notes = (extra: Record<string, unknown> = {}) => ({ type: 'notes', box: 'QUJD-_xyz0123', code: CODE, from: 'abcdef123456', first: 7, last: 9, ...extra });

/** One account's object: sockets, a clock the test moves, and a state that records any use of storage or alarms. */
function account() {
  const accepted: FakeSocket[] = [];
  const touched: string[] = [];
  const clock = { now: 1_700_000_000_000 };
  // A durable object's state also has `storage`; any use of it (or of an alarm) is recorded. Change notes must not cause any.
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
const relayed = (s: FakeSocket) => s.sent.filter((m) => (JSON.parse(m) as { type: string }).type === 'notes');

afterEach(() => vi.restoreAllMocks());

describe('change notes in the account object', () => {
  it('says in its hello that it relays notes', async () => {
    const { connect } = account();
    const a = await connect();
    const hello = liveMessageSchema.parse(JSON.parse(a.sent[0]!));
    expect(hello).toMatchObject({ type: 'hello', mirror: true, notes: true });
  });

  it('hands a valid batch, unchanged, to every OTHER open socket and never back to the sender', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    const c = await connect();
    const message = notes();
    send(line, b, message);
    expect(relayed(a)).toHaveLength(1);
    expect(relayed(c)).toHaveLength(1);
    expect(relayed(b)).toHaveLength(0);
    expect(JSON.parse(relayed(a)[0]!)).toEqual(message);
    // What the app reads on the other side accepts it.
    expect(liveMessageSchema.safeParse(JSON.parse(relayed(a)[0]!)).success).toBe(true);
  });

  it('stores nothing, logs nothing, sets no alarm: it only hands the text on', async () => {
    const { line, connect, touched } = account();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const a = await connect();
    await connect();
    for (let i = 0; i < 5; i++) send(line, a, notes({ first: 10 + i, last: 10 + i }));
    send(line, a, notes({ box: '!!not base64!!' }));
    send(line, a, '{"type":"notes"}');
    expect(touched.filter((t) => t.startsWith('storage.') || t === 'waitUntil' || t === 'blockConcurrencyWhile')).toEqual([]);
    for (const spy of [log, info, warn, error]) expect(spy).not.toHaveBeenCalled();
    // (The only memory it keeps is the number of messages one socket sent lately, to cap them: a WeakMap by socket, not by case.)
    expect(Object.keys(line as unknown as object).sort()).toEqual(['buckets', 'ctx', 'build', 'dropped', 'noteBuckets', 'platform'].sort());
  });

  it.each([
    notes({ code: 'case-1' }),
    notes({ code: undefined }),
    notes({ box: '' }),
    notes({ box: 'has space' }),
    notes({ box: 'A'.repeat(LIVE_NOTES_MAX_BOX_CHARS + 1) }),
    notes({ from: 'has space' }),
    notes({ first: 0 }),
    notes({ first: 5, last: 4 }),
    notes({ first: 1.5 }),
    notes({ last: -1 }),
    notes({ first: undefined }),
    notes({ patient: 'Mona' }),
  ])('drops a message that is not valid (%j) without a word and keeps the line', async (bad) => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    send(line, a, bad);
    expect(relayed(b)).toHaveLength(0);
    expect(a.closed).toBeNull();
    expect(line.dropped).toBe(1);
  });

  it('a message bigger than any frame is dropped, the biggest allowed box still fits', async () => {
    const { line, connect } = account();
    const a = await connect();
    const b = await connect();
    send(line, a, 'x'.repeat(LIVE_MIRROR_MAX_FRAME_CHARS + 1));
    expect(a.closed).toBeNull();
    expect(relayed(b)).toHaveLength(0);
    const big = notes({ box: 'A'.repeat(LIVE_NOTES_MAX_BOX_CHARS) });
    expect(JSON.stringify(big).length).toBeLessThan(LIVE_MIRROR_MAX_FRAME_CHARS);
    send(line, a, big);
    expect(relayed(b)).toHaveLength(1);
  });

  it('has a cap of its own, higher than the mirror: a burst of 60, then 600 a minute; the rest is dropped silently; mirrors and notes do not eat each other', async () => {
    const { line, connect, clock } = account();
    const a = await connect();
    const b = await connect();
    const c = await connect();
    for (let i = 0; i < LIVE_NOTES_BURST + 10; i++) send(line, a, notes({ first: i + 1, last: i + 1 }));
    expect(relayed(c)).toHaveLength(LIVE_NOTES_BURST);
    expect(line.dropped).toBe(10);
    expect(a.closed).toBeNull();
    // Another socket has its own allowance.
    send(line, b, notes({ first: 999, last: 999 }));
    expect(relayed(c)).toHaveLength(LIVE_NOTES_BURST + 1);
    // 600 a minute is 10 a second: a tenth of a second earns one more.
    clock.now += 100;
    send(line, a, notes({ first: 2000, last: 2000 }));
    expect(relayed(c)).toHaveLength(LIVE_NOTES_BURST + 2);
    send(line, a, notes({ first: 2001, last: 2001 }));
    expect(relayed(c)).toHaveLength(LIVE_NOTES_BURST + 2);
    // The mirror's allowance is a different one.
    send(line, a, { type: 'mirror', box: 'QUJD-_xyz0123', code: CODE, at: 5, from: 'abcdef123456' });
    expect(c.sent.filter((m) => (JSON.parse(m) as { type: string }).type === 'mirror')).toHaveLength(1);
    expect(LIVE_NOTES_PER_MINUTE).toBe(600);
  });

  it('works after the object woke up again (hibernation), and a dead socket does not stop the others', async () => {
    const { line, ctx, platform, connect } = account();
    const a = await connect();
    const dead = await connect();
    const c = await connect();
    dead.failSend = true;
    send(line, a, notes());
    expect(relayed(c)).toHaveLength(1);
    const woken = new AccountLine(ctx, {}, platform);
    send(woken, a, notes({ first: 10, last: 10 }));
    expect(relayed(c)).toHaveLength(2);
  });
});
