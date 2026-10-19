import { forceUpdate, isLinkPage } from './appUpdate';
import { ownBuildId } from './buildId';
import { OPEN_CHECK_MS, fetchLiveBuild } from './liveBuild';

/**
 * THE UPDATE AT OPEN. "The best timing is when the user opens the app, first, before doing anything": main.tsx draws nothing until `openUpdateCheck` has
 * answered. The question to `/version.json` is started as the very first thing the page does (openFetchEarly.ts, before the rest of the app is even
 * read), so by the time the app is ready the answer is usually already there and nothing waits. It takes 1.5 seconds at most.
 *   - the live build is a different one than the one running -> the full-screen "Updating to the latest version…" shows, the new version is switched on and
 *     the page reloads onto it (this function then never returns: the page is replaced);
 *   - the same build, no answer (offline, slow, file missing), a link page, a development build -> returns at once and the saved version opens, as it always did;
 *   - the update was tried and could not finish -> returns, the saved version opens (the next check tries again).
 */
let early: Promise<string | null> | null = null;

/** Starts the question now (once). Called from openFetchEarly.ts at the very top of the page's start. */
export function beginOpenFetch(): Promise<string | null> {
  if (!early) {
    const skip = typeof window === 'undefined' || !ownBuildId() || isLinkPage(window.location.pathname) || navigator.onLine === false;
    early = skip ? Promise.resolve(null) : fetchLiveBuild(OPEN_CHECK_MS);
  }
  return early;
}

/** Waits for the answer and, when a newer build is live, updates NOW. Returns only when the app should open as it is. Never throws. */
export async function openUpdateCheck(): Promise<void> {
  try {
    const own = ownBuildId();
    const live = await beginOpenFetch();
    if (!own || !live || live === own) return;
    await forceUpdate('open', live);
  } catch {
    /* whatever goes wrong here, the saved version opens */
  }
}

/** Tests only. */
export function resetOpenFetch(): void {
  early = null;
}
