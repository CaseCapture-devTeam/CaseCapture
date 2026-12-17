import { hideUpdateScreen, isUpdateScreenShowing, showUpdateLater } from '@/lib/bootLoader';
import { RELOAD_WATCHDOG_MS, cannotSelfReload, forceUpdate, isFramed, verifyAfterUpdate, type VerifyOutcome } from './appUpdate';
import { ownBuildId } from './buildId';
import { reloadStaleFrame } from './frameFresh';
import { OPEN_CHECK_MS, fetchLiveBuild } from './liveBuild';

/**
 * THE UPDATE AT OPEN. "The best timing is when the user opens the app, first, before doing anything": main.tsx draws nothing until `openUpdateCheck` has
 * answered. The question to `/version.json` is started as the very first thing the page does (openFetchEarly.ts, before the rest of the app is even
 * read), so by the time the app is ready the answer is usually already there and nothing waits. It takes 1.5 seconds at most.
 *   - the live build is a different one than the one running -> the full-screen "Updating to the latest version…" shows, the new version is switched on and
 *     the page reloads onto it (this function then never returns: the page is replaced);
 *   - a page inside a FRAME (the link for another app in another company's system) never updates itself, so it gets one reload when it is behind (frameFresh.ts), the only exception;
 *   - the same build, no answer (offline, slow, file missing), a link page, a development build -> returns at once and the saved version opens, as it always did;
 *   - the update was tried and could not finish -> returns, the saved version opens (the next check tries again).
 * FIRST, when the page comes back from an update reload, it checks that it really is the new build (verifyAfterUpdate in appUpdate.ts): still the old one ->
 * the hard recovery (the offline copy is dropped and the page loads from the network), once per build; offline or still old after that -> "Could not update
 * now. We will try again." and the app opens as it is. The "Updating…" ring that index.html put back on such a page stays until this is decided.
 */
let early: Promise<string | null> | null = null;

/** After a frame was sent to reload, how long the old page waits to be replaced before it opens as it is. */
const FRAME_RELOAD_WAIT_MS = 4000;

/** Starts the question now (once). Called from openFetchEarly.ts at the very top of the page's start. */
export function beginOpenFetch(): Promise<string | null> {
  if (!early) {
    const skip = typeof window === 'undefined' || !ownBuildId() || cannotSelfReload() || navigator.onLine === false;
    early = skip ? Promise.resolve(null) : fetchLiveBuild(OPEN_CHECK_MS);
  }
  return early;
}

/** Waits for the answer and, when a newer build is live, updates NOW. Returns only when the app should open as it is. Never throws. */
export async function openUpdateCheck(): Promise<void> {
  let outcome: VerifyOutcome = 'none';
  /** forceUpdate already took care of the screen (it says "will try again" itself). */
  let screenDone = false;
  try {
    // A frame is never updated by the rest of this file; if it is behind it reloads once, right here, before anything is drawn (and keeps its address as it is).
    if (isFramed() && (await reloadStaleFrame())) {
      await new Promise((resolve) => setTimeout(resolve, FRAME_RELOAD_WAIT_MS));
      return;
    }
    outcome = await verifyAfterUpdate(beginOpenFetch);
    if (outcome === 'recovering') {
      // the page is being replaced by the one from the network; a page that is still here after a while opens as it is
      await new Promise((resolve) => setTimeout(resolve, RELOAD_WATCHDOG_MS));
      return;
    }
    if (outcome === 'later') return;
    const own = ownBuildId();
    const live = await beginOpenFetch();
    if (!own || !live || live === own) return;
    screenDone = (await forceUpdate('open', live)) === 'failed';
  } catch {
    /* whatever goes wrong here, the saved version opens */
  } finally {
    // The ring that index.html put back on a page that came back from an update reload: "will try again" when it could not be done, else it simply goes.
    if (!screenDone && isUpdateScreenShowing()) {
      if (outcome === 'later' || outcome === 'recovering') showUpdateLater();
      else hideUpdateScreen();
    }
  }
}

/** Tests only. */
export function resetOpenFetch(): void {
  early = null;
}
