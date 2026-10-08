/** Pure rules of the "How it works" story: which scene a link opens, what a key or a swipe does, and when it is shown by itself. */

/** The scenes of the FULL story (today's numbering). A dentist whose "Team cases" switch is off has the first 21 only: see `sceneCountFor`. They play in three parts: see `STORY_PARTS`. */
export const SCENE_COUNT = 22;
/** How long each scene stays on screen while playing (twenty-two scenes make the whole story about 70 seconds, told in three parts). */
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

/* ------------------------------------ the three parts ------------------------------------ */

/**
 * The story is told in three short parts, cut by topic, so nobody has to sit through one long film. The scenes keep their numbers, their words and
 * their drawings (everything else in this file, `SCENE_STEPS` and the i18n keys, still uses today's 1-based scene numbers); only the order they play in
 * is regrouped. Scene 22 (Team cases) sits at the end of part 2 and exists only while the owner's Team cases switch is on, see `partScenes`.
 */
export type PartId = 1 | 2 | 3;
export const PART_IDS: readonly PartId[] = [1, 2, 3];
export const STORY_PARTS: Readonly<Record<PartId, readonly number[]>> = {
  1: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  2: [14, 18, 19, 20, 15, 10, 22],
  3: [11, 16, 17, 12, 21, 13],
};
/** The device-only note (in the dentist's own database, next to the seen story version) of the parts they played to the end: a list like [1, 2]. */
export const WATCHED_PARTS_KEY = 'howItWorks.watchedParts';

/** The scenes of a part, in play order, for a story of `count` scenes (without Team cases scene 22 is not there). */
export function partScenes(part: PartId, count = SCENE_COUNT): number[] {
  return STORY_PARTS[part].filter((n) => n <= count);
}
/** Every scene, part by part: what the clean loop (`?loop=1`) and the sign-in teaser play. */
export function allScenesInPartOrder(count = SCENE_COUNT): number[] {
  return PART_IDS.flatMap((p) => partScenes(p, count));
}
/** The part a scene (today's 1-based number) belongs to, or null when the story has no such scene. */
export function partOfScene(scene: number, count = SCENE_COUNT): PartId | null {
  return PART_IDS.find((p) => partScenes(p, count).includes(scene)) ?? null;
}
/** The part after this one, or null after the last. */
export function nextPart(part: PartId): PartId | null {
  return part === 1 ? 2 : part === 2 ? 3 : null;
}
/** `?part=2`: 1, 2 or 3, anything else is not a part. */
export function parsePart(raw: string | null | undefined): PartId | null {
  return raw === '1' ? 1 : raw === '2' ? 2 : raw === '3' ? 3 : null;
}
/** `?scene=15` as a 1-based scene number the story has, or null (the older `parseScene` cannot tell scene 1 from nonsense). */
export function parseSceneNo(raw: string | null | undefined, count = SCENE_COUNT): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 1 && n <= count ? n : null;
}
/** The approximate length of a part, in seconds, rounded to the nearest 5 ("about 30 s"). */
export function partSeconds(sceneTotal: number): number {
  return Math.max(5, Math.round((sceneTotal * SCENE_MS) / 1000 / 5) * 5);
}
/** What a stored note of watched parts really holds: only 1, 2 and 3, once each, in order. Anything else (a damaged note) counts as nothing watched. */
export function parseWatchedParts(raw: unknown): PartId[] {
  if (!Array.isArray(raw)) return [];
  return PART_IDS.filter((p) => raw.includes(p));
}
/** The part the tab opens on: the first one not yet played to its end (the first part for a dentist who watched none, or all). */
export function firstUnwatchedPart(watched: readonly number[]): PartId {
  return PART_IDS.find((p) => !watched.includes(p)) ?? 1;
}

/** The scenes added by the story versions after `seenVersion`, up to the newest this dentist is on: the playlist behind "See what's new". In play order (part by part). */
export function whatsNewScenes(seenVersion: number | null | undefined, flags: StoryFlags): number[] {
  const current = storyVersionFor(flags);
  const count = sceneCountFor(flags);
  const seen = typeof seenVersion === 'number' && seenVersion >= 1 ? Math.floor(seenVersion) : 1;
  const added: number[] = [];
  for (let v = seen + 1; v <= current; v++) {
    const from = STORY_VERSION_FIRST_SCENE[v];
    if (from === undefined) continue;
    // Version v added the scenes from its own first one up to the one before the next version's first (the newest version runs to the last scene).
    const to = Math.min((STORY_VERSION_FIRST_SCENE[v + 1] ?? SCENE_COUNT + 1) - 1, count);
    for (let n = from; n <= to; n++) added.push(n);
  }
  const order = allScenesInPartOrder(count);
  return added.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
/** `?since=3` (the story version the dentist last saw): a whole number from 0 up to the one before the newest, else null. */
export function parseSince(raw: string | null | undefined, current: number): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 && n < current ? n : null;
}

/** What the player shows: one part, the "What's new" playlist, or (only in the clean loop) every scene part by part. `startAt` is a position in the track. */
export type StoryView = { kind: 'part'; part: PartId; startAt: number } | { kind: 'news'; since: number } | { kind: 'all'; startAt: number };

/** The scenes (today's numbers) a view plays, in order. */
export function trackFor(view: StoryView, flags: StoryFlags): number[] {
  const count = sceneCountFor(flags);
  if (view.kind === 'part') return partScenes(view.part, count);
  if (view.kind === 'news') return whatsNewScenes(view.since, flags);
  return allScenesInPartOrder(count);
}
/** The part that opens when the address does not ask for anything: the first one the dentist has not watched. */
export function defaultView(watched: readonly number[]): StoryView {
  return { kind: 'part', part: firstUnwatchedPart(watched), startAt: 0 };
}
/**
 * What the address asks for, or null when it asks for nothing (then the first unwatched part opens). `?since=N` is the "What's new" playlist;
 * `?part=N` a part; `?scene=N` (today's numbering) the part that scene is in, opened at that scene; with `?loop=1` (the clean recording / embed mode)
 * the same, or every scene part by part when no part is named.
 */
export function viewFromAddress(q: { part?: string | null; scene?: string | null; since?: string | null; loop?: boolean }, flags: StoryFlags): StoryView | null {
  const count = sceneCountFor(flags);
  const part = parsePart(q.part);
  const scene = parseSceneNo(q.scene, count);
  const at = (track: readonly number[]) => Math.max(0, scene === null ? 0 : track.indexOf(scene));
  if (q.loop) return part ? { kind: 'part', part, startAt: at(partScenes(part, count)) } : { kind: 'all', startAt: at(allScenesInPartOrder(count)) };
  const since = parseSince(q.since, storyVersionFor(flags));
  if (since !== null && whatsNewScenes(since, flags).length > 0) return { kind: 'news', since };
  if (part) return { kind: 'part', part, startAt: at(partScenes(part, count)) };
  if (scene !== null) {
    const owner = partOfScene(scene, count);
    if (owner) return { kind: 'part', part: owner, startAt: at(partScenes(owner, count)) };
  }
  return null;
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
