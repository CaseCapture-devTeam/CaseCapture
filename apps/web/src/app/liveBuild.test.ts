import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_CHECK_MS, fetchLiveBuild } from './liveBuild';

const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchLiveBuild (which build is live?)', () => {
  it('asks /version.json with no saved copy allowed, and a changing address so nothing in between can answer', async () => {
    fetchMock.mockResolvedValue(answer({ build: 'abc1234-lq3x9' }));
    await expect(fetchLiveBuild()).resolves.toBe('abc1234-lq3x9');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/^\/version\.json\?t=\d+$/);
    expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit' });
  });

  it.each([
    ['a server error', answer({ build: 'x' }, false)],
    ['the app front page instead of the file (HTML)', { ok: true, json: async () => Promise.reject(new SyntaxError('Unexpected token <')) } as unknown as Response],
    ['no build in it', answer({})],
    ['a build that is not text', answer({ build: 42 })],
    ['an odd id', answer({ build: '<script>' })],
    ['an empty id', answer({ build: '  ' })],
    ['"dev" (a build made without an id)', answer({ build: 'dev' })],
  ])('answers null for %s', async (_name, res) => {
    fetchMock.mockResolvedValue(res);
    await expect(fetchLiveBuild()).resolves.toBeNull();
  });

  it('answers null when offline (the request fails)', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchLiveBuild()).resolves.toBeNull();
  });

  it('gives up after the time it was given (1.5 s at open) and answers null', async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    );
    const out = fetchLiveBuild(OPEN_CHECK_MS);
    let done = false;
    void out.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(OPEN_CHECK_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(out).resolves.toBeNull();
  });

  it('the open check allows 1.5 seconds', () => {
    expect(OPEN_CHECK_MS).toBe(1500);
  });
});
