/** Pure rules of the "How it works" story: which scene a link opens, what a key or a swipe does, and when it is shown by itself. */

export const SCENE_COUNT = 5;
/** How long each scene stays on screen while playing. */
export const SCENE_MS = 4000;

export type Step = 'next' | 'prev';
export type Dir = 'ltr' | 'rtl';

/** `?scene=3` (1 to 5) is the third scene; anything else starts at the first. Returns the 0-based index. */
export function parseScene(raw: string | null | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= SCENE_COUNT ? n - 1 : 0;
}

/** `?loop=1`: the clean recording / embed mode that plays the five scenes over and over. */
export function parseLoop(raw: string | null | undefined): boolean {
  return raw === '1' || raw === 'true';
}

/** The arrow keys follow the reading direction: in Arabic the left arrow goes forward. */
export function stepForKey(key: string, dir: Dir): Step | null {
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return null;
  const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
  return key === forward ? 'next' : 'prev';
}

/** A swipe has to be clearly sideways and long enough; dragging toward the start of the line goes forward. */
export const SWIPE_MIN_PX = 48;
export function stepForSwipe(dx: number, dy: number, dir: Dir): Step | null {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  const towardStart = dir === 'rtl' ? dx > 0 : dx < 0;
  return towardStart ? 'next' : 'prev';
}

/** Where the player goes after a step: scenes 0 to 4, then the finale (index 5, the call to action). Never past either end. */
export function stepIndex(index: number, step: Step, count = SCENE_COUNT): number {
  return step === 'next' ? Math.min(index + 1, count) : Math.max(index - 1, 0);
}

/** What comes after the scene that just finished playing: the next one, or (when looping) the first again, or the finale. */
export function afterScene(index: number, loop: boolean, count = SCENE_COUNT): number {
  if (index < count - 1) return index + 1;
  return loop ? 0 : count;
}

export type AutoShow = 'wait' | 'show' | 'markSeen' | 'none';

/**
 * Should the story open by itself? Only for a dentist who has not seen it (`onboarded` is false) and has no cases yet.
 * A dentist who already has cases never gets it (we just remember that, so it stays that way if they delete them all).
 * Nothing happens until the dentist's settings and the case list have loaded, and never twice in one visit.
 */
export function autoShowDecision(s: { settingsLoaded: boolean; onboarded: boolean; caseCount: number | null; alreadyShownThisVisit: boolean }): AutoShow {
  if (!s.settingsLoaded || s.caseCount === null) return 'wait';
  if (s.onboarded) return 'none';
  if (s.caseCount > 0) return 'markSeen';
  return s.alreadyShownThisVisit ? 'none' : 'show';
}
