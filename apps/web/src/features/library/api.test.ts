import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { libraryApi } from './api';
import { buildLibraryPayload } from './payload';

const SHA = 'ab'.repeat(32);
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  setAccessToken('token');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

const file = () => buildLibraryPayload({ templates: [], learned: [], pairs: [], corrections: [] })!;
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init });
const headersOf = (call = 0) => (fetchMock.mock.calls[call]![1] as RequestInit).headers as Record<string, string>;

describe('GET /v1/me/library', () => {
  it('sends the fingerprint it already holds as If-None-Match', async () => {
    fetchMock.mockResolvedValue(json(file(), { headers: { ETag: `"${SHA}"` } }));
    await libraryApi.get(SHA);
    expect(fetchMock.mock.calls[0]![0]).toBe('/v1/me/library');
    expect(headersOf()['If-None-Match']).toBe(`"${SHA}"`);
    expect(headersOf().Authorization).toBe('Bearer token');
  });

  it('sends no condition when nothing was ever merged', async () => {
    fetchMock.mockResolvedValue(json(file(), { headers: { ETag: `"${SHA}"` } }));
    await libraryApi.get(null);
    expect(headersOf()['If-None-Match']).toBeUndefined();
  });

  it('304 means "unchanged", 404 means "no file yet"', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304 })).mockResolvedValueOnce(json({ error: { code: 'not_found' } }, { status: 404 }));
    expect(await libraryApi.get(SHA)).toEqual({ kind: 'unchanged' });
    expect(await libraryApi.get(SHA)).toEqual({ kind: 'none' });
  });

  it('a file comes back with its fingerprint from the ETag (also in the weak form)', async () => {
    fetchMock.mockResolvedValue(json(file(), { headers: { ETag: `W/"${SHA}"` } }));
    expect(await libraryApi.get(null)).toEqual({ kind: 'file', library: file(), sha256: SHA });
  });

  it('a file that does not look right, or has no fingerprint, is refused', async () => {
    fetchMock.mockResolvedValueOnce(json({ v: 1, templates: 'nope' }, { headers: { ETag: `"${SHA}"` } })).mockResolvedValueOnce(json(file()));
    await expect(libraryApi.get(null)).rejects.toMatchObject({ code: 'library_answer_invalid' });
    await expect(libraryApi.get(null)).rejects.toMatchObject({ code: 'library_answer_invalid' });
  });

  it('a server error is an error the caller can read', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 'rate_limited', message: 'slow down' } }, { status: 429 }));
    await expect(libraryApi.get(null)).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
  });
});

describe('PUT /v1/me/library', () => {
  it('sends the file as JSON with the fingerprint it was merged into as If-Match', async () => {
    fetchMock.mockResolvedValue(json({ library: { sha256: SHA, size: 5, at: 9 } }));
    expect(await libraryApi.put(file(), SHA)).toEqual({ sha256: SHA, size: 5, at: 9 });
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('PUT');
    expect(headersOf()['If-Match']).toBe(`"${SHA}"`);
    expect(headersOf()['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual(file());
  });

  it('sends no If-Match when nothing was ever merged', async () => {
    fetchMock.mockResolvedValue(json({ library: { sha256: SHA, size: 5, at: 9 } }));
    await libraryApi.put(file(), null);
    expect(headersOf()['If-Match']).toBeUndefined();
  });

  it('412 library_changed reaches the caller as such', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 'library_changed', message: 'changed' } }, { status: 412 }));
    await expect(libraryApi.put(file(), SHA)).rejects.toMatchObject({ status: 412, code: 'library_changed' });
  });

  it('an answer without a fingerprint is refused', async () => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    await expect(libraryApi.put(file(), null)).rejects.toMatchObject({ code: 'library_answer_invalid' });
  });
});
