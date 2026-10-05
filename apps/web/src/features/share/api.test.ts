// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { ShareCreateError, createShare, fetchPublicShare, listShares, revokeShare } from './api';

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
