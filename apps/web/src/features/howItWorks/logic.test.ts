import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { stepsFor } from '@/features/cases/editor/steps';
import {
  PART_IDS, STORY_PARTS, WATCHED_PARTS_KEY, allScenesInPartOrder, defaultView, firstUnwatchedPart, nextPart, parsePart, parseSceneNo, parseSince, parseWatchedParts, partOfScene, partScenes, partSeconds, trackFor, viewFromAddress, whatsNewScenes,
  EDITOR_STEP_ORDER, SCENE_COUNT, SCENE_MS, SCENE_STEPS, SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY, STORY_VERSION, STORY_VERSION_SCENES, TEAM_ONLY_SCENES, afterScene, sceneLabel, autoShowDecision, parseLoop, stepForKey, stepForSwipe, stepIndex, whatsNewDecision,
  sceneCountFor, scenesFor, cleanVersion, teamSeenFrom, markedSeen, whatsNewAddress,
} from './logic';

describe('deep links', () => {
  it('?loop=1 switches the recording mode on, nothing else does', () => {
    expect(parseLoop('1')).toBe(true);
    expect(parseLoop('true')).toBe(true);
    for (const off of [null, undefined, '', '0', 'false', 'yes']) expect(parseLoop(off)).toBe(false);
  });
});

describe('keys and swipes follow the reading direction', () => {
  it('English: right arrow forward, left arrow back', () => {
    expect(stepForKey('ArrowRight', 'ltr')).toBe('next');
    expect(stepForKey('ArrowLeft', 'ltr')).toBe('prev');
  });
  it('Arabic: mirrored', () => {
    expect(stepForKey('ArrowLeft', 'rtl')).toBe('next');
    expect(stepForKey('ArrowRight', 'rtl')).toBe('prev');
  });
  it('other keys do nothing', () => {
    expect(stepForKey('ArrowUp', 'ltr')).toBeNull();
    expect(stepForKey('Enter', 'rtl')).toBeNull();
  });
  it('a long sideways swipe steps; short or mostly vertical ones do not', () => {
    expect(stepForSwipe(-80, 5, 'ltr')).toBe('next');
    expect(stepForSwipe(80, 5, 'ltr')).toBe('prev');
    expect(stepForSwipe(80, 5, 'rtl')).toBe('next');
    expect(stepForSwipe(-80, 5, 'rtl')).toBe('prev');
    expect(stepForSwipe(-20, 0, 'ltr')).toBeNull();
    expect(stepForSwipe(-60, 90, 'ltr')).toBeNull();
  });
});

describe('moving through the scenes', () => {
  it('steps stop at both ends (the finale comes after the last scene)', () => {
    expect(stepIndex(0, 'prev')).toBe(0);
    expect(stepIndex(2, 'next')).toBe(3);
    expect(stepIndex(SCENE_COUNT - 1, 'next')).toBe(SCENE_COUNT);
    expect(stepIndex(SCENE_COUNT, 'next')).toBe(SCENE_COUNT);
    expect(stepIndex(SCENE_COUNT, 'prev')).toBe(SCENE_COUNT - 1);
  });
  it('after the last scene: the finale, or the first scene again when looping', () => {
    expect(afterScene(1, false)).toBe(2);
    expect(afterScene(SCENE_COUNT - 1, false)).toBe(SCENE_COUNT);
    expect(afterScene(SCENE_COUNT - 1, true)).toBe(0);
  });
});

describe('when the story opens by itself', () => {
  // A new dentist on a fresh account: the preferences have arrived and the server counted no cases anywhere else.
  const base = { settingsLoaded: true, onboarded: false, caseCount: 0, alreadyShownThisVisit: false, prefsSettled: true, casesElsewhere: 0 as number | null, accountUsesDrive: false, online: true, graceOver: false };
  it('a new dentist (never seen it, no cases) gets it', () => {
    expect(autoShowDecision(base)).toBe('show');
  });
  it('waits for the settings and the case list before deciding', () => {
    expect(autoShowDecision({ ...base, settingsLoaded: false })).toBe('wait');
    expect(autoShowDecision({ ...base, caseCount: null })).toBe('wait');
  });
  it('a dentist who already has cases never gets it (and we note that they are past it)', () => {
    expect(autoShowDecision({ ...base, caseCount: 1 })).toBe('markSeen');
    expect(autoShowDecision({ ...base, caseCount: 40, alreadyShownThisVisit: true })).toBe('markSeen');
  });
  it('once seen, never again; and never twice in one visit', () => {
    expect(autoShowDecision({ ...base, onboarded: true })).toBe('none');
    expect(autoShowDecision({ ...base, onboarded: true, caseCount: 5 })).toBe('none');
    expect(autoShowDecision({ ...base, alreadyShownThisVisit: true })).toBe('none');
  });

  describe('a dentist who signs in on a new device', () => {
    it('waits until the account preferences have arrived ("seen it" is one of them), whatever else is known', () => {
      expect(autoShowDecision({ ...base, prefsSettled: false })).toBe('wait');
      expect(autoShowDecision({ ...base, prefsSettled: false, casesElsewhere: 9 })).toBe('wait');
      expect(autoShowDecision({ ...base, prefsSettled: false, onboarded: true })).toBe('wait');
    });
    it('never gets the story when the account has cases on another device (and is marked as past it, for the next device too)', () => {
      expect(autoShowDecision({ ...base, casesElsewhere: 1 })).toBe('markSeen');
      expect(autoShowDecision({ ...base, casesElsewhere: 120, alreadyShownThisVisit: true })).toBe('markSeen');
    });
    it('never gets it when the account backs up to Google Drive, even before the count arrives or offline', () => {
      expect(autoShowDecision({ ...base, accountUsesDrive: true, casesElsewhere: null })).toBe('markSeen');
      expect(autoShowDecision({ ...base, accountUsesDrive: true, casesElsewhere: null, online: false })).toBe('markSeen');
    });
    it('online without the count yet: waits, at most the grace period, then decides as before', () => {
      expect(autoShowDecision({ ...base, casesElsewhere: null })).toBe('wait');
      expect(autoShowDecision({ ...base, casesElsewhere: null, graceOver: true })).toBe('show');
      expect(autoShowDecision({ ...base, casesElsewhere: null, graceOver: true, alreadyShownThisVisit: true })).toBe('none');
    });
    it('offline: decides at once, as it did before the count existed', () => {
      expect(autoShowDecision({ ...base, casesElsewhere: null, online: false })).toBe('show');
    });
    it('a truly new dentist (count answered: none anywhere) still gets it at once', () => {
      expect(autoShowDecision({ ...base, casesElsewhere: 0 })).toBe('show');
    });
  });
});

describe('the thirty-six scenes follow the editor steps, then the app around the editor', () => {
  /** The story describes the default seven-step editor (the connected case flow). Scenes 6 and 7 are closer looks at the plan, so `plan` shows three times. */
  const EXPECTED = ['photos', 'patient', 'diagnose', 'plan', 'track', 'plan', 'plan', 'export'];

  it('has thirty-six scenes in the full story (thirty-four without Team cases), about 115 seconds in all', () => {
    expect(SCENE_COUNT).toBe(36);
    expect(SCENE_STEPS).toHaveLength(SCENE_COUNT);
    expect(SCENE_COUNT * SCENE_MS).toBeLessThan(120_000);
  });

  it('shows the editor steps in the editor order (notes has no scene; scenes 6 and 7 look closer at the plan; scenes 9 to 36 have no editor step)', () => {
    expect(SCENE_STEPS.flat()).toEqual(EXPECTED);
    expect(SCENE_STEPS.map((ids) => ids.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, ...Array(28).fill(0)]);
    // The numbers the labels use are the editor's own numbers in that order.
    expect(EDITOR_STEP_ORDER).toEqual(['photos', 'patient', 'diagnose', 'plan', 'track', 'notes', 'export']);
  });

  it('only names steps the story knows, in the order the dentist meets them (scenes 3, 4, 5 follow the editor)', () => {
    for (const id of SCENE_STEPS.flat()) expect(EDITOR_STEP_ORDER).toContain(id);
    expect(SCENE_STEPS.slice(0, 5).flat()).toEqual(['photos', 'patient', 'diagnose', 'plan', 'track']);
  });

  it('covers every step of the seven-step editor (the connected case flow), in the editor order, except the optional notes page', () => {
    const editor = stepsFor(getSpecialty('ortho'), undefined, false, { cycle: true }).map((s) => s.id);
    expect(editor).toEqual([...EDITOR_STEP_ORDER]);
    expect([...new Set(SCENE_STEPS.flat())]).toEqual(editor.filter((id) => id !== 'notes'));
  });

  it('labels each scene "Step N · Name" from the editor step names, in English and Arabic', async () => {
    const i18n = (await import('@/i18n')).default;
    const labels = (t: (k: string, o?: Record<string, unknown>) => string) => SCENE_STEPS.map((_, i) => sceneLabel(i, t));
    await i18n.changeLanguage('en');
    expect(labels(i18n.t.bind(i18n))).toEqual([
      'Step 1 · Photos',
      'Step 2 · Patient',
      'Step 3 · Diagnose',
      'Step 4 · Plan',
      'Step 5 · Track',
      'Step 4 · Plan',
      'Step 4 · Plan',
      'Step 7 · Review & export',
      'After you export',
      'Sharing',
      'On every device',
      'Your templates',
      'Rewards',
      'Treatment journey',
      'Patient page',
      'Your account',
      'Updates',
      'Step photos',
      'Tooth chart',
      'Specialists',
      'Your own templates',
      'Team cases',
      'Smart tooth chart',
      'Progress',
      'Photos',
      'Notifications',
      'Credits',
      'Devices',
      'Portfolio',
      'Case video',
      'Reminders',
      'Step links',
      'Visits',
      'Sorting',
      'Pro links',
      'Other apps',
    ]);
    await i18n.changeLanguage('ar');
    expect(labels(i18n.t.bind(i18n)).slice(0, 8)).toEqual([
      'الخطوة 1 · الصور', 'الخطوة 2 · المريض', 'الخطوة 3 · التشخيص', 'الخطوة 4 · الخطة', 'الخطوة 5 · المتابعة', 'الخطوة 4 · الخطة', 'الخطوة 4 · الخطة', 'الخطوة 7 · المراجعة والتصدير',
    ]);
    expect(labels(i18n.t.bind(i18n)).slice(8)).toEqual([
      'بعد التصدير', 'المشاركة', 'على كل جهاز', 'قوالبك', 'المكافآت', 'رحلة العلاج', 'صفحة المريض', 'حسابك', 'التحديثات', 'صور الخطوات', 'مخطط الأسنان', 'الأخصائيون', 'قوالبك الخاصة', 'الحالات المشتركة',
      'مخطط الأسنان الذكي', 'التقدّم', 'الصور', 'الإشعارات', 'الرصيد', 'الأجهزة', 'المعرض', 'فيديو الحالة', 'التذكيرات',
      'ربط الخطوات', 'الزيارات', 'الترتيب', 'روابط احترافية', 'تطبيقات أخرى',
    ]);
    await i18n.changeLanguage('en');
  });
});

describe('the scenes each kind of dentist has (the owner’s Team cases switch)', () => {
  const off = { teams: false };
  const on = { teams: true };
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it('Team cases ON: all 36 scenes', () => {
    expect(scenesFor(on)).toEqual(range(1, 36));
    expect(sceneCountFor(on)).toBe(SCENE_COUNT);
  });
  it('Team cases OFF: 34 scenes, never 22 or 26, always 23 to 25 and 27 to 36', () => {
    expect(scenesFor(off)).toEqual([...range(1, 21), 23, 24, 25, ...range(27, 36)]);
    expect(sceneCountFor(off)).toBe(34);
    expect(TEAM_ONLY_SCENES).toEqual([22, 26]);
    for (const n of [23, 24, 25, ...range(27, 36)]) expect(scenesFor(off)).toContain(n);
    for (const n of TEAM_ONLY_SCENES) expect(scenesFor(off)).not.toContain(n);
  });
  it('every story version names real scenes, once each, and together they are the whole story after the first nine', () => {
    const all = Object.values(STORY_VERSION_SCENES).flat();
    expect([...all].sort((a, b) => a - b)).toEqual(range(10, 36));
    expect(new Set(all).size).toBe(all.length);
    expect(Math.max(...Object.keys(STORY_VERSION_SCENES).map(Number))).toBe(STORY_VERSION);
    expect(STORY_VERSION).toBe(11);
    expect(STORY_VERSION_SCENES[7]).toEqual([27, 28]);
    expect(STORY_VERSION_SCENES[8]).toEqual([29]);
    expect(STORY_VERSION_SCENES[9]).toEqual([30]);
    expect(STORY_VERSION_SCENES[10]).toEqual([31]);
    expect(STORY_VERSION_SCENES[11]).toEqual([32, 33, 34, 35, 36]);
  });
});

describe('the "What’s new" chip rule', () => {
  const base = { settingsLoaded: true, onboarded: true, caseCount: 3, unseenScenes: 0 as number | null };

  it('remembers what was seen under two device-only keys', () => {
    expect(SEEN_STORY_VERSION_KEY).toBe('howItWorks.seenStoryVersion');
    expect(SEEN_TEAM_SCENES_KEY).toBe('howItWorks.seenTeamScenes');
  });
  it('shows for a dentist past the first run, with a case, who has unseen scenes', () => {
    expect(whatsNewDecision({ ...base, unseenScenes: 3 })).toBe(true);
  });
  it('is hidden when nothing is new', () => {
    expect(whatsNewDecision(base)).toBe(false);
  });
  it('is hidden in the first-run flow (not onboarded yet), whatever else is true', () => {
    expect(whatsNewDecision({ ...base, unseenScenes: 3, onboarded: false })).toBe(false);
  });
  it('is hidden without a case, and waits while the case list is loading', () => {
    expect(whatsNewDecision({ ...base, unseenScenes: 3, caseCount: 0 })).toBe(false);
    expect(whatsNewDecision({ ...base, unseenScenes: 3, caseCount: null })).toBe(false);
  });
  it('waits for the settings and for the device notes to load (never flashes)', () => {
    expect(whatsNewDecision({ ...base, unseenScenes: 3, settingsLoaded: false })).toBe(false);
    expect(whatsNewDecision({ ...base, unseenScenes: null })).toBe(false);
  });
});

describe('what a dentist has seen: the two notes', () => {
  const off = { teams: false };
  const on = { teams: true };

  it('a stored version is a whole number from 1 up; nothing or nonsense counts as version 1', () => {
    expect(cleanVersion(4)).toBe(4);
    expect(cleanVersion(4.9)).toBe(4);
    for (const bad of [0, -2, null, undefined, 'x', NaN]) expect(cleanVersion(bad)).toBe(1);
  });
  it('with no second note it is the first note capped at 5 (what every dentist saw before version 6)', () => {
    expect(teamSeenFrom(4, null)).toBe(4);
    expect(teamSeenFrom(5, undefined)).toBe(5);
    expect(teamSeenFrom(6, null)).toBe(5);
    expect(teamSeenFrom(7, null)).toBe(5);
    expect(teamSeenFrom(1, 'x')).toBe(1);
    expect(teamSeenFrom(4, 6)).toBe(6);
  });
  it('marking seen with Team cases OFF raises the first note only, ON raises both, and neither is ever turned back', () => {
    expect(markedSeen({ version: 4, team: 4 }, off)).toEqual({ version: 11, team: 4 });
    expect(markedSeen({ version: 4, team: 4 }, on)).toEqual({ version: 11, team: 11 });
    expect(markedSeen({ version: 12, team: 12 }, on)).toEqual({ version: 12, team: 12 });
    expect(markedSeen({ version: 11, team: 4 }, off)).toEqual({ version: 11, team: 4 });
    expect(markedSeen({ version: 6, team: 6 }, off)).toEqual({ version: 11, team: 6 });
  });
});

describe('the three parts of the story', () => {
  const on = { teams: true };
  const off = { teams: false };

  it('are cut by topic: Make a case, Treat follow and share, Your account your way', () => {
    expect(STORY_PARTS[1]).toEqual([1, 33, 34, 2, 3, 23, 4, 6, 7, 5, 8, 9]);
    expect(STORY_PARTS[2]).toEqual([14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35, 22, 26]);
    expect(STORY_PARTS[3]).toEqual([11, 25, 16, 28, 17, 36, 12, 21, 13, 27, 29]);
    expect(PART_IDS).toEqual([1, 2, 3]);
  });

  it.each([
    ['with Team cases on', on, 36],
    ['with Team cases off', off, 34],
  ])('every scene is in exactly one part %s', (_name, flags, total) => {
    const mine = scenesFor(flags);
    expect(mine).toHaveLength(total);
    const played = allScenesInPartOrder(mine);
    expect(played).toHaveLength(total);
    expect([...played].sort((a, b) => a - b)).toEqual(mine);
    expect(new Set(played).size).toBe(total);
    for (const n of mine) {
      const owners = PART_IDS.filter((p) => partScenes(p, mine).includes(n));
      expect(owners, `scene ${n}`).toHaveLength(1);
      expect(partOfScene(n, mine)).toBe(owners[0]);
    }
    expect(partOfScene(37, mine)).toBeNull();
  });

  it('the new scenes sit by topic: 23 after diagnose in part 1, 24 after the journey and 25 after “your cases everywhere”', () => {
    expect(partOfScene(23)).toBe(1);
    expect(STORY_PARTS[1].indexOf(23)).toBe(STORY_PARTS[1].indexOf(3) + 1);
    expect(partOfScene(24)).toBe(2);
    expect(STORY_PARTS[2].indexOf(24)).toBe(STORY_PARTS[2].indexOf(14) + 1);
    // the case video (30) follows the share link (10), in part 2
    expect(partOfScene(30)).toBe(2);
    expect(STORY_PARTS[2].indexOf(30)).toBe(STORY_PARTS[2].indexOf(10) + 1);
    expect(partOfScene(25)).toBe(3);
    expect(STORY_PARTS[3].indexOf(25)).toBe(STORY_PARTS[3].indexOf(11) + 1);
  });

  it('the five scenes of version 11 sit by topic: photo scenes after the photos step, step links after the progress scene, Pro links after the case video, the app frame after updates', () => {
    expect(partOfScene(33)).toBe(1);
    expect(STORY_PARTS[1].slice(0, 3)).toEqual([1, 33, 34]);
    expect(partOfScene(34)).toBe(1);
    expect(partOfScene(32)).toBe(2);
    expect(STORY_PARTS[2].indexOf(32)).toBe(STORY_PARTS[2].indexOf(24) + 1);
    expect(partOfScene(35)).toBe(2);
    expect(STORY_PARTS[2].indexOf(35)).toBe(STORY_PARTS[2].indexOf(30) + 1);
    expect(partOfScene(36)).toBe(3);
    expect(STORY_PARTS[3].indexOf(36)).toBe(STORY_PARTS[3].indexOf(17) + 1);
    // none of them is team-only: a dentist without Team cases has all five
    for (const n of [32, 33, 34, 35, 36]) expect(scenesFor({ teams: false })).toContain(n);
  });

  it('the instant mirror (28) follows “your account on every device”, and recharge by screenshot (27) and the public portfolio (29) close part 3', () => {
    expect(partOfScene(28)).toBe(3);
    expect(STORY_PARTS[3].indexOf(28)).toBe(STORY_PARTS[3].indexOf(16) + 1);
    expect(partOfScene(27)).toBe(3);
    expect(STORY_PARTS[3].slice(-2)).toEqual([27, 29]);
    expect(partOfScene(29)).toBe(3);
  });

  it('scenes 22 and 26 (Team cases) are the last two of part 2, and only while the switch is on', () => {
    expect(partScenes(2, scenesFor(on))).toEqual([14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35, 22, 26]);
    expect(partScenes(2, scenesFor(off))).toEqual([14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35]);
    expect(partScenes(1, scenesFor(off))).toHaveLength(12);
    expect(partScenes(3, scenesFor(off))).toHaveLength(11);
    expect(STORY_PARTS[2].slice(-2)).toEqual([22, 26]);
  });

  it('every part stays short: 12, 13 (11) and 11 scenes, 30 to 40 seconds each', () => {
    expect(partSeconds(10)).toBe(30);
    expect(partSeconds(9)).toBe(30);
    expect(partSeconds(8)).toBe(25);
    expect(partSeconds(7)).toBe(20);
    expect(partSeconds(11)).toBe(35);
    expect(partSeconds(12)).toBe(40);
    expect(partSeconds(13)).toBe(40);
    expect(partSeconds(1)).toBe(5);
    expect(SCENE_MS * 11).toBeLessThan(40_000);
    expect(SCENE_MS * 13).toBeLessThan(42_000);
  });

  it('?part, ?scene and ?since are read strictly', () => {
    expect(parsePart('1')).toBe(1);
    expect(parsePart('3')).toBe(3);
    for (const bad of [null, undefined, '', '0', '4', 'x', '1.5']) expect(parsePart(bad)).toBeNull();
    expect(parseSceneNo('15')).toBe(15);
    expect(parseSceneNo('1')).toBe(1);
    expect(parseSceneNo('26')).toBe(26);
    expect(parseSceneNo('28')).toBe(28);
    // A scene the dentist does not have is not a scene.
    expect(parseSceneNo('22', scenesFor(off))).toBeNull();
    expect(parseSceneNo('26', scenesFor(off))).toBeNull();
    expect(parseSceneNo('25', scenesFor(off))).toBe(25);
    expect(parseSceneNo('30')).toBe(30);
    expect(parseSceneNo('31')).toBe(31);
    expect(parseSceneNo('36')).toBe(36);
    for (const bad of [null, undefined, '', '0', '37', 'x', '2.5']) expect(parseSceneNo(bad)).toBeNull();
    expect(parseSince('3', 7)).toBe(3);
    expect(parseSince('0', 7)).toBe(0);
    expect(parseSince('7', 7)).toBe(7);
    for (const bad of [null, '', '8', '9', '-1', 'x']) expect(parseSince(bad, 7)).toBeNull();
  });

  it('the tab opens on the first part not yet watched (part 1 for a new dentist, and again once all are watched)', () => {
    expect(firstUnwatchedPart([])).toBe(1);
    expect(firstUnwatchedPart([1])).toBe(2);
    expect(firstUnwatchedPart([1, 2])).toBe(3);
    expect(firstUnwatchedPart([2])).toBe(1);
    expect(firstUnwatchedPart([1, 2, 3])).toBe(1);
    expect(defaultView([1])).toEqual({ kind: 'part', part: 2, startAt: 0 });
  });

  it('the note of watched parts is cleaned: only 1, 2 and 3, once each', () => {
    expect(WATCHED_PARTS_KEY).toBe('howItWorks.watchedParts');
    expect(parseWatchedParts([3, 1, 1, 7, 'x'])).toEqual([1, 3]);
    for (const bad of [null, undefined, 'x', 3, {}]) expect(parseWatchedParts(bad)).toEqual([]);
    expect(nextPart(1)).toBe(2);
    expect(nextPart(2)).toBe(3);
    expect(nextPart(3)).toBeNull();
  });
});

describe('the "What’s new" playlist', () => {
  const on = { teams: true };
  const off = { teams: false };

  it('Team cases ON: exactly the scenes added since the seen version, played part by part (seen 1 to 9)', () => {
    // Version 2 added 10 to 13, 3 added 14 to 17, 4 added 18 to 21, 5 added 22, 6 added 23 to 26, 7 added 27 and 28, 8 added 29, 9 added 30, 10 added 31, 11 added 32 to 36.
    expect(whatsNewScenes(1, on)).toEqual([33, 34, 23, 14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35, 22, 26, 11, 25, 16, 28, 17, 36, 12, 21, 13, 27, 29]);
    expect(whatsNewScenes(2, on)).toEqual([33, 34, 23, 14, 24, 32, 18, 19, 20, 15, 31, 30, 35, 22, 26, 25, 16, 28, 17, 36, 21, 27, 29]);
    expect(whatsNewScenes(3, on)).toEqual([33, 34, 23, 24, 32, 18, 19, 20, 31, 30, 35, 22, 26, 25, 28, 36, 21, 27, 29]);
    expect(whatsNewScenes(4, on)).toEqual([33, 34, 23, 24, 32, 31, 30, 35, 22, 26, 25, 28, 36, 27, 29]);
    expect(whatsNewScenes(5, on)).toEqual([33, 34, 23, 24, 32, 31, 30, 35, 26, 25, 28, 36, 27, 29]);
    expect(whatsNewScenes(6, on, 6)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(whatsNewScenes(7, on, 7)).toEqual([33, 34, 32, 31, 30, 35, 36, 29]);
    expect(whatsNewScenes(8, on, 8)).toEqual([33, 34, 32, 31, 30, 35, 36]);
    expect(whatsNewScenes(9, on, 9)).toEqual([33, 34, 32, 31, 35, 36]);
    expect(whatsNewScenes(10, on, 10)).toEqual([33, 34, 32, 35, 36]);
    expect(whatsNewScenes(11, on, 11)).toEqual([]);
  });

  it('Team cases OFF: never 22 or 26, and 23 to 25 for everyone (seen 1 to 9)', () => {
    expect(whatsNewScenes(1, off)).toEqual([33, 34, 23, 14, 24, 32, 18, 19, 20, 15, 31, 10, 30, 35, 11, 25, 16, 28, 17, 36, 12, 21, 13, 27, 29]);
    expect(whatsNewScenes(2, off)).toEqual([33, 34, 23, 14, 24, 32, 18, 19, 20, 15, 31, 30, 35, 25, 16, 28, 17, 36, 21, 27, 29]);
    expect(whatsNewScenes(3, off)).toEqual([33, 34, 23, 24, 32, 18, 19, 20, 31, 30, 35, 25, 28, 36, 21, 27, 29]);
    expect(whatsNewScenes(4, off)).toEqual([33, 34, 23, 24, 32, 31, 30, 35, 25, 28, 36, 27, 29]);
    expect(whatsNewScenes(5, off)).toEqual([33, 34, 23, 24, 32, 31, 30, 35, 25, 28, 36, 27, 29]);
    expect(whatsNewScenes(6, off, 4)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(whatsNewScenes(7, off, 4)).toEqual([33, 34, 32, 31, 30, 35, 36, 29]);
    expect(whatsNewScenes(8, off, 4)).toEqual([33, 34, 32, 31, 30, 35, 36]);
    expect(whatsNewScenes(9, off, 4)).toEqual([33, 34, 32, 31, 35, 36]);
    expect(whatsNewScenes(10, off, 4)).toEqual([33, 34, 32, 35, 36]);
    expect(whatsNewScenes(11, off, 4)).toEqual([]);
    for (let seen = 0; seen <= 11; seen++) for (const n of TEAM_ONLY_SCENES) expect(whatsNewScenes(seen, off, 1)).not.toContain(n);
  });

  it('a dentist who saw everything with Team cases off, and then has the switch turned ON, is offered the team scenes once (22 and 26)', () => {
    // The notes after marking the story seen with the switch off: version 11, team scenes still at 4 (a legacy dentist) or 1 (a brand-new one).
    expect(whatsNewScenes(11, on, 4)).toEqual([22, 26]);
    expect(whatsNewScenes(11, on, 1)).toEqual([22, 26]);
    // ... and once offered with the switch on, nothing is left.
    expect(whatsNewScenes(11, on, 11)).toEqual([]);
    // Team scenes seen up to 5: only 26 (added by version 6) is new.
    expect(whatsNewScenes(11, on, 5)).toEqual([26]);
    // The case video (30) is for everybody, so a dentist one version behind gets it together with the team scenes.
    expect(whatsNewScenes(8, on, 4)).toEqual([33, 34, 32, 31, 30, 35, 22, 26, 36]);
  });

  it('a dentist who had seen version 6 completely gets exactly the ten new scenes, with Team cases on or off', () => {
    expect(whatsNewScenes(6, on, 6)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(whatsNewScenes(6, off, 6)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(whatsNewScenes(6, off, 4)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(whatsNewScenes(7, on, 7)).toEqual([33, 34, 32, 31, 30, 35, 36, 29]);
  });

  it('with Team cases ON and no second note, what a legacy dentist saw is what it was: seen 4 gets 22, seen 5 does not', () => {
    expect(whatsNewScenes(4, on)).toContain(22);
    expect(whatsNewScenes(5, on)).not.toContain(22);
    expect(whatsNewScenes(5, on)).toContain(26);
  });

  it('no note, zero or nonsense counts as version 1', () => {
    for (const none of [0, null, undefined, -3]) expect(whatsNewScenes(none, on)).toEqual(whatsNewScenes(1, on));
    for (const none of [0, null, undefined, -3]) expect(whatsNewScenes(none, off)).toEqual(whatsNewScenes(1, off));
  });

  it('its address is ?since=N, with &team=M only when the team scenes are further behind than the first note says', () => {
    expect(whatsNewAddress(3, undefined)).toBe('/how-it-works?since=3');
    expect(whatsNewAddress(4, 4)).toBe('/how-it-works?since=4');
    expect(whatsNewAddress(5, 5)).toBe('/how-it-works?since=5');
    expect(whatsNewAddress(6, 4)).toBe('/how-it-works?since=6&team=4');
    expect(whatsNewAddress(6, 6)).toBe('/how-it-works?since=6&team=6');
    expect(whatsNewAddress(0, null)).toBe('/how-it-works?since=1');
  });
});

describe('what an address asks for', () => {
  const on = { teams: true };
  const off = { teams: false };
  const ask = (q: Parameters<typeof viewFromAddress>[0], flags = on) => viewFromAddress(q, flags);

  it('nothing at all: nothing asked, so the first part not yet watched opens', () => {
    expect(ask({})).toBeNull();
    expect(ask({ scene: 'x', part: '9' })).toBeNull();
  });
  it('?part=N opens that part from its first scene', () => {
    expect(ask({ part: '3' })).toEqual({ kind: 'part', part: 3, startAt: 0 });
  });
  it('?scene=N opens the part that scene is in, at the right position (today’s scene numbers)', () => {
    expect(ask({ scene: '1' })).toEqual({ kind: 'part', part: 1, startAt: 0 });
    expect(ask({ scene: '9' })).toEqual({ kind: 'part', part: 1, startAt: 11 });
    expect(ask({ scene: '33' })).toEqual({ kind: 'part', part: 1, startAt: 1 });
    expect(ask({ scene: '23' })).toEqual({ kind: 'part', part: 1, startAt: 5 });
    expect(ask({ scene: '15' })).toEqual({ kind: 'part', part: 2, startAt: 6 });
    expect(ask({ scene: '32' })).toEqual({ kind: 'part', part: 2, startAt: 2 });
    expect(ask({ scene: '31' })).toEqual({ kind: 'part', part: 2, startAt: 7 });
    expect(ask({ scene: '10' })).toEqual({ kind: 'part', part: 2, startAt: 8 });
    expect(ask({ scene: '30' })).toEqual({ kind: 'part', part: 2, startAt: 9 });
    expect(ask({ scene: '35' })).toEqual({ kind: 'part', part: 2, startAt: 10 });
    expect(ask({ scene: '22' })).toEqual({ kind: 'part', part: 2, startAt: 11 });
    expect(ask({ scene: '26' })).toEqual({ kind: 'part', part: 2, startAt: 12 });
    expect(ask({ scene: '25' })).toEqual({ kind: 'part', part: 3, startAt: 1 });
    expect(ask({ scene: '28' })).toEqual({ kind: 'part', part: 3, startAt: 3 });
    expect(ask({ scene: '36' })).toEqual({ kind: 'part', part: 3, startAt: 5 });
    expect(ask({ scene: '29' })).toEqual({ kind: 'part', part: 3, startAt: 10 });
    expect(ask({ scene: '13' })).toEqual({ kind: 'part', part: 3, startAt: 8 });
    expect(ask({ scene: '27' })).toEqual({ kind: 'part', part: 3, startAt: 9 });
  });
  it('?scene=22 and ?scene=26 without Team cases are not scenes: nothing asked; 23 to 25 are', () => {
    expect(ask({ scene: '22' }, off)).toBeNull();
    expect(ask({ scene: '26' }, off)).toBeNull();
    expect(ask({ scene: '24' }, off)).toEqual({ kind: 'part', part: 2, startAt: 1 });
  });
  it('?part with ?scene: the part wins, and the scene counts only if it is in that part', () => {
    expect(ask({ part: '2', scene: '15' })).toEqual({ kind: 'part', part: 2, startAt: 6 });
    expect(ask({ part: '3', scene: '15' })).toEqual({ kind: 'part', part: 3, startAt: 0 });
  });
  it('?since=N is the What’s new playlist (only when there is something new for this dentist)', () => {
    expect(ask({ since: '3' })).toEqual({ kind: 'news', since: 3, team: 3 });
    expect(trackFor({ kind: 'news', since: 3, team: 3 }, on)).toEqual([33, 34, 23, 24, 32, 18, 19, 20, 31, 30, 35, 22, 26, 25, 28, 36, 21, 27, 29]);
    expect(trackFor({ kind: 'news', since: 3, team: 3 }, off)).toEqual([33, 34, 23, 24, 32, 18, 19, 20, 31, 30, 35, 25, 28, 36, 21, 27, 29]);
    expect(ask({ since: '5' }, off)).toEqual({ kind: 'news', since: 5, team: 5 });
    // Version 6 seen: the scenes of versions 7, 8, 9, 10 and 11 are new.
    expect(ask({ since: '6' }, off)).toEqual({ kind: 'news', since: 6, team: 5 });
    expect(trackFor({ kind: 'news', since: 6, team: 6 }, on)).toEqual([33, 34, 32, 31, 30, 35, 28, 36, 27, 29]);
    expect(trackFor({ kind: 'news', since: 10, team: 10 }, on)).toEqual([33, 34, 32, 35, 36]);
    // Nothing new: the address asks for nothing.
    expect(ask({ since: '11' }, off)).toBeNull();
    expect(ask({ since: '11', team: '11' })).toBeNull();
    expect(ask({ since: '12' })).toBeNull();
  });
  it('?since=11&team=4 is what Team cases switched on later gets: just the team scenes', () => {
    expect(ask({ since: '11', team: '4' })).toEqual({ kind: 'news', since: 11, team: 4 });
    expect(trackFor({ kind: 'news', since: 11, team: 4 }, on)).toEqual([22, 26]);
    // For a dentist without Team cases the same address has nothing new.
    expect(ask({ since: '11', team: '4' }, off)).toBeNull();
  });
  it('?loop=1 loops one part with ?part, otherwise every scene part by part; ?scene sets where it starts', () => {
    expect(ask({ loop: true, part: '2' })).toEqual({ kind: 'part', part: 2, startAt: 0 });
    expect(ask({ loop: true })).toEqual({ kind: 'all', startAt: 0 });
    expect(ask({ loop: true, scene: '3' })).toEqual({ kind: 'all', startAt: 4 });
    expect(ask({ loop: true, scene: '13' })).toEqual({ kind: 'all', startAt: 33 });
    expect(trackFor({ kind: 'all', startAt: 0 }, off)).toHaveLength(34);
    expect(trackFor({ kind: 'all', startAt: 0 }, on)).toHaveLength(36);
    expect(trackFor({ kind: 'part', part: 1, startAt: 0 }, off)).toEqual([1, 33, 34, 2, 3, 23, 4, 6, 7, 5, 8, 9]);
  });
});
