/** Pure rules of the "How it works" story: which scene a link opens, what a key or a swipe does, and when it is shown by itself. */

/** The scenes of the FULL story. A dentist whose "Team cases" switch is off plays the first 21 only: see `sceneCountFor`. */
export const SCENE_COUNT = 22;
/** How long each scene stays on screen while playing (twenty-two scenes make the whole story about 70 seconds). */
export const SCENE_MS = 3200;

/**
 * The editor's steps in the order the dentist meets them. Written out on purpose (not read from the editor): the owner moved "Clinical records"
 * before "Key findings", and steps.ts is being changed to match on another branch. A test checks the editor against this once both have landed.
 */
export const EDITOR_STEP_ORDER = ['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export'] as const;
export type EditorStepId = (typeof EDITOR_STEP_ORDER)[number];

/**
 * The story grows by appending: bump this when scenes are added, so the one-time "See what's new" chip on Home shows once to every dentist who
 * has not seen this version of the story. Version 1 was the first nine scenes, version 2 added scenes 10 to 13 (share a link, every device,
 * your templates, rewards), version 3 added scenes 14 to 17 (the treatment journey, the patient's page, your account on every device, updates),
 * version 4 added scenes 18 to 21 (photos on a treatment step, more detail on every tooth, the specialist of a stage, your own templates),
 * version 5 added scene 22 (work on a case together) and is only for a dentist whose Team cases switch is on.
 * These constants describe the FULL story; what a given dentist plays and is told about comes from `sceneCountFor`, `storyVersionFor` and `whatsNewSceneFor`.
 */
export const STORY_VERSION = 5;
/** The first scene (1-based, as in `?scene=N`) that each story version added. */
export const STORY_VERSION_FIRST_SCENE: Readonly<Record<number, number>> = { 2: 10, 3: 14, 4: 18, 5: 22 };
/** The scene where the chip "See what's new" opens the story for a dentist who saw the previous version: the first scene added in `STORY_VERSION`. */
export const WHATS_NEW_SCENE = 22;
/** The device-only note (in the dentist's own database) of the newest story version they have seen. */
export const SEEN_STORY_VERSION_KEY = 'howItWorks.seenStoryVersion';

/** The owner's switches that change the story. Today only the Team cases switch (`useGlobalFeatures().teams`) adds a scene. */
export interface StoryFlags {
  teams: boolean;
}
/** The story as it was before Team cases: 21 scenes, version 4. */
export const SCENE_COUNT_WITHOUT_TEAMS = 21;
export const STORY_VERSION_WITHOUT_TEAMS = 4;

/** How many scenes this dentist plays: all 22 with Team cases on, otherwise the first 21 (scene 22 does not exist for them). */
export function sceneCountFor(flags: StoryFlags): number {
  return flags.teams ? SCENE_COUNT : SCENE_COUNT_WITHOUT_TEAMS;
}

/** The story version this dentist is on: 5 with Team cases on, otherwise 4. It drives the one-time chip and the "seen" note. */
export function storyVersionFor(flags: StoryFlags): number {
  return flags.teams ? STORY_VERSION : STORY_VERSION_WITHOUT_TEAMS;
}

/** The first scene of the newest version this dentist is on (what the chip opens for someone who saw the version before): 22 with Team cases on, otherwise 18. */
export function newestSceneFor(flags: StoryFlags): number {
  return STORY_VERSION_FIRST_SCENE[storyVersionFor(flags)] ?? WHATS_NEW_SCENE;
}

/**
 * Where "See what's new" opens the story for a dentist whose newest seen version is `seenVersion`: the first scene of the oldest version they
 * have not seen, so nobody skips scenes they never watched. Seen 4 lands on scene 22, seen 3 on scene 18, seen 2 on scene 14, seen 1 on scene 10 (pass `storyVersionFor(flags)` as `current` so a dentist without Team cases is never sent to scene 22). A missing or zero note (a dentist who
 * was past the first-run story before the note existed, so they saw the first nine scenes) counts as version 1.
 */
export function whatsNewSceneFor(seenVersion: number | null | undefined, current = STORY_VERSION): number {
  const seen = typeof seenVersion === 'number' && seenVersion >= 1 ? Math.floor(seenVersion) : 1;
  for (let v = seen + 1; v <= current; v++) {
    const scene = STORY_VERSION_FIRST_SCENE[v];
    if (scene !== undefined) return scene;
  }
  return STORY_VERSION_FIRST_SCENE[current] ?? WHATS_NEW_SCENE;
}

/**
 * Which real editor step(s) each scene shows, in story order. "Notes page" is optional and has no scene of its own; scene 9
 * (present and share) happens after the export, and scenes 10 to 22 (share a link, every device, your templates, rewards, the treatment
 * journey, the patient's page, your account on every device, updates, photos on a step, tooth options, the specialist of a stage, your own
 * templates, work on a case together) are about the app around the editor, so all of those map to no step.
 */
export const SCENE_STEPS: readonly (readonly EditorStepId[])[] = [
  ['photos'],
  ['patient'],
  ['clinical'],
  ['findings'],
  ['problem'],
  ['plan', 'justify'],
  ['steps'],
  ['export'],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
  [],
];

/** The small label above a scene that has no editor step: scene 9 follows the export, scenes 10 to 22 are about the app around the editor. */
const EXTRA_LABELS: Record<number, string> = {
  8: 'howItWorks.afterExport',
  9: 'howItWorks.label10',
  10: 'howItWorks.label11',
  11: 'howItWorks.label12',
  12: 'howItWorks.label13',
  13: 'howItWorks.label14',
  14: 'howItWorks.label15',
  15: 'howItWorks.label16',
  16: 'howItWorks.label17',
  17: 'howItWorks.label18',
  18: 'howItWorks.label19',
  19: 'howItWorks.label20',
  20: 'howItWorks.label21',
  21: 'howItWorks.label22',
};

/** The small label above a scene's headline, the way the editor numbers its steps: "Step 4 · Key findings", "Steps 6–7 · Treatment plan & Justification". */
export function sceneLabel(index: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const ids = SCENE_STEPS[Math.max(0, Math.min(index, SCENE_STEPS.length - 1))] ?? [];
  if (ids.length === 0) return t(EXTRA_LABELS[Math.max(0, Math.min(index, SCENE_STEPS.length - 1))] ?? 'howItWorks.afterExport');
  const nums = ids.map((id) => EDITOR_STEP_ORDER.indexOf(id) + 1);
  const names = ids.map((id) => t(`steps.${id}`)).join(' & ');
  return ids.length === 1
    ? t('howItWorks.stepLabel', { n: nums[0], name: names })
    : t('howItWorks.stepsLabel', { from: nums[0], to: nums[nums.length - 1], names });
}

export type Step = 'next' | 'prev';
export type Dir = 'ltr' | 'rtl';

/** `?scene=3` (1 to the dentist's scene count) is the third scene; anything else, also a scene they do not have, starts at the first. Returns the 0-based index. */
export function parseScene(raw: string | null | undefined, count = SCENE_COUNT): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : 0;
}

/** `?loop=1`: the clean recording / embed mode that plays the scenes over and over. */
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

/** Where the player goes after a step: scenes 0 to `count - 1`, then the finale (index `count`, the call to action). Never past either end. */
export function stepIndex(index: number, step: Step, count = SCENE_COUNT): number {
  return step === 'next' ? Math.min(index + 1, count) : Math.max(index - 1, 0);
}

/** What comes after the scene that just finished playing: the next one, or (when looping) the first again, or the finale. */
export function afterScene(index: number, loop: boolean, count = SCENE_COUNT): number {
  if (index < count - 1) return index + 1;
  return loop ? 0 : count;
}

export type AutoShow = 'wait' | 'show' | 'markSeen' | 'none';

/** How long the story waits for the server's first count of the account's cases ("cases on your other devices") before it decides without it. */
export const STORY_ANSWER_GRACE_MS = 3000;

export interface AutoShowInput {
  settingsLoaded: boolean;
  onboarded: boolean;
  caseCount: number | null;
  alreadyShownThisVisit: boolean;
  /** The account's preferences have arrived after sign-in (or the wait ran out). `onboarded` is one of them. */
  prefsSettled: boolean;
  /** How many cases the ACCOUNT has counted on the server across all devices; null until the first answer (and offline). */
  casesElsewhere: number | null;
  /** The account backs up to Google Drive (another device connected it): an existing dentist. */
  accountUsesDrive: boolean;
  online: boolean;
  /** The ~3 seconds of waiting for `casesElsewhere` are over. */
  graceOver: boolean;
}

/**
 * Should the story open by itself? Only for a dentist who has not seen it (`onboarded` is false) and has no cases yet.
 * A dentist who already has cases never gets it (we just remember that, so it stays that way if they delete them all).
 * Nor does a dentist who is new to THIS device but not to the account: their cases are on another device (`casesElsewhere` above 0)
 * or in Google Drive (`accountUsesDrive`); they are marked as past it, which also keeps it away on their next device.
 * Nothing happens until the dentist's settings, the case list and the account's preferences have loaded, and never twice in one visit.
 * Online and still without the server's count, it waits a few seconds for it; offline it decides at once, as before.
 */
export function autoShowDecision(s: AutoShowInput): AutoShow {
  if (!s.settingsLoaded || s.caseCount === null || !s.prefsSettled) return 'wait';
  if (s.onboarded) return 'none';
  if (s.caseCount > 0) return 'markSeen';
  if (s.accountUsesDrive || (s.casesElsewhere ?? 0) > 0) return 'markSeen';
  if (s.online && s.casesElsewhere === null && !s.graceOver) return 'wait';
  return s.alreadyShownThisVisit ? 'none' : 'show';
}

/**
 * Should the one-time "See what's new" chip show on Home? Only for a dentist who is already past the first-run story (`onboarded`), has
 * worked with at least one case, and has not yet seen this version of the story. Nothing shows until the dentist's settings and the
 * device note of the seen version have loaded (`seenVersion` is null while loading). A brand-new dentist never sees it.
 */
export function whatsNewDecision(s: { settingsLoaded: boolean; onboarded: boolean; caseCount: number | null; seenVersion: number | null }, current = STORY_VERSION): boolean {
  if (!s.settingsLoaded || s.caseCount === null || s.seenVersion === null) return false;
  return s.onboarded && s.caseCount > 0 && s.seenVersion < current;
}
