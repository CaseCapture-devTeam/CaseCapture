import { describe, expect, it, vi } from 'vitest';
import { HEAVY_CACHE, HEAVY_LIST_URL, engineOf, engineUpdates, warmHeavyEngines } from './heavyWarm';

describe('engineOf', () => {
  it.each([
    ['assets/heavy/generate-Kpinclb7.js', 'generate.js'],
    ['/assets/heavy/pdf.worker.min-BmVo14Nb.mjs', 'pdf.worker.min.mjs'],
    ['/assets/heavy/ExportCheckPage-tYvqzagV.js', 'ExportCheckPage.js'],
    ['/assets/heavy/pptxgen.es-uQpzE8UE.js', 'pptxgen.es.js'],
    ['/assets/heavy/AccessMatrix-CAoTsI5_.js', 'AccessMatrix.js'],
    ['/assets/heavy/a-b-c-AbCdEfGh.js?x=1', 'a-b-c.js'],
  ])('%s -> %s', (path, engine) => expect(engineOf(path)).toBe(engine));

  it('a name without a hash part is not an engine', () => {
    expect(engineOf('/assets/heavy/readme.txt')).toBeNull();
  });
});

describe('engineUpdates', () => {
  const cached = ['/assets/heavy/generate-AAAAAAAA.js', '/assets/heavy/pdf-BBBBBBBB.js'];

  it('an engine the dentist used, under a new hash, is to be fetched', () => {
    expect(engineUpdates(cached, ['/assets/heavy/generate-CCCCCCCC.js', '/assets/heavy/pdf-BBBBBBBB.js'])).toEqual(['/assets/heavy/generate-CCCCCCCC.js']);
  });

  it('an engine never used is never fetched', () => {
    expect(engineUpdates(cached, ['/assets/heavy/pptxgen.es-DDDDDDDD.js', '/assets/heavy/Finance-EEEEEEEE.js'])).toEqual([]);
  });

  it('nothing changed: nothing to fetch', () => {
    expect(engineUpdates(cached, [...cached])).toEqual([]);
  });

  it('an empty cache: nothing to fetch', () => {
    expect(engineUpdates([], ['/assets/heavy/generate-CCCCCCCC.js'])).toEqual([]);
  });
});

function fakeEnv(opts: { cached: string[]; list: unknown; online?: boolean; saveData?: boolean; files?: Record<string, { type: string; ok?: boolean }> }) {
  const store = new Map<string, Response>(opts.cached.map((p) => [p, new Response('x')]));
  const cache = {
    keys: async () => [...store.keys()].map((p) => new Request(`https://app.example${p}`)),
    match: async (p: string) => store.get(p),
    put: vi.fn(async (p: string, r: Response) => void store.set(p, r)),
  };
  const fetched: string[] = [];
  const fetchFn = vi.fn(async (url: string) => {
    if (url === HEAVY_LIST_URL) return new Response(JSON.stringify(opts.list), { status: 200 });
    fetched.push(url);
    const f = opts.files?.[url] ?? { type: 'text/javascript' };
    return new Response('code', { status: f.ok === false ? 404 : 200, headers: { 'content-type': f.type } });
  });
  const open = vi.fn(async (name: string) => {
    expect(name).toBe(HEAVY_CACHE);
    return cache;
  });
  return {
    env: { caches: { open } as unknown as CacheStorage, fetch: fetchFn as unknown as typeof fetch, online: () => opts.online ?? true, saveData: () => opts.saveData ?? false },
    cache,
    fetched,
    fetchFn,
    store,
  };
}

describe('warmHeavyEngines', () => {
  it('brings in the new copy of an engine already used, and stores it', async () => {
    const t = fakeEnv({ cached: ['/assets/heavy/generate-AAAAAAAA.js'], list: { heavy: ['assets/heavy/generate-CCCCCCCC.js', 'assets/heavy/pdf-BBBBBBBB.js'] } });
    await expect(warmHeavyEngines(t.env)).resolves.toEqual(['/assets/heavy/generate-CCCCCCCC.js']);
    expect(t.fetched).toEqual(['/assets/heavy/generate-CCCCCCCC.js']);
    expect(t.store.has('/assets/heavy/generate-CCCCCCCC.js')).toBe(true);
  });

  it('nothing cached yet (no engine ever used): it does not even read the list', async () => {
    const t = fakeEnv({ cached: [], list: { heavy: ['assets/heavy/generate-CCCCCCCC.js'] } });
    await expect(warmHeavyEngines(t.env)).resolves.toEqual([]);
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  it('nothing changed: reads the list and downloads nothing', async () => {
    const t = fakeEnv({ cached: ['/assets/heavy/generate-AAAAAAAA.js'], list: { heavy: ['assets/heavy/generate-AAAAAAAA.js'] } });
    await expect(warmHeavyEngines(t.env)).resolves.toEqual([]);
    expect(t.fetched).toEqual([]);
  });

  it('offline or data-saver: nothing at all', async () => {
    for (const extra of [{ online: false }, { saveData: true }]) {
      const t = fakeEnv({ cached: ['/assets/heavy/generate-AAAAAAAA.js'], list: { heavy: ['assets/heavy/generate-CCCCCCCC.js'] }, ...extra });
      await expect(warmHeavyEngines(t.env)).resolves.toEqual([]);
      expect(t.fetchFn).not.toHaveBeenCalled();
    }
  });

  it('the server answers with the app front page (the file is gone): it is not stored as a script', async () => {
    const t = fakeEnv({
      cached: ['/assets/heavy/generate-AAAAAAAA.js'],
      list: { heavy: ['assets/heavy/generate-CCCCCCCC.js'] },
      files: { '/assets/heavy/generate-CCCCCCCC.js': { type: 'text/html; charset=utf-8' } },
    });
    await expect(warmHeavyEngines(t.env)).resolves.toEqual([]);
    expect(t.cache.put).not.toHaveBeenCalled();
  });

  it('a damaged list or a failing network never throws', async () => {
    const bad = fakeEnv({ cached: ['/assets/heavy/generate-AAAAAAAA.js'], list: { nope: 1 } });
    await expect(warmHeavyEngines(bad.env)).resolves.toEqual([]);
    const boom = fakeEnv({ cached: ['/assets/heavy/generate-AAAAAAAA.js'], list: { heavy: [] } });
    boom.env.fetch = (async () => {
      throw new Error('network');
    }) as unknown as typeof fetch;
    await expect(warmHeavyEngines(boom.env)).resolves.toEqual([]);
  });
});
