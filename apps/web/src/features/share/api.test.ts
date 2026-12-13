// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { ShareCreateError, createShare, fetchPublicShare, listShares, listSharesForCase, postShareVisit, revokeShare, sendShareBeacon } from './api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const err = (status: number, code: string) => json(status, { error: { code, message: code } });
const dto = { id: 'AAAAAAAAAAAAAAAA', createdAt: 1, firstOpenedAt: null, diesAt: 2, size: 3, openCount: 0, lastOpenedAt: null };
const ID = 'AAAAAAAAAAAAAAAA';

interface Seen {
  url: string;
  init: RequestInit;
}
let seen: Seen[];
const stub = (answer: (url: string, init: RequestInit) => Response | Promise<Response>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return answer(url, init);
    }),
  );

beforeEach(() => {
  seen = [];
  setAccessToken('pass');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('createShare', () => {
  it('posts the bytes raw as application/octet-stream with the sign-in pass, and returns the share', async () => {
    stub(() => json(201, { share: dto }));
    const bytes = new Uint8Array([67, 67, 83, 49, 9, 8, 7]);
    expect(await createShare(bytes)).toEqual(dto);
    const { url, init } = seen[0]!;
    expect(url).toBe('/v1/share');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer pass');
    expect(new Uint8Array(await (init.body as Blob).arrayBuffer())).toEqual(bytes);
  });

  it('sends the case, the locked key, the scope and the choice as headers (and "replace" only when asked)', async () => {
    stub(() => json(201, { share: dto }));
    const meta = { caseRef: '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f', keyBox: 'B'.repeat(342), scope: 'full' as const, hidePatient: false, replace: false };
    await createShare(new Uint8Array(4), meta);
    const first = seen[0]!.init.headers as Record<string, string>;
    expect(first['x-share-case']).toBe(meta.caseRef);
    expect(first['x-share-key-box']).toBe(meta.keyBox);
    expect(first['x-share-scope']).toBe('full');
    expect(first['x-share-hide-patient']).toBe('0');
    expect(first['x-share-replace']).toBeUndefined();
    await createShare(new Uint8Array(4), { ...meta, keyBox: null, hidePatient: true, replace: true });
    const second = seen[1]!.init.headers as Record<string, string>;
    expect(second['x-share-key-box']).toBeUndefined();
    expect(second['x-share-hide-patient']).toBe('1');
    expect(second['x-share-replace']).toBe('1');
  });

  it.each([
    [413, 'share_too_large', 'too_large'],
    [429, 'share_limit_active', 'limit_active'],
    [429, 'share_limit_daily', 'limit_daily'],
  ])('%i %s becomes a typed error (%s)', async (status, code, reason) => {
    stub(() => err(status, code));
    const e = await createShare(new Uint8Array(4)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ShareCreateError);
    expect((e as ShareCreateError).reason).toBe(reason);
  });

  it('any other failure stays the usual ApiError', async () => {
    stub(() => err(422, 'share_empty'));
    await expect(createShare(new Uint8Array(4))).rejects.toMatchObject({ name: 'ApiError', code: 'share_empty', status: 422 });
    stub(() => {
      throw new TypeError('network');
    });
    await expect(createShare(new Uint8Array(4))).rejects.toMatchObject({ code: 'offline' });
  });
});

describe('listShares / revokeShare', () => {
  it('lists with the pass', async () => {
    stub(() => json(200, { shares: [dto], active: 1, max: 5 }));
    expect(await listShares()).toEqual({ shares: [dto], active: 1, max: 5 });
    expect(seen[0]!.url).toBe('/v1/share');
    expect(seen[0]!.init.method).toBe('GET');
  });

  it('revokes with DELETE and says true; a link the server no longer knows says false', async () => {
    stub(() => json(200, { ok: true }));
    expect(await revokeShare(ID)).toBe(true);
    expect(seen[0]!.url).toBe(`/v1/share/${ID}`);
    expect(seen[0]!.init.method).toBe('DELETE');
    stub(() => err(404, 'not_found'));
    expect(await revokeShare(ID)).toBe(false);
  });

  it('other failures (offline) throw so the caller can tell', async () => {
    stub(() => {
      throw new TypeError('network');
    });
    await expect(revokeShare(ID)).rejects.toMatchObject({ code: 'offline' });
  });

  it('does not even ask the server about something that is not a share id', async () => {
    stub(() => json(200, {}));
    expect(await revokeShare('../me')).toBe(false);
    expect(seen).toHaveLength(0);
  });
});

describe('fetchPublicShare', () => {
  it('fetches the bytes with no sign-in, no cookies and no cache', async () => {
    stub(() => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    expect(await fetchPublicShare(ID)).toEqual(new Uint8Array([1, 2, 3]));
    const { url, init } = seen[0]!;
    expect(url).toBe(`/v1/public/share/${ID}`);
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('omit');
    expect(JSON.stringify(init.headers)).not.toMatch(/authorization/i);
  });

  it('404 means gone', async () => {
    stub(() => err(404, 'share_gone'));
    expect(await fetchPublicShare(ID)).toBe('gone');
  });

  it('an id that is not an id is gone without a request', async () => {
    stub(() => new Response('x'));
    expect(await fetchPublicShare('short')).toBe('gone');
    expect(seen).toHaveLength(0);
  });

  it('a network failure throws (the viewer offers "try again")', async () => {
    stub(() => {
      throw new TypeError('network');
    });
    await expect(fetchPublicShare(ID)).rejects.toThrow();
  });

  it('a server error throws an ApiError rather than looking like a dead link', async () => {
    stub(() => new Response('<html>oops</html>', { status: 502 }));
    await expect(fetchPublicShare(ID)).rejects.toMatchObject({ name: 'ApiError', status: 502 });
  });
});

describe('what the public share page tells the server', () => {
  const visitor = 'AbCdEfGhIjKlMnOpQrStUv';

  it('"opened": one POST with the visit id only, no cookies, and a failure is ignored', async () => {
    stub(() => json(200, { ok: true }));
    await postShareVisit(ID, visitor);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`/v1/public/share/${ID}/visit`);
    expect(seen[0]!.init.method).toBe('POST');
    expect(seen[0]!.init.credentials).toBe('omit');
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ visitor });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    await expect(postShareVisit(ID, visitor)).resolves.toBeUndefined();
    await postShareVisit('short', visitor);
  });

  it('a beacon goes out with navigator.sendBeacon as a JSON string', () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('navigator', { sendBeacon });
    const fetchSpy = vi.fn(async () => json(204, {}));
    vi.stubGlobal('fetch', fetchSpy);
    sendShareBeacon(ID, { visitor, seconds: 15, scroll: 40 });
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, body] = sendBeacon.mock.calls[0] as unknown as [string, string];
    expect(url).toBe(`/v1/public/share/${ID}/beacon`);
    expect(typeof body).toBe('string');
    expect(JSON.parse(body)).toEqual({ visitor, seconds: 15, scroll: 40 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('without sendBeacon (or when it refuses) a keepalive request does the same', () => {
    const fetchSpy = vi.fn(async () => json(204, {}));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('navigator', {});
    sendShareBeacon(ID, { visitor, seconds: 1, scroll: 0, cta: 'login' });
    vi.stubGlobal('navigator', { sendBeacon: () => false });
    sendShareBeacon(ID, { visitor, seconds: 2, scroll: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const init = (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.keepalive).toBe(true);
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(String(init.body))).toEqual({ visitor, seconds: 1, scroll: 0, cta: 'login' });
  });

  it('never throws, and a link id that is not one sends nothing', () => {
    vi.stubGlobal('navigator', { sendBeacon: () => { throw new Error('boom'); } });
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('boom'); }));
    expect(() => sendShareBeacon(ID, { visitor, seconds: 1, scroll: 0 })).not.toThrow();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    sendShareBeacon('bad', { visitor, seconds: 1, scroll: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('listSharesForCase', () => {
  const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
  const full = { ...dto, caseRef: REF, keyBox: 'B'.repeat(342), scope: 'full', hidePatient: true };

  it('asks for the case and returns its links with their locked keys', async () => {
    stub(() => json(200, { shares: [full] }));
    expect(await listSharesForCase(REF)).toEqual([full]);
    expect(seen[0]!.url).toBe(`/v1/share/case/${REF}`);
    expect(seen[0]!.init.method).toBe('GET');
  });

  it('drops a link with a malformed id and a box that does not look like a box', async () => {
    stub(() => json(200, { shares: [{ ...full, id: 'x' }, { ...full, keyBox: 'short' }] }));
    const got = await listSharesForCase(REF);
    expect(got).toHaveLength(1);
    expect(got[0]!.keyBox).toBeNull();
  });

  it('an answer that is not a list, and a server that does not know the route, mean "none"', async () => {
    stub(() => json(200, {}));
    expect(await listSharesForCase(REF)).toEqual([]);
    stub(() => err(404, 'not_found'));
    expect(await listSharesForCase(REF)).toEqual([]);
  });

  it('other failures throw (the dialog then falls back to the links this device holds)', async () => {
    stub(() => err(500, 'server_error'));
    await expect(listSharesForCase(REF)).rejects.toMatchObject({ status: 500 });
  });
});
