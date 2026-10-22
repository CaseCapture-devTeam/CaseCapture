// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HASHED_NAME_PATTERN } from '../../vite.chunks';

/**
 * public/shell-sw.js runs inside the generated service worker, before Workbox's own routes. Here it runs against a made-up worker: a saved copy (Workbox's
 * precache, kept under addresses with a revision added) and a network the test answers.
 */
const root = join(__dirname, '..', '..');
const source = readFileSync(join(root, 'public', 'shell-sw.js'), 'utf8');
const ORIGIN = 'https://app.test';

const page = (build: string) => `<!doctype html><html><head><meta name="cc-build" content="${build}" /></head><body>app ${build}</body></html>`;
const html = (build: string) => new Response(page(build), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const js = (text: string) => new Response(text, { status: 200, headers: { 'content-type': 'text/javascript' } });

interface Net {
  /** How the network answers an address (a Response, an error, or a promise that never ends). */
  answer: (path: string) => Promise<Response>;
}

function load(opts: { saved?: Record<string, () => Response>; online?: boolean; net: Net }) {
  let listener: ((e: unknown) => void) | null = null;
  const saved = opts.saved ?? {};
  const asked: string[] = [];
  const caches = {
    keys: async () => ['heavy-engines', `workbox-precache-v2-${ORIGIN}/`],
    open: async (name: string) => ({
      match: async (url: string, o?: { ignoreSearch?: boolean }) => {
        if (!name.startsWith('workbox-precache')) return undefined;
        const path = new URL(url).pathname;
        expect(o?.ignoreSearch).toBe(true);
        return saved[path]?.();
      },
    }),
  };
  const fetchFn = vi.fn(async (req: { url: string }) => {
    const path = new URL(req.url).pathname;
    asked.push(path);
    return opts.net.answer(path);
  });
  const worker = {
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (type === 'fetch') listener = fn;
    },
    location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
    navigator: { onLine: opts.online ?? true },
  };
  new Function('self', 'caches', 'fetch', source)(worker, caches, fetchFn);

  /** One request through the worker: what it answered (undefined = left to Workbox / the browser), and whether Workbox still sees it. */
  function request(path: string, init: { mode?: string; method?: string; clientId?: string; resultingClientId?: string; origin?: string } = {}) {
    let answer: Promise<Response> | undefined;
    const stop = vi.fn();
    const event = {
      request: { url: `${init.origin ?? ORIGIN}${path}`, method: init.method ?? 'GET', mode: init.mode ?? 'cors' },
      clientId: init.clientId ?? '',
      resultingClientId: init.resultingClientId ?? '',
      respondWith: (p: Promise<Response>) => void (answer = p),
      stopImmediatePropagation: stop,
    };
    listener!(event);
    return { answer, workboxSeesIt: stop.mock.calls.length === 0 };
  }
  const navigate = (path: string, client = 'c1') => request(path, { mode: 'navigate', resultingClientId: client });
  const text = async (r: Promise<Response> | undefined) => (r ? (await r).text() : 'left to Workbox');
  return { request, navigate, text, asked, fetchFn };
}

const instant = (map: Record<string, () => Response>): Net => ({
  answer: async (path) => {
    const f = map[path] ?? map['*'];
    if (!f) throw new TypeError('Failed to fetch');
    return f();
  },
});
const never: Net = { answer: () => new Promise<Response>(() => undefined) };
const broken: Net = {
  answer: async () => {
    throw new TypeError('Failed to fetch');
  },
};

afterEach(() => {
  vi.useRealTimers();
});

describe('shell-sw.js: the app page comes from the network first', () => {
  it('online: the network answers, and Workbox (which would answer from the saved copy) never sees the request', async () => {
    const sw = load({ saved: { '/index.html': () => html('old') }, net: instant({ '*': () => html('new') }) });
    const r = sw.navigate('/cases/abc');
    expect(r.workboxSeesIt).toBe(false);
    expect(await sw.text(r.answer)).toContain('app new');
    expect(sw.asked).toEqual(['/cases/abc']);
  });

  it('the start address "/" too (Workbox would map it to its saved index.html)', async () => {
    const sw = load({ saved: { '/index.html': () => html('old') }, net: instant({ '/': () => html('new') }) });
    expect(await sw.text(sw.navigate('/').answer)).toContain('app new');
  });

  it('a very slow network: after 1.2 seconds the saved copy opens', async () => {
    vi.useFakeTimers();
    const sw = load({ saved: { '/index.html': () => html('old') }, net: never });
    const r = sw.navigate('/cases');
    let done = false;
    void r.answer!.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1100);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(await sw.text(r.answer)).toContain('app old');
  });

  it('a very slow network and no saved copy yet (the very first visit): it keeps waiting for the network', async () => {
    vi.useFakeTimers();
    let release: (r: Response) => void = () => undefined;
    const sw = load({ net: { answer: () => new Promise<Response>((ok) => (release = ok)) } });
    const r = sw.navigate('/cases');
    await vi.advanceTimersByTimeAsync(10_000);
    release(html('new'));
    expect(await sw.text(r.answer)).toContain('app new');
  });

  it('no network (an error): the saved copy', async () => {
    const sw = load({ saved: { '/index.html': () => html('old') }, net: broken });
    expect(await sw.text(sw.navigate('/settings').answer)).toContain('app old');
  });

  it('offline: the saved copy at once, the network is not even asked', async () => {
    const sw = load({ saved: { '/index.html': () => html('old') }, online: false, net: instant({ '*': () => html('new') }) });
    expect(await sw.text(sw.navigate('/cases').answer)).toContain('app old');
    expect(sw.asked).toEqual([]);
  });

  it('no network and no saved copy: a network error (the browser shows its own page)', async () => {
    const sw = load({ net: broken });
    const res = await sw.navigate('/cases').answer!;
    expect(res.type).toBe('error');
  });

  it.each(['/v1/auth/login', '/api/x', '/health', '/ocr/eng.traineddata', '/reset', '/reset.html'])('never touches the navigation to %s', (path) => {
    const sw = load({ saved: { '/index.html': () => html('old') }, net: instant({ '*': () => html('new') }) });
    const r = sw.navigate(path);
    expect(r.answer).toBeUndefined();
    expect(r.workboxSeesIt).toBe(true);
  });

  it('never touches another site, or anything but GET', () => {
    const sw = load({ net: instant({}) });
    expect(sw.request('/assets/index.js', { origin: 'https://other.test' }).answer).toBeUndefined();
    expect(sw.request('/assets/index.js', { method: 'POST' }).answer).toBeUndefined();
    expect(sw.request('/', { mode: 'navigate', method: 'POST' }).answer).toBeUndefined();
  });
});

describe('shell-sw.js: the fixed-name files follow the page they belong to', () => {
  const savedCopy = {
    '/index.html': () => html('b1'),
    '/assets/index.js': () => js('main b1'),
    '/assets/i18n/i18n-en.js': () => js('words b1'),
  };

  it('nothing was published since the saved copy (the page from the network is the same version): the saved files answer, no download', async () => {
    const sw = load({ saved: savedCopy, net: instant({ '/cases': () => html('b1'), '*': () => js('main b2') }) });
    await sw.navigate('/cases', 'c1').answer;
    expect(await sw.text(sw.request('/assets/index.js', { clientId: 'c1' }).answer)).toBe('main b1');
    expect(await sw.text(sw.request('/assets/i18n/i18n-en.js', { clientId: 'c1' }).answer)).toBe('words b1');
    expect(sw.asked).toEqual(['/cases']);
  });

  it('a new version is live (the page from the network is newer than the saved copy): its files come from the network, never the old saved ones', async () => {
    const sw = load({ saved: savedCopy, net: instant({ '/cases': () => html('b2'), '/assets/index.js': () => js('main b2'), '/assets/i18n/i18n-en.js': () => js('words b2') }) });
    await sw.navigate('/cases', 'c1').answer;
    const r = sw.request('/assets/index.js', { clientId: 'c1' });
    expect(r.workboxSeesIt).toBe(false);
    expect(await sw.text(r.answer)).toBe('main b2');
    expect(await sw.text(sw.request('/assets/i18n/i18n-en.js', { clientId: 'c1' }).answer)).toBe('words b2');
  });

  it('...and if the network breaks in between, the saved file is better than nothing', async () => {
    let up = true;
    const sw = load({
      saved: savedCopy,
      net: {
        answer: async (path) => {
          if (!up) throw new TypeError('Failed to fetch');
          return path === '/cases' ? html('b2') : js('main b2');
        },
      },
    });
    await sw.navigate('/cases', 'c1').answer;
    up = false;
    expect(await sw.text(sw.request('/assets/index.js', { clientId: 'c1' }).answer)).toBe('main b1');
  });

  it('the page itself came from the saved copy (slow network): its files come from the saved copy too, so the versions never mix', async () => {
    vi.useFakeTimers();
    const sw = load({ saved: savedCopy, net: never });
    const nav = sw.navigate('/cases', 'c1');
    await vi.advanceTimersByTimeAsync(1300);
    expect(await sw.text(nav.answer)).toContain('app b1');
    const r = sw.request('/assets/index.js', { clientId: 'c1' });
    expect(await sw.text(r.answer)).toBe('main b1');
  });

  it('a page this worker did not open (unknown): the network first', async () => {
    const sw = load({ saved: savedCopy, net: instant({ '*': () => js('main b2') }) });
    expect(await sw.text(sw.request('/assets/index.js', { clientId: 'zz' }).answer)).toBe('main b2');
  });

  it('a file the server no longer has (404) falls back to the saved one when there is one', async () => {
    const sw = load({ saved: savedCopy, net: instant({ '*': () => new Response('gone', { status: 404 }) }) });
    expect(await sw.text(sw.request('/assets/i18n/i18n-en.js').answer)).toBe('words b1');
    expect((await sw.request('/assets/i18n/i18n-gone.js').answer!).status).toBe(404);
  });

  it('exactly the files without a hash in their name are handled here; hashed ones stay with Workbox (a new name for new content: never stale)', () => {
    const sw = load({ net: instant({ '*': () => js('x') }) });
    const handled = (p: string) => sw.request(p).answer !== undefined;
    for (const p of ['/assets/index.js', '/assets/i18n/i18n-en.js', '/assets/i18n/i18n-features-team.js', '/heavy-files.json', '/boot-guard.js']) expect(handled(p), p).toBe(true);
    for (const p of ['/assets/react-IpA8Qn9U.js', '/assets/index-CqRkTWyV.css', '/assets/heavy/html-BhA0XjPZ.js', '/favicon.svg', '/version.json', '/sw.js']) expect(handled(p), p).toBe(false);
    // the same split as the build's own rule (vite.chunks.ts): unhashed under assets/ = handled here
    for (const name of ['assets/index.js', 'assets/i18n/i18n-en.js']) expect(HASHED_NAME_PATTERN.test(name)).toBe(false);
    expect(HASHED_NAME_PATTERN.test('assets/react-IpA8Qn9U.js')).toBe(true);
  });
});

describe('the generated worker loads shell-sw.js first, and it is not precached', () => {
  const config = readFileSync(join(root, 'vite.config.ts'), 'utf8');
  it('importScripts: shell-sw.js before push-sw.js (so its answer comes before Workbox routes)', () => {
    expect(config).toContain("importScripts: ['shell-sw.js', 'push-sw.js']");
  });
  it('shell-sw.js and the reset page are left out of the saved copy', () => {
    const ignores = /globIgnores: \[([^\]]*)\]/.exec(config)?.[1] ?? '';
    for (const f of ["'shell-sw.js'", "'reset.html'", "'reset.js'", "'push-sw.js'"]) expect(ignores).toContain(f);
  });
  it('the site asks for it again every time (public/_headers)', () => {
    const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
    expect(headers).toMatch(/\/shell-sw\.js\n\s+Cache-Control: no-cache/);
  });
});
