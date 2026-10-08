import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { kvGet, kvSet } from '@/storage/db';
import { useAccountUsesDrive } from '@/features/drive/account';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { useAnswerGrace } from '@/features/pulse/useAnswerGrace';
import { markEntriesSeen } from '@/features/whatsNew/seen';
import { SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY, STORY_ANSWER_GRACE_MS, autoShowDecision, cleanVersion, markedSeen, teamSeenFrom } from './logic';
import { currentStoryFlags } from './storyFlags';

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
 * Remember (on this device, in this dentist's own database) that they have been offered the current version of the story, so the "What's new" chip never shows for
 * its scenes again. Two notes (see the header of logic.ts): the story version goes to the newest, and the version of the team-only scenes too, but only while the
 * owner's Team cases switch is on, so switching it on later still offers scenes 22 and 26 once. A newer note already there is never turned back. The note for the
 * team scenes is written out in full the first time, so it can never be mistaken for the (newer) first note. Never throws: a failed note only means the chip shows once more.
 */
export async function markWhatsNewSeen(): Promise<void> {
  if (useSession.getState().status !== 'signedIn') return;
  try {
    const rawVersion = await kvGet<unknown>(SEEN_STORY_VERSION_KEY, 0);
    const rawTeam = await kvGet<unknown>(SEEN_TEAM_SCENES_KEY, null);
    const version = cleanVersion(rawVersion);
    const next = markedSeen({ version, team: teamSeenFrom(version, rawTeam) }, currentStoryFlags());
    if (typeof rawVersion !== 'number' || next.version !== rawVersion) await kvSet(SEEN_STORY_VERSION_KEY, next.version);
    if (typeof rawTeam !== 'number' || next.team !== rawTeam) await kvSet(SEEN_TEAM_SCENES_KEY, next.team);
  } catch {
    /* the note could not be saved: the chip may show once more, which is harmless */
  }
}

/**
 * The dentist skipped the story (or finished the "What's new" playlist): both notes (past the first run, and the current version seen).
 * Playing a part to its end marks the first run only, and the version once all three parts are watched (see `onPartEnd` in HowItWorksPage).
 */
export function markStoryWatched() {
  markStorySeen();
  void markWhatsNewSeen();
}

/**
 * Home calls this with the number of cases on the device (null while still loading). A new dentist with no cases is taken to the
 * story once; a dentist who already has cases never is (and we note that they are past it). So is a dentist who signs in on a NEW device
 * with an account that already has cases elsewhere: it waits for the account's preferences and the server's count first, so it cannot
 * guess wrong in the first second. "Back" from the story returns to Home without opening it again.
 */
export function useFirstRunStory(caseCount: number | null) {
  const nav = useNavigate();
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  const prefsSettled = usePrefsSettled((s) => s.settled);
  const casesElsewhere = usePulse((s) => s.casesElsewhere);
  const accountUsesDrive = useAccountUsesDrive();
  const online = useSession((s) => s.online);
  const graceOver = useAnswerGrace(STORY_ANSWER_GRACE_MS, casesElsewhere !== null || !online);
  useEffect(() => {
    const what = autoShowDecision({ settingsLoaded: loaded, onboarded, caseCount, alreadyShownThisVisit: shownThisVisit, prefsSettled, casesElsewhere, accountUsesDrive, online, graceOver });
    if (what === 'markSeen') markStorySeen();
    else if (what === 'show') {
      shownThisVisit = true;
      // A brand-new dentist is about to see every scene, so the "What's new" chip is never for them (nor for the lines of the list: all of them are older than their first visit).
      void markWhatsNewSeen();
      void markEntriesSeen();
      // A new dentist is shown Part 1 only ("Make a case"); its end card offers the next part, nothing continues by itself.
      nav('/how-it-works?part=1', { replace: true, state: { welcome: true } });
    }
  }, [loaded, onboarded, caseCount, prefsSettled, casesElsewhere, accountUsesDrive, online, graceOver, nav]);
}
