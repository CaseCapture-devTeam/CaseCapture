import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestNote } from '@/features/drive/netLog';
import { onServerRequest, publicCall, setServerRequestObserver } from './api';

/** What the calls to our own server tell the log of the "Sync details" screen and the problem reports' totals: the kind, the time, the status, the answer in short words, our error code and the size. */
afterEach(() => {
  vi.unstubAllGlobals();
  setServerRequestObserver(null);
});

function watch() {
  const seen: RequestNote[] = [];
  const off = onServerRequest((n) => seen.push(n));
  return { seen, off };
}

describe('the notes of requests to our own server', () => {
  it('a good call says OK with its status and the size the server announced', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-length': '11' } })));
    const w = watch();
    await publicCall('GET', '/app-config');
    w.off();
    expect(w.seen).toHaveLength(1);
    expect(w.seen[0]).toMatchObject({ kind: 'server', status: 200, reason: 'ok', bytes: 11 });
    expect(JSON.stringify(w.seen[0])).not.toContain('app-config');
  });

  it('a refusal carries our own error code (never the message) and a short word; the caller still gets the whole answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'validation_failed', message: 'Dr Ali Hassan is not valid' } }), { status: 422 })));
    const w = watch();
    const e = await publicCall('POST', '/x', {}).catch((x: unknown) => x);
    w.off();
    expect(e).toMatchObject({ status: 422, code: 'validation_failed' });
    expect(w.seen[0]).toMatchObject({ status: 422, reason: 'refused', code: 'validation_failed' });
    expect(JSON.stringify(w.seen[0])).not.toContain('Ali Hassan');
  });

  it('our rate limit is told as "rate limited"; a server problem as "our server problem"', async () => {
    const answers = [new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'm' } }), { status: 429 }), new Response('{}', { status: 502 })];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift()!));
    const w = watch();
    await publicCall('GET', '/a').catch(() => undefined);
    await publicCall('GET', '/b').catch(() => undefined);
    w.off();
    expect(w.seen.map((n) => [n.status, n.reason])).toEqual([[429, 'rate_limited'], [502, 'our_server_problem']]);
  });

  it('no connection is told as "no connection" with no status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const w = watch();
    await publicCall('GET', '/a').catch(() => undefined);
    w.off();
    expect(w.seen[0]).toMatchObject({ status: null, failure: 'offline', reason: 'no_connection' });
  });

  it('the token and renewal calls keep their kinds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const w = watch();
    await publicCall('GET', '/drive/token');
    await publicCall('POST', '/auth/refresh').catch(() => undefined);
    w.off();
    expect(w.seen.map((n) => n.kind)).toEqual(['token', 'refresh']);
  });

  it('the problem reports\' own send is not counted (or it would count itself), and a listener that throws never breaks a call', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const w = watch();
    const off = onServerRequest(() => {
      throw new Error('boom');
    });
    await publicCall('POST', '/issues', {});
    expect(w.seen).toHaveLength(0);
    await expect(publicCall('GET', '/ok')).resolves.toEqual({});
    expect(w.seen).toHaveLength(1);
    off();
    w.off();
  });

  it('the engine\'s observer and the listeners both hear a request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const observed: RequestNote[] = [];
    setServerRequestObserver((n) => observed.push(n));
    const w = watch();
    await publicCall('GET', '/ok');
    w.off();
    expect(observed).toHaveLength(1);
    expect(w.seen).toHaveLength(1);
  });
});
