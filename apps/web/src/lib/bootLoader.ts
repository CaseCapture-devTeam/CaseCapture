/**
 * The loading screen of the link pages (`/s/`, `/p/`, `/j/`, `/e/`) is drawn by a script in `index.html` before any file of the app arrives (it keeps
 * `window.__ccLoader`). The first part of its ring (0 to 45) is the app's own files arriving; from there THIS file lets the page take over:
 *
 *   45  the route is on screen              ("Getting the app ready…")
 *   45 to 85  the locked page is downloading (real bytes when the server tells the size, else a slow creep)   ("Downloading the case (locked)…")
 *   85 to 97  unlocking it on this phone      ("Unlocking on this phone…")
 *   100 the page is drawn, the screen fades out; on any error the screen goes away at once and the page's own message shows.
 *
 * Everything here is a quiet no-op where the loading screen is not there (any other page, a tab that was opened inside the app, tests).
 */

export type LoaderStep = 'connect' | 'app' | 'download' | 'unlock' | 'almost';
interface Loader {
  set(pct: number, step?: LoaderStep, creeping?: boolean): void;
  done(): void;
  fail(): void;
}

export const LOADER_APP_PCT = 45;
export const LOADER_DOWNLOAD_END = 85;
export const LOADER_UNLOCK_END = 97;

const loader = (): Loader | null => (typeof window === 'undefined' ? null : ((window as unknown as { __ccLoader?: Loader }).__ccLoader ?? null));

let ended = false;
const endListeners = new Set<() => void>();
function end(): void {
  ended = true;
  const fns = [...endListeners];
  endListeners.clear();
  fns.forEach((fn) => fn());
}

/** Tell the loading screen how far the page is (0 to 100; it never goes back) and what it is doing now. `creeping` = a made-up movement that keeps the ring alive but is not real progress. */
export function loaderSet(pct: number, step?: LoaderStep, creeping = false): void {
  try {
    if (creeping) loader()?.set(pct, step, true);
    else loader()?.set(pct, step);
  } catch {
    /* a loading screen that misbehaves must never stop the page */
  }
}
/** The page is drawn: 100, then the screen fades out. */
export function loaderDone(): void {
  try {
    loader()?.done();
  } catch {
    /* see above */
  }
  end();
}
/** Something went wrong: take the screen away at once so the page's own message is seen. */
export function loaderFail(): void {
  try {
    loader()?.fail();
  } catch {
    /* see above */
  }
  end();
}

/** True for the addresses whose first screen is the loading screen of index.html (a shared case, a patient page, an invitation, an `/e/` page). */
export const isLinkPath = (path: string): boolean => /^\/(s|p|j|e)\/[^/?#]+/.test(path);

/**
 * Runs `fn` once the link page has finished (its case is drawn or it showed its own message) plus a short pause, so that what the app does quietly in the
 * background (the offline copy of the whole app, about 3 MB) never competes with the page the visitor came for. On any other page, or when the loading
 * screen is not there, `fn` runs at once. A page that never finishes does not hold it back for ever (`maxMs`). Returns a cancel function.
 */
export function afterLinkPageShown(fn: () => void, opts: { pauseMs?: number; maxMs?: number } = {}): () => void {
  if (typeof window === 'undefined' || !isLinkPath(window.location.pathname) || !loader() || ended) {
    fn();
    return () => undefined;
  }
  let cancelled = false;
  let pause = 0;
  const run = () => {
    if (cancelled) return;
    cancelled = true;
    window.clearTimeout(pause);
    window.clearTimeout(cap);
    endListeners.delete(onEnd);
    fn();
  };
  const onEnd = () => {
    pause = window.setTimeout(run, opts.pauseMs ?? 1500);
  };
  const cap = window.setTimeout(run, opts.maxMs ?? 30_000);
  endListeners.add(onEnd);
  return () => {
    cancelled = true;
    window.clearTimeout(pause);
    window.clearTimeout(cap);
    endListeners.delete(onEnd);
  };
}

/** Runs `fn` once what React just committed has been painted (two frames; a timer covers a tab that does not draw). */
export function afterPaint(fn: () => void): () => void {
  let fired = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    fn();
  };
  let raf = 0;
  if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(() => requestAnimationFrame(fire));
  const timer = window.setTimeout(fire, 250);
  return () => {
    fired = true;
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    window.clearTimeout(timer);
  };
}

/** Creeps from `from` toward `to` (never reaching it) with the time constant `tauMs`, until stopped. For waits whose length nobody knows. */
export function startCreep(from: number, to: number, step: LoaderStep, tauMs = 5000): () => void {
  const t0 = Date.now();
  const tick = () => loaderSet(from + (to - from) * (1 - Math.exp(-(Date.now() - t0) / tauMs)) * 0.97, step, true);
  tick();
  const timer = window.setInterval(tick, 250);
  return () => window.clearInterval(timer);
}

/**
 * The ring while the locked page downloads (45 to 85). `onProgress` takes the fraction of the file that arrived (0 to 1), or null when the server did not
 * say how big the file is: then a slow creep keeps the ring moving instead. Call `stop` when the download ends, however it ends.
 */
export function downloadMeter(): { onProgress: (fraction: number | null) => void; stop: () => void } {
  let creepStop: (() => void) | null = null;
  let known = false;
  loaderSet(LOADER_APP_PCT, 'download');
  // a file whose size is not known (or one that is slow to start) gets the creep after a short wait
  const wait = window.setTimeout(() => {
    if (!known) creepStop = startCreep(LOADER_APP_PCT, LOADER_DOWNLOAD_END - 1, 'download', 6000);
  }, 700);
  return {
    onProgress: (fraction) => {
      if (fraction === null || !Number.isFinite(fraction)) return;
      known = true;
      creepStop?.();
      creepStop = null;
      loaderSet(LOADER_APP_PCT + (LOADER_DOWNLOAD_END - LOADER_APP_PCT) * Math.max(0, Math.min(1, fraction)), 'download');
    },
    stop: () => {
      window.clearTimeout(wait);
      creepStop?.();
      creepStop = null;
    },
  };
}
