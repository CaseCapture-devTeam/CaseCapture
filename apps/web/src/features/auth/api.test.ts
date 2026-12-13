// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, getAccessToken, setAccessToken, withRefreshLock } from './api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const payload = (accessToken: string) => ({ user: { id: 'u1' }, accessToken, licence: 'licence-jwt' });

let calls: { path: string; auth: string | null }[];

/** Fake server: every Bearer call with the old pass answers 401; the refresh endpoint hands out a new pass. */
function fakeServer(opts: { refreshStatus?: number } = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization ?? null;
      calls.push({ path: url, auth });
      await Promise.resolve();
      if (url === '/v1/auth/refresh') {
        if (opts.refreshStatus && opts.refreshStatus !== 200) return json(opts.refreshStatus, { error: { code: 'refresh_reused', message: 'x' } });
        return json(200, payload('new-pass'));
      }
      return auth === 'Bearer new-pass' ? json(200, { user: { id: 'u1' }, licence: 'l' }) : json(401, { error: { code: 'unauthorized', message: 'x' } });
    }),
  );
}

beforeEach(() => {
  calls = [];
  setAccessToken(null);
});
afterEach(() => vi.unstubAllGlobals());

const refreshCalls = () => calls.filter((c) => c.path === '/v1/auth/refresh').length;

describe('access pass refresh', () => {
  it('two concurrent 401s cause exactly ONE refresh, and both calls are retried with the new pass', async () => {
    fakeServer();
    setAccessToken('old-pass');
    const [a, b] = await Promise.all([api.me(), api.licence()]);
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(refreshCalls()).toBe(1);
    expect(getAccessToken()).toBe('new-pass');
    // each call: first try with the old pass, retry with the new one
    expect(calls.filter((c) => c.auth === 'Bearer old-pass')).toHaveLength(2);
    expect(calls.filter((c) => c.auth === 'Bearer new-pass')).toHaveLength(2);
  });

  it('a call with no pass yet (fresh page load) refreshes first, once, even for parallel callers', async () => {
    fakeServer();
    await Promise.all([api.me(), api.licence(), api.resendVerification()]);
    expect(refreshCalls()).toBe(1);
  });

  it('retries only once: a second 401 is reported, not looped', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url === '/v1/auth/refresh' ? json(200, payload('p2')) : json(401, { error: { code: 'unauthorized', message: 'x' } }))),
    );
    setAccessToken('p1');
    await expect(api.me()).rejects.toMatchObject({ status: 401 });
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3); // me, refresh, me
  });

  it('a failed refresh surfaces the server code and drops the pass', async () => {
    fakeServer({ refreshStatus: 401 });
    setAccessToken('old-pass');
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: 'refresh_reused' });
    expect(getAccessToken()).toBeNull();
  });

  it('can refresh again after a refresh finished (the shared request is released)', async () => {
    fakeServer();
    await api.refresh();
    await api.refresh();
    expect(refreshCalls()).toBe(2);
  });
});

describe('error mapping', () => {
  it('maps the server error body to ApiError {status, code}', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { code: 'invalid_credentials', message: 'nope' } })));
    const err = await api.login('a@b.co', 'pw').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'invalid_credentials', message: 'nope' });
  });

  it('turns the server validation list into a {field: code} map', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(422, {
          error: {
            code: 'validation_failed',
            message: 'x',
            fields: [
              { path: 'phone', code: 'phone_invalid' },
              { path: 'password', code: 'password_too_short' },
              { path: 'password', code: 'password_only_digits' },
            ],
          },
        }),
      ),
    );
    const err = (await api.register({ name: 'a', phone: '1', email: 'x', password: '1' }).catch((e) => e)) as ApiError;
    expect(err.status).toBe(422);
    expect(err.fields).toEqual({ phone: 'phone_invalid', password: 'password_too_short' });
  });

  it('also accepts fields already sent as a map', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(422, { error: { code: 'validation_failed', message: 'x', fields: { email: 'email_invalid' } } })));
    const err = (await api.forgot('x').catch((e) => e)) as ApiError;
    expect(err.fields).toEqual({ email: 'email_invalid' });
  });

  it('maps a network failure to the code "offline"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(api.login('a@b.co', 'pw')).rejects.toMatchObject({ code: 'offline', status: 0 });
  });

  it('maps an empty server error (dev proxy / gateway with the API down) to "offline"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })));
    await expect(api.login('a@b.co', 'pw')).rejects.toMatchObject({ code: 'offline' });
  });

  it('keeps 204 (logout) as success with no body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    await expect(api.logout()).resolves.toBeUndefined();
  });

  it('sends the cookie (credentials: include) and JSON', async () => {
    const spy = vi.fn(async () => json(200, payload('p')));
    vi.stubGlobal('fetch', spy);
    await api.login('a@b.co', 'pw');
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/v1/auth/login');
    expect(init.credentials).toBe('include');
    expect(init.body).toBe(JSON.stringify({ identifier: 'a@b.co', password: 'pw', remember: true }));
    expect(getAccessToken()).toBe('p');
  });
});

describe('login "remember me"', () => {
  it('sends the choice to the server', async () => {
    const fetchMock = vi.fn(async () => json(200, payload('p')));
    vi.stubGlobal('fetch', fetchMock);
    await api.login('a@b.co', 'pw', false);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe(JSON.stringify({ identifier: 'a@b.co', password: 'pw', remember: false }));
  });
});

describe('refresh lock across tabs', () => {
  it('runs the refresh inside the "cc-refresh" lock when the browser has the Web Locks API', async () => {
    const order: string[] = [];
    const request = vi.fn(async (_name: string, cb: () => Promise<unknown>) => {
      order.push('lock');
      const r = await cb();
      order.push('unlock');
      return r;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    const out = await withRefreshLock(async () => {
      order.push('run');
      return 7;
    });
    expect(out).toBe(7);
    expect(request.mock.calls[0]![0]).toBe('cc-refresh');
    expect(order).toEqual(['lock', 'run', 'unlock']);
  });

  it('just runs the refresh when the Locks API is missing', async () => {
    vi.stubGlobal('navigator', {});
    expect(await withRefreshLock(async () => 'ok')).toBe('ok');
  });

  it('two tabs refreshing together take turns (second starts only after the first finished)', async () => {
    // A tiny fake lock manager: one holder at a time.
    let tail: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', { locks: { request: (_n: string, cb: () => Promise<unknown>) => (tail = tail.then(cb, cb)) } });
    const log: string[] = [];
    const job = (id: string) =>
      withRefreshLock(async () => {
        log.push(id + ':start');
        await new Promise((r) => setTimeout(r, 5));
        log.push(id + ':end');
      });
    await Promise.all([job('a'), job('b')]);
    expect(log).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });
});

describe('the calls that use the sign-in cookie', () => {
  it('refresh and logout carry X-CC-Auth (a header only our own app sends); other calls do not', async () => {
    const seen: { path: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        seen.push({ path: url, headers: { ...(init.headers as Record<string, string>) } });
        if (url === '/v1/auth/refresh') return json(200, payload('p2'));
        if (url === '/v1/auth/logout') return new Response(null, { status: 204 });
        return json(200, { user: { id: 'u1' }, licence: 'l' });
      }),
    );
    await api.refresh();
    await api.logout();
    await api.me();
    expect(seen.find((c) => c.path === '/v1/auth/refresh')!.headers['X-CC-Auth']).toBe('1');
    expect(seen.find((c) => c.path === '/v1/auth/logout')!.headers['X-CC-Auth']).toBe('1');
    expect(seen.find((c) => c.path === '/v1/me')!.headers['X-CC-Auth']).toBeUndefined();
  });
});
