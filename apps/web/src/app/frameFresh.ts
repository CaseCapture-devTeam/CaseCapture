import { isFramed, pageActions } from './appUpdate';
import { ownBuildId } from './buildId';
import { OPEN_CHECK_MS, fetchLiveBuild } from './liveBuild';
import { dropOfflineCopy } from './offlineCopy';

/**
 * A FRAME GETS THE NEWEST VERSION BY RELOADING ONCE. The "link for another app" page sits inside another company's system, and a frame never updates itself (appUpdate.ts: a framed page is never
 * reloaded by an update, the outer page may be in the middle of something). So a frame that was opened from an old saved copy of the app stayed old for good: an old copy does not know the
 * forgiving address reading and the key recovery, and showed "the link is incomplete" for an address another system had changed a little - while the same link, opened on a fresh device,
 * worked.
 *
 * The one exception to "a frame never reloads", made here at the very start (before anything is drawn, so nothing is lost): when the page is in a frame and `/version.json` names another build than the
 * one running, the offline copy is dropped (exactly the update's hard recovery: no case, photo or setting is touched) and the frame reloads ONCE. The reload keeps the address as it is, including
 * everything after the `#` (the case key). It is guarded by the build it was going to, kept for this tab: the same target is never tried twice, a failed note (a browser that refuses storage inside a
 * frame) means no reload at all, and a check that fails (offline, slow, no answer) draws the page as it is. It can never loop and it can never block drawing for more than the 1.5 s question.
 */

/** sessionStorage key: the build the last reload of this frame was going to. */
export const FRAME_RELOAD_KEY = 'cc.frameReload';

/** How long the offline copy may take to be dropped before the reload goes ahead anyway. */
const DROP_MS = 2500;

/** True when the frame was sent to reload (the caller then draws nothing and waits for the page to be replaced). Never throws. */
export async function reloadStaleFrame(): Promise<boolean> {
  try {
    if (!isFramed()) return false;
    const own = ownBuildId();
    if (!own || navigator.onLine === false) return false;
    const live = await fetchLiveBuild(OPEN_CHECK_MS);
    if (!live || live === own) return false;
    // Once per target build. If the note cannot be read or written, there is no way to promise "once", so nothing is done.
    if (window.sessionStorage.getItem(FRAME_RELOAD_KEY) === live) return false;
    window.sessionStorage.setItem(FRAME_RELOAD_KEY, live);
    await dropOfflineCopy(DROP_MS);
    pageActions.reload();
    return true;
  } catch {
    return false;
  }
}
