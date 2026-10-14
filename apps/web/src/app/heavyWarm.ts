/**
 * THE HEAVY ENGINES, kept fresh. The big, rarely used parts of the app (PDF, PowerPoint, zip, the export and video builders, the readers, the
 * story scenes, the owner's console) are not in the service worker's first download: the first time a dentist uses one, the browser keeps it for
 * good (the "heavy-engines" cache, a CacheFirst rule in vite.config.ts). Their file names carry a content hash, so a new version of an engine is a
 * new file and the old copy stays useless-but-harmless until the cache trims it.
 *
 * This file closes the one gap: after an update, an engine the dentist ALREADY used must still work offline. So, when the app is idle, it reads
 * the build's list of heavy files (/heavy-files.json, written at build time and precached) and downloads, quietly, each file whose engine is in the
 * cache under an older hash. An engine they never used is never downloaded. After a change that does not touch an engine, nothing is downloaded.
 */

export const HEAVY_CACHE = 'heavy-engines';
export const HEAVY_LIST_URL = '/heavy-files.json';
const HEAVY_PREFIX = '/assets/heavy/';
/** Wait this long after the app starts before looking (never competes with what the dentist is opening). */
export const WARM_DELAY_MS = 8000;

/** `assets/heavy/generate-Kpinclb7.js` -> `generate.js` (the engine's name without the content hash); null when the name has no hash part. */
export function engineOf(path: string): string | null {
  const file = path.split('?')[0]!.split('/').pop() ?? '';
  const m = /^(.+)-[A-Za-z0-9_-]{8}(\.[a-z]+)$/.exec(file);
  return m ? `${m[1]}${m[2]}` : null;
}

/** The files of the new build that replace an engine already cached under another hash. Pure. */
export function engineUpdates(cachedPaths: readonly string[], listedPaths: readonly string[]): string[] {
  const have = new Set(cachedPaths);
  const used = new Set(cachedPaths.map(engineOf).filter((e): e is string => e !== null));
  return listedPaths.filter((p) => {
    if (have.has(p)) return false;
    const engine = engineOf(p);
    return engine !== null && used.has(engine);
  });
}

interface WarmEnv {
  caches: Pick<CacheStorage, 'open'>;
  fetch: typeof fetch;
  online: () => boolean;
  saveData: () => boolean;
}

const realEnv = (): WarmEnv => ({
  caches,
  fetch: (...args) => fetch(...args),
  online: () => navigator.onLine !== false,
  saveData: () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true,
});

const isScript = (res: Response) => res.ok && !(res.headers.get('content-type') ?? '').includes('text/html');

/** Downloads the new copy of every engine already cached under an older hash. Returns the files it stored. Never throws. */
export async function warmHeavyEngines(env: WarmEnv = realEnv()): Promise<string[]> {
  try {
    if (!env.online() || env.saveData()) return [];
    const cache = await env.caches.open(HEAVY_CACHE);
    const cached = (await cache.keys()).map((r) => new URL(r.url).pathname).filter((p) => p.startsWith(HEAVY_PREFIX));
    if (cached.length === 0) return [];
    const res = await env.fetch(HEAVY_LIST_URL, { cache: 'no-cache' });
    if (!res.ok) return [];
    const list = ((await res.json()) as { heavy?: unknown }).heavy;
    if (!Array.isArray(list)) return [];
    const listed = list.filter((p): p is string => typeof p === 'string').map((p) => `/${p}`);
    const todo = engineUpdates(cached, listed);
    const stored: string[] = [];
    for (const path of todo) {
      if (!env.online()) break;
      const file = await env.fetch(path);
      if (!isScript(file)) continue;
      // Through the worker the rule has already stored it; if not (a page the worker does not control), store it here.
      if (!(await cache.match(path))) await cache.put(path, file.clone());
      stored.push(path);
    }
    return stored;
  } catch {
    return [];
  }
}

let started = false;

/** Called once at start: looks once, a few seconds after the app opened, and again whenever a new version takes over. */
export function startHeavyWarm(): () => void {
  if (started || typeof window === 'undefined' || typeof caches === 'undefined') return () => undefined;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => void warmHeavyEngines(), WARM_DELAY_MS);
  const onController = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void warmHeavyEngines(), WARM_DELAY_MS);
  };
  navigator.serviceWorker?.addEventListener('controllerchange', onController);
  return () => {
    if (timer) clearTimeout(timer);
    navigator.serviceWorker?.removeEventListener('controllerchange', onController);
    started = false;
  };
}
