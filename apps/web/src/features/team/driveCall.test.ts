import { describe, expect, it, vi } from 'vitest';
import { AuthExpired } from '@/features/drive/provider';
import { createDriveCaller, reasonOf } from './driveCall';

const TOKEN = 'ya29.SECRET-TOKEN-VALUE';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
type Init = RequestInit & { headers: Record<string, string> };
const lastInit = (fetch: ReturnType<typeof vi.fn>, i = 0) => fetch.mock.calls[i]![1] as Init;

describe('reasonOf', () => {
  it("reads Google's reason word", () => {
    expect(reasonOf({ error: { errors: [{ reason: 'notFound' }], status: 'NOT_FOUND' } })).toBe('notFound');
    expect(reasonOf({ error: { status: 'PERMISSION_DENIED' } })).toBe('PERMISSION_DENIED');
    expect(reasonOf({ error: {} })).toBeNull();
    expect(reasonOf(null)).toBeNull();
    expect(reasonOf('x')).toBeNull();
  });
});

describe('the Drive caller', () => {
  it('sends the sign-in in the request header only, and never gives it back', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json(200, { id: 'abc' }));
    const caller = createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true });
    const reply = await caller.call({ method: 'GET', url: 'https://www.googleapis.com/drive/v3/files/abc' });
    expect(lastInit(fetch).headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(reply).toEqual({ status: 200, ok: true, reason: null, json: { id: 'abc' } });
    expect(JSON.stringify(reply)).not.toContain('SECRET');
  });

  it("answers a failure with the raw status and Google's reason", async () => {
    const fetch = vi.fn(async () => json(404, { error: { code: 404, message: 'File not found: abc.', errors: [{ reason: 'notFound' }] } }));
    const reply = await createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true }).call({ method: 'GET', url: 'u' });
    expect(reply).toMatchObject({ status: 404, ok: false, reason: 'notFound' });
  });

  it('keeps a failure with no reason word as "error"', async () => {
    const fetch = vi.fn(async () => new Response('nope', { status: 500 }));
    expect(await createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true }).call({ method: 'GET', url: 'u' })).toMatchObject({ status: 500, reason: 'error', json: null });
  });

  it('handles an answer with no body (204)', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true }).call({ method: 'DELETE', url: 'u' })).toMatchObject({ status: 204, ok: true, json: null });
  });

  it('says "offline" without asking Google when the device is offline, or when the request cannot leave', async () => {
    const fetch = vi.fn();
    expect(await createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => false }).call({ method: 'GET', url: 'u' })).toEqual({ status: 0, ok: false, reason: 'offline', json: null });
    expect(fetch).not.toHaveBeenCalled();
    const broken = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await createDriveCaller({ getToken: async () => TOKEN, fetch: broken as never, online: () => true }).call({ method: 'GET', url: 'u' })).toMatchObject({ status: 0, reason: 'offline' });
  });

  it('says "not connected" when Drive is not connected, and "sign-in failed" for any other sign-in problem', async () => {
    const fetch = vi.fn();
    const a = createDriveCaller({ getToken: async () => Promise.reject(new AuthExpired('x')), fetch: fetch as never, online: () => true });
    expect(await a.call({ method: 'GET', url: 'u' })).toMatchObject({ status: 0, reason: 'not_connected' });
    const b = createDriveCaller({ getToken: async () => Promise.reject(new Error('x')), fetch: fetch as never, online: () => true });
    expect(await b.call({ method: 'GET', url: 'u' })).toMatchObject({ status: 0, reason: 'sign_in_failed' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('can make a call with no sign-in at all', async () => {
    const getToken = vi.fn(async () => TOKEN);
    const fetch = vi.fn(async () => json(200, {}));
    await createDriveCaller({ getToken, fetch: fetch as never, online: () => true }).call({ method: 'GET', url: 'u', auth: false });
    expect(getToken).not.toHaveBeenCalled();
    expect(lastInit(fetch).headers).not.toHaveProperty('Authorization');
  });

  it('sends a JSON body or a multipart upload with the right content type', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json(200, {}));
    const caller = createDriveCaller({ getToken: async () => TOKEN, fetch: fetch as never, online: () => true });
    await caller.call({ method: 'POST', url: 'u', json: { a: 1 } });
    expect(lastInit(fetch, 0).body).toBe('{"a":1}');
    expect(lastInit(fetch, 0).headers['Content-Type']).toBe('application/json');
    await caller.call({ method: 'POST', url: 'u', upload: { body: new Blob(['x']), contentType: 'multipart/related; boundary=b' } });
    expect(lastInit(fetch, 1).headers['Content-Type']).toBe('multipart/related; boundary=b');
  });
});
