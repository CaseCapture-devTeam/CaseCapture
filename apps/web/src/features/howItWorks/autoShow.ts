import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { kvGet, kvSet } from '@/storage/db';
import { SEEN_STORY_VERSION_KEY, STORY_VERSION, autoShowDecision } from './logic';

/** The story opened by itself once in this visit (a page load). Stops "Back" from bouncing the dentist into it again. */
let shownThisVisit = false;
/** For tests only. */
export function resetAutoShowForTests() {
  shownThisVisit = false;
}

/** Remember (in this dentist's own settings) that they have seen the story: it was finished, skipped, or they already work with cases. */
export function markStorySeen() {
  if (useSession.getState().status !== 'signedIn') return;
  const s = useSettings.getState();
  if (s.loaded && !s.onboarded) s.patch({ onboarded: true });
}

/**
 * Remember (on this device, in this dentist's own database) that they have seen the current version of the story, so the one-time
 * "See what's new" chip never shows for it. A newer note already there is never turned back. Never throws: a failed note only means the chip shows once more.
 */
export async function markWhatsNewSeen(): Promise<void> {
  if (useSession.getState().status !== 'signedIn') return;
  try {
    const seen = await kvGet<number>(SEEN_STORY_VERSION_KEY, 0);
    if (!(typeof seen === 'number' && seen >= STORY_VERSION)) await kvSet(SEEN_STORY_VERSION_KEY, STORY_VERSION);
  } catch {
    /* the note could not be saved: the chip may show once more, which is harmless */
  }
}

/** The dentist watched the story to the end or skipped it: both notes (past the first run, and the current version seen). */
export function markStoryWatched() {
  markStorySeen();
  void markWhatsNewSeen();
}

/**
 * Home calls this with the number of cases on the device (null while still loading). A new dentist with no cases is taken to the
 * story once; a dentist who already has cases never is (and we note that they are past it). "Back" from the story returns to Home
 * without opening it again.
 */
export function useFirstRunStory(caseCount: number | null) {
  const nav = useNavigate();
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  useEffect(() => {
    const what = autoShowDecision({ settingsLoaded: loaded, onboarded, caseCount, alreadyShownThisVisit: shownThisVisit });
    if (what === 'markSeen') markStorySeen();
    else if (what === 'show') {
      shownThisVisit = true;
      // A brand-new dentist is about to see every scene, so the "See what's new" chip is never for them.
      void markWhatsNewSeen();
      nav('/how-it-works', { replace: true, state: { welcome: true } });
    }
  }, [loaded, onboarded, caseCount, nav]);
}
