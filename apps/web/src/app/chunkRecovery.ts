import { lazy, type ComponentType } from 'react';
import { applyNowIfSafe, noteChunkTrouble } from './appUpdate';

/**
 * AN OLD PAGE AFTER A DEPLOY. Every file of the app has a hashed name, and the server keeps only the newest set. A page that was opened
 * before a deploy and now asks for a part of the app it has not loaded yet (a screen, the PDF engine) can find that file gone: the browser
 * says "Failed to fetch dynamically imported module". The dentist must never see that as an error. The steps:
 *   1. one quiet retry (the network may just have blinked);
 *   2. if it fails again, the page knows it is old (noteChunkTrouble looks for the new version at once);
 *   3. the screen that would have been drawn says "Getting the latest version…" (UpdatingScreen) and switches the new version on at the next
 *      moment when nothing can be lost; the page comes back at the same address.
 * Vite also fires "vite:preloadError" when the files a part depends on cannot be loaded: that goes to step 2 as well.
 */

/** How long to wait before the one retry of a part that failed to load. */
export const IMPORT_RETRY_MS = 700;

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Failed to load module script|ChunkLoadError/i;

/** Is this the error a browser gives when a part of the app could not be loaded? */
export function isChunkLoadError(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : typeof e === 'string' ? e : '';
  return CHUNK_ERROR.test(text);
}

/** `import()` with one quiet retry; if it fails again the page is told it is old (and the error goes on to the screen's boundary). */
export async function importWithRetry<T>(load: () => Promise<T>, retryMs = IMPORT_RETRY_MS): Promise<T> {
  try {
    return await load();
  } catch (first) {
    if (!isChunkLoadError(first)) throw first;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
    try {
      return await load();
    } catch (second) {
      if (isChunkLoadError(second)) noteChunkTrouble();
      throw second;
    }
  }
}

/** `React.lazy` for a screen, with the quiet retry. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRoute<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => importWithRetry(load));
}

/** Listens for Vite's "a file this part needs could not be loaded". The error itself still goes on (the screen shows "Getting the latest version…"). */
export function startChunkRecovery(): () => void {
  const onPreloadError = () => noteChunkTrouble();
  window.addEventListener('vite:preloadError', onPreloadError);
  return () => window.removeEventListener('vite:preloadError', onPreloadError);
}

/** How often the "getting the latest version" screen looks for a safe moment. */
export const RECOVER_EVERY_MS = 1000;

/**
 * Called by the "getting the latest version" screen: the new version is switched on at the first moment when nothing can be lost, and the
 * page reloads onto it at the same address. Returns a function that stops looking (the screen went away).
 */
export function recoverFromChunkTrouble(): () => void {
  noteChunkTrouble();
  const tick = () => {
    if (applyNowIfSafe()) clearInterval(timer);
  };
  const timer = setInterval(tick, RECOVER_EVERY_MS);
  tick();
  return () => clearInterval(timer);
}
