/** Pure rules of the "How it works" story: which scene a link opens, what a key or a swipe does, and when it is shown by itself. */

/** The scenes of the FULL story (today's numbering, 1-based as in `?scene=N`). A dentist whose "Team cases" switch is off does not have the team-only ones: see `TEAM_ONLY_SCENES` and `scenesFor`. They play in three parts: see `STORY_PARTS`. */
export const SCENE_COUNT = 36;
/** How long each scene stays on screen while playing (the full story of thirty-six scenes is about 115 seconds, 109 without the two team scenes; it is told in three parts). */
export const SCENE_MS = 3200;

/**
 * The editor's steps in the order the dentist meets them. Written out on purpose (not read from the editor); a test checks the editor against this.
 * The story describes the DEFAULT seven-step flow (the "connected case flow"). There is no ten-step variant for the owner's switch-off case:
 * the story does not need one, it only shows the idea of each step.
 */
export const EDITOR_STEP_ORDER = ['photos', 'patient', 'diagnose', 'plan', 'track', 'notes', 'export'] as const;
export type EditorStepId = (typeof EDITOR_STEP_ORDER)[number];

/**
 * HOW THE STORY VERSIONS WORK. The story grows by appending: bump `STORY_VERSION` when scenes are added, so the "What's new" chip on Home shows to every
 * dentist who has not seen those scenes. `STORY_VERSION_SCENES` says which scenes each version added: version 1 is scenes 1 to 9 (the first-run story),
 * 2 added 10 to 13 (share a link, every device, your templates, rewards), 3 added 14 to 17 (the treatment journey, the patient's page, your account, updates),
 * 4 added 18 to 21 (step photos, tooth options, the specialist of a stage, your own templates), 5 added 22 (work on a case together), 6 added 23 to 26
 * (the new tooth charts, progress in the mouth, photos with draw and zoom, never miss your turn), 7 added 27 and 28 (recharge by screenshot, devices stay in step), 8 added 29 (your public portfolio), 9 added 30 (turn a case into a video), 10 added 31 (patient reminders), 11 added 32 to 36 (which problem each step is for, photos by visit, the app learns how you sort photos, shared links that earn, your case inside your clinic's system).
 *
 * TEAM-ONLY SCENES. Scenes 22 and 26 are about shared cases and exist only while the owner's Team cases switch is on (`TEAM_ONLY_SCENES`). So every dentist
 * is on the SAME version numbers (the newest is 7 for everybody), and what differs is the list of scenes they are entitled to (`scenesFor`):
 *   - Team cases OFF: scenes 1 to 21, then 23 to 25, 27 and 28 (26 scenes). Version 5 adds nothing for them; version 6 adds 23, 24, 25; version 7 adds 27 and 28.
 *   - Team cases ON: all 28. Version 5 adds 22; version 6 adds 23, 24, 25 and 26; version 7 adds 27 and 28.
 * Two device-only notes remember what was seen (see `markedSeen`): `SEEN_STORY_VERSION_KEY` is the newest version whose common scenes were offered, and
 * `SEEN_TEAM_SCENES_KEY` the newest version whose TEAM-ONLY scenes were offered. Marking the story seen with Team cases OFF raises the first note to 7 and leaves the
 * second as it was; with Team cases ON it raises both to 7. So when the owner switches Team cases on LATER, the second note is still behind and the team scenes
 * (22 and 26) are offered once, as a short "What's new" playlist, and are then marked. A device that never wrote the second note (everything written before
 * version 6: 4 for Team cases off, 5 for on) counts it as the first note capped at 5 (`teamSeenFrom`), which is exactly what those dentists saw.
 * Version 7 has no team-only scene, so a dentist at version 6 (both notes 6, or the first note 6 and the team note behind) is offered exactly 27 and 28 and nothing else.
 */
export const STORY_VERSION = 11;
/** The scenes each story version added (version 1, the first-run story, is scenes 1 to 9). */
export const STORY_VERSION_SCENES: Readonly<Record<number, readonly number[]>> = {
  2: [10, 11, 12, 13],
  3: [14, 15, 16, 17],
  4: [18, 19, 20, 21],
  5: [22],
  6: [23, 24, 25, 26],
  7: [27, 28],
  8: [29],
  9: [30],
  10: [31],
  11: [32, 33, 34, 35, 36],
};
/** The scenes about shared cases: only for a dentist whose Team cases switch is on. */
export const TEAM_ONLY_SCENES: readonly number[] = [22, 26];
/** The device-only note (in the dentist's own database) of the newest story version they have seen. */
export const SEEN_STORY_VERSION_KEY = 'howItWorks.seenStoryVersion';
/** The device-only note of the newest story version whose team-only scenes they have been offered (a separate note, so Team cases switched on later still offers them once). */
export const SEEN_TEAM_SCENES_KEY = 'howItWorks.seenTeamScenes';
/** Before version 6 there was no second note: the newest version a team dentist could have seen was this one (it added scene 22). */
const LAST_VERSION_BEFORE_TEAM_NOTE = 5;

/** The owner's switches that change the story. Today only the Team cases switch (`useGlobalFeatures().teams`) adds scenes (the team-only ones). */
export interface StoryFlags {
  teams: boolean;
}

export const isTeamOnlyScene = (scene: number): boolean => TEAM_ONLY_SCENES.includes(scene);

/** The scenes this dentist has, ascending: all of them with Team cases on, otherwise without the team-only ones. */
export function scenesFor(flags: StoryFlags): number[] {
  return Array.from({ length: SCENE_COUNT }, (_, i) => i + 1).filter((n) => flags.teams || !isTeamOnlyScene(n));
}
/** How many scenes this dentist plays. */
export function sceneCountFor(flags: StoryFlags): number {
  return scenesFor(flags).length;
}
/** Every scene of the full story, for the helpers below when they are not told which scenes the dentist has. */
const ALL_SCENES: readonly number[] = scenesFor({ teams: true });

/** A stored version as a whole number from 1 up: a missing or zero note (a dentist who was past the first-run story before the note existed, so they saw the first nine scenes) counts as version 1. */
export function cleanVersion(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
}
/** What the second note means for a dentist whose first note is `seen`: the stored number, or (no such note) the first note capped at version 5. */
export function teamSeenFrom(seen: number, note: unknown): number {
  return typeof note === 'number' && Number.isFinite(note) && note >= 1 ? Math.floor(note) : Math.min(cleanVersion(seen), LAST_VERSION_BEFORE_TEAM_NOTE);
}
/**
 * The two notes after the dentist has been offered everything they are entitled to: the first goes to the newest version, the second too only while Team
 * cases is on. Neither is ever turned back (a dentist who saw more elsewhere keeps it).
 */
export function markedSeen(prev: { version: number; team: number }, flags: StoryFlags): { version: number; team: number } {
  return { version: Math.max(prev.version, STORY_VERSION), team: flags.teams ? Math.max(prev.team, STORY_VERSION) : prev.team };
}

/* ------------------------------------ the three parts ------------------------------------ */

/**
 * The story is told in three short parts, cut by topic, so nobody has to sit through one long film. The scenes keep their numbers, their words and
 * their drawings (everything else in this file, `SCENE_STEPS` and the i18n keys, still uses today's 1-based scene numbers); only the order they play in
 * is regrouped. Scenes 22 and 26 (Team cases) sit at the end of part 2 and exist only while the owner's Team cases switch is on, see `partScenes`.
 * Part 1 (make a case) has 12 scenes in the order of the seven-step editor: photos (1), photos sort themselves by visit (33) and the app learns how you sort (34),
 * diagnose (3), the smart tooth chart (23, it feeds the diagnosis and the plan), plan (4), the plan's reasons (6) and steps (7), track (5), export (8), present (9);
 * part 2 has 13 (11 without the team scenes; the progress scene, 24, is followed by which problem each step is for, 32; the case video, 30, by shared links that earn, 35),
 * part 3 has 11 (photos with draw and zoom, 25, follows "your cases, everywhere"; the instant mirror, 28, follows "your account on every device"; your case inside your clinic's
 * system, 36, follows "always the latest version"; recharge by screenshot, 27, follows rewards; the public portfolio, 29, comes last), so every part stays between 30 and 40 seconds.
 */
export type PartId = 1 | 2 | 3;
export const PART_IDS: readonly PartId[] = [1, 2, 3];
export const STORY_PARTS: Readonly<Record<PartId, readonly number[]>> = {
  1: [1, 33, 34, 2, 3, 23, 4, 6, 7, 5, 8, 9],
  2: [14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35, 22, 26],
  3: [11, 25, 16, 28, 17, 36, 12, 21, 13, 27, 29],
};
/** The device-only note (in the dentist's own database, next to the seen story version) of the parts they played to the end: a list like [1, 2]. */
export const WATCHED_PARTS_KEY = 'howItWorks.watchedParts';

/** The scenes of a part, in play order, among the scenes the dentist has (without Team cases the team-only ones are not there). */
export function partScenes(part: PartId, scenes: readonly number[] = ALL_SCENES): number[] {
  return STORY_PARTS[part].filter((n) => scenes.includes(n));
}
/** Every scene the dentist has, part by part: what the clean loop (`?loop=1`) and the sign-in teaser play. */
export function allScenesInPartOrder(scenes: readonly number[] = ALL_SCENES): number[] {
  return PART_IDS.flatMap((p) => partScenes(p, scenes));
}
/** The part a scene (today's 1-based number) belongs to, or null when the dentist's story has no such scene. */
export function partOfScene(scene: number, scenes: readonly number[] = ALL_SCENES): PartId | null {
  return PART_IDS.find((p) => partScenes(p, scenes).includes(scene)) ?? null;
}
/** The part after this one, or null after the last. */
export function nextPart(part: PartId): PartId | null {
  return part === 1 ? 2 : part === 2 ? 3 : null;
}
/** `?part=2`: 1, 2 or 3, anything else is not a part. */
export function parsePart(raw: string | null | undefined): PartId | null {
  return raw === '1' ? 1 : raw === '2' ? 2 : raw === '3' ? 3 : null;
}
/** `?scene=15` as a 1-based scene number the dentist's story has, or null (a scene they do not have, such as 22 without Team cases, is not one). */
export function parseSceneNo(raw: string | null | undefined, scenes: readonly number[] = ALL_SCENES): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && scenes.includes(n) ? n : null;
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

/**
 * The scenes this dentist is entitled to that were added by story versions after what they have seen, in play order (part by part): the playlist behind "Watch the
 * new scenes". `seenVersion` is the first note; `teamSeen` the second (the version whose team-only scenes were offered; left out, it is derived with `teamSeenFrom`).
 * A common scene counts as new when its version is above `seenVersion`, a team-only scene (shown only with Team cases on) when its version is above `teamSeen`.
 */
export function whatsNewScenes(seenVersion: number | null | undefined, flags: StoryFlags, teamSeen?: number | null): number[] {
  const seen = cleanVersion(seenVersion);
  const team = teamSeen === undefined || teamSeen === null ? teamSeenFrom(seen, undefined) : cleanVersion(teamSeen);
  const mine = scenesFor(flags);
  const added: number[] = [];
  for (let v = 2; v <= STORY_VERSION; v++) {
    for (const n of STORY_VERSION_SCENES[v] ?? []) {
      if (mine.includes(n) && v > (isTeamOnlyScene(n) ? team : seen)) added.push(n);
    }
  }
  const order = allScenesInPartOrder(mine);
  return added.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
/** `?since=3` (the story version the dentist last saw), also `?team=` (the version whose team-only scenes they saw): a whole number from 0 up to the newest version, else null. Whether anything is new is up to `whatsNewScenes`. */
export function parseSince(raw: string | null | undefined, current: number = STORY_VERSION): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 0 && n <= current ? n : null;
}
/**
 * The address of the "What's new" playlist for a dentist with these two notes: `?since=N`, plus `&team=M` only when the team-only scenes are further behind than
 * the first note says (Team cases switched on later), so the plain case stays the short `?since=N`.
 */
export function whatsNewAddress(seenVersion: number | null | undefined, teamSeen?: number | null): string {
  const seen = cleanVersion(seenVersion);
  const team = teamSeen === undefined || teamSeen === null ? teamSeenFrom(seen, undefined) : cleanVersion(teamSeen);
  return `/how-it-works?since=${seen}${team === teamSeenFrom(seen, undefined) ? '' : `&team=${team}`}`;
}

/** What the player shows: one part, the "What's new" playlist, or (only in the clean loop) every scene part by part. `startAt` is a position in the track. */
export type StoryView = { kind: 'part'; part: PartId; startAt: number } | { kind: 'news'; since: number; team: number } | { kind: 'all'; startAt: number };

/** The scenes (today's numbers) a view plays, in order. */
export function trackFor(view: StoryView, flags: StoryFlags): number[] {
  const mine = scenesFor(flags);
  if (view.kind === 'part') return partScenes(view.part, mine);
  if (view.kind === 'news') return whatsNewScenes(view.since, flags, view.team);
  return allScenesInPartOrder(mine);
}
/** The part that opens when the address does not ask for anything: the first one the dentist has not watched. */
export function defaultView(watched: readonly number[]): StoryView {
  return { kind: 'part', part: firstUnwatchedPart(watched), startAt: 0 };
}
/**
 * What the address asks for, or null when it asks for nothing (then the first unwatched part opens). `?since=N` (with an optional `?team=M`) is the "What's new" playlist;
 * `?part=N` a part; `?scene=N` (today's numbering) the part that scene is in, opened at that scene; with `?loop=1` (the clean recording / embed mode)
 * the same, or every scene part by part when no part is named.
 */
export function viewFromAddress(
  q: { part?: string | null; scene?: string | null; since?: string | null; team?: string | null; loop?: boolean },
  flags: StoryFlags,
): StoryView | null {
  const mine = scenesFor(flags);
  const part = parsePart(q.part);
  const scene = parseSceneNo(q.scene, mine);
  const at = (track: readonly number[]) => Math.max(0, scene === null ? 0 : track.indexOf(scene));
  if (q.loop) return part ? { kind: 'part', part, startAt: at(partScenes(part, mine)) } : { kind: 'all', startAt: at(allScenesInPartOrder(mine)) };
  const since = parseSince(q.since);
  if (since !== null) {
    const team = parseSince(q.team) ?? teamSeenFrom(since, undefined);
    if (whatsNewScenes(since, flags, team).length > 0) return { kind: 'news', since, team };
  }
  if (part) return { kind: 'part', part, startAt: at(partScenes(part, mine)) };
  if (scene !== null) {
    const owner = partOfScene(scene, mine);
    if (owner) return { kind: 'part', part: owner, startAt: at(partScenes(owner, mine)) };
  }
  return null;
}

/**
 * Which real editor step(s) each scene shows, indexed by scene number (the play order of part 1 is in `STORY_PARTS`): 3 diagnose, 4 plan, 5 track, and 6 and 7
 * are two closer looks at the plan (its reasons, its steps). "Notes page" is optional and has no scene of its own; scene 9
 * (present and share) happens after the export, and scenes 10 to 26 (share a link, every device, your templates, rewards, the treatment
 * journey, the patient's page, your account on every device, updates, photos on a step, tooth options, the specialist of a stage, your own
 * templates, work on a case together, the new tooth charts, progress in the mouth, photos with draw and zoom, never miss your turn, recharge by screenshot,
 * devices stay in step) are about the app around the editor, so all of those map to no step.
 */
export const SCENE_STEPS: readonly (readonly EditorStepId[])[] = [
  ['photos'],
  ['patient'],
  ['diagnose'],
  ['plan'],
  ['track'],
  ['plan'],
  ['plan'],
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

/** The small label above a scene that has no editor step: scene 9 follows the export, scenes 10 to 36 are about the app around the editor. */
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
  22: 'howItWorks.label23',
  23: 'howItWorks.label24',
  24: 'howItWorks.label25',
  25: 'howItWorks.label26',
  26: 'howItWorks.label27',
  27: 'howItWorks.label28',
  28: 'howItWorks.label29',
  29: 'howItWorks.label30',
  30: 'howItWorks.label31',
  31: 'howItWorks.label32',
  32: 'howItWorks.label33',
  33: 'howItWorks.label34',
  34: 'howItWorks.label35',
  35: 'howItWorks.label36',
};

/** The small label above a scene's headline, the way the editor numbers its steps: "Step 3 · Diagnose", "Step 4 · Plan". */
export function sceneLabel(index: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const ids = SCENE_STEPS[Math.max(0, Math.min(index, SCENE_STEPS.length - 1))] ?? [];
  if (ids.length === 0) return t(EXTRA_LABELS[Math.max(0, Math.min(index, SCENE_STEPS.length - 1))] ?? 'howItWorks.afterExport');
  const nums = ids.map((id) => EDITOR_STEP_ORDER.indexOf(id) + 1);
  // With the connected flow the plan step is simply called "Plan"; the editor's own `steps.plan` reads "Treatment plan", so the story keeps its own word for it.
  const names = ids.map((id) => (id === 'plan' ? t('howItWorks.stepNamePlan') : t(`steps.${id}`))).join(' & ');
  return ids.length === 1
    ? t('howItWorks.stepLabel', { n: nums[0], name: names })
    : t('howItWorks.stepsLabel', { from: nums[0], to: nums[nums.length - 1], names });
}

export type Step = 'next' | 'prev';
export type Dir = 'ltr' | 'rtl';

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
 * Should the "What's new" chip show on Home? Only for a dentist who is already past the first-run story (`onboarded`), has worked with at least one case, and
 * has scenes of the story they have not seen (`unseenScenes`, see `whatsNewScenes`). Nothing shows until the dentist's settings and the device notes have loaded
 * (the count is null while loading). A brand-new dentist never sees it.
 */
export function whatsNewDecision(s: { settingsLoaded: boolean; onboarded: boolean; caseCount: number | null; unseenScenes: number | null }): boolean {
  if (!s.settingsLoaded || s.caseCount === null || s.unseenScenes === null) return false;
  return s.onboarded && s.caseCount > 0 && s.unseenScenes > 0;
}
