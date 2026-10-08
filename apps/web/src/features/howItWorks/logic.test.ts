import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { stepsFor } from '@/features/cases/editor/steps';
import {
  PART_IDS, STORY_PARTS, WATCHED_PARTS_KEY, allScenesInPartOrder, defaultView, firstUnwatchedPart, nextPart, parsePart, parseSceneNo, parseSince, parseWatchedParts, partOfScene, partScenes, partSeconds, trackFor, viewFromAddress, whatsNewScenes,
  EDITOR_STEP_ORDER, SCENE_COUNT, SCENE_MS, SCENE_STEPS, SEEN_STORY_VERSION_KEY, STORY_VERSION, STORY_VERSION_FIRST_SCENE, WHATS_NEW_SCENE, afterScene, sceneLabel, autoShowDecision, parseLoop, parseScene, stepForKey, stepForSwipe, stepIndex, whatsNewDecision, whatsNewSceneFor, newestSceneFor, sceneCountFor, storyVersionFor,
} from './logic';

describe('deep links', () => {
  it('?scene=N is 1-based and falls back to the first scene', () => {
    expect(parseScene('1')).toBe(0);
    expect(parseScene('3')).toBe(2);
    expect(parseScene('9')).toBe(8);
    expect(parseScene('10')).toBe(9);
    expect(parseScene('13')).toBe(12);
    expect(parseScene('14')).toBe(13);
    expect(parseScene('17')).toBe(16);
    expect(parseScene('18')).toBe(17);
    expect(parseScene('21')).toBe(20);
    expect(parseScene('22')).toBe(21);
    for (const bad of [null, undefined, '', '0', '23', '99', '-1', '2.5', 'x']) expect(parseScene(bad)).toBe(0);
    // Without Team cases the story has 21 scenes: ?scene=22 is not there and starts at the first.
    expect(parseScene('21', 21)).toBe(20);
    expect(parseScene('22', 21)).toBe(0);
    expect(parseScene('22', 22)).toBe(21);
  });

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
  it('steps stop at both ends (the finale is index 21)', () => {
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

describe('the twenty-two scenes follow the editor steps, then the app around the editor', () => {
  /**
   * The owner's order: Clinical records comes BEFORE Key findings. apps/web/src/features/cases/editor/steps.ts is being changed to
   * match on another branch, so this is written out here and not read from the editor's array.
   */
  const EXPECTED = ['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'export'];

  it('has twenty-two scenes in the full story (twenty-one without Team cases), about 70 seconds in all', () => {
    expect(SCENE_COUNT).toBe(22);
    expect(SCENE_STEPS).toHaveLength(SCENE_COUNT);
    expect(SCENE_COUNT * SCENE_MS).toBeLessThan(72_000);
  });

  it('shows the editor steps in the editor order (notes has no scene; plan and justification share one; scenes 9 to 22 have no editor step)', () => {
    expect(SCENE_STEPS.flat()).toEqual(EXPECTED);
    expect(SCENE_STEPS.map((ids) => ids.length)).toEqual([1, 1, 1, 1, 1, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // The numbers the labels use are the editor's own numbers in that order.
    expect(EDITOR_STEP_ORDER).toEqual(['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
  });

  it('covers every step the editor has today (in whatever order), except the optional notes page', () => {
    const editor = stepsFor(getSpecialty('ortho')).map((s) => s.id).filter((id) => id !== 'notes');
    expect([...editor].sort()).toEqual([...SCENE_STEPS.flat()].sort());
  });

  it('labels each scene "Step N · Name" from the editor step names, in English and Arabic', async () => {
    const i18n = (await import('@/i18n')).default;
    const labels = (t: (k: string, o?: Record<string, unknown>) => string) => SCENE_STEPS.map((_, i) => sceneLabel(i, t));
    await i18n.changeLanguage('en');
    expect(labels(i18n.t.bind(i18n))).toEqual([
      'Step 1 · Photos',
      'Step 2 · Patient',
      'Step 3 · Clinical records',
      'Step 4 · Key findings',
      'Step 5 · Problem list',
      'Steps 6–7 · Treatment plan & Justification',
      'Step 8 · Treatment steps',
      'Step 10 · Review & export',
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
    ]);
    await i18n.changeLanguage('ar');
    expect(labels(i18n.t.bind(i18n))[2]).toBe('الخطوة 3 · السجلات السريرية');
    expect(labels(i18n.t.bind(i18n)).slice(8)).toEqual(['بعد التصدير', 'المشاركة', 'على كل جهاز', 'قوالبك', 'المكافآت', 'رحلة العلاج', 'صفحة المريض', 'حسابك', 'التحديثات', 'صور الخطوات', 'مخطط الأسنان', 'الأخصائيون', 'قوالبك الخاصة', 'الحالات المشتركة']);
    await i18n.changeLanguage('en');
  });
});

describe('the story as the owner’s Team cases switch shapes it', () => {
  const off = { teams: false };
  const on = { teams: true };

  it('switch OFF: 21 scenes, version 4, the newest scene is 18 (exactly the story as it was before)', () => {
    expect(sceneCountFor(off)).toBe(21);
    expect(storyVersionFor(off)).toBe(4);
    expect(newestSceneFor(off)).toBe(18);
  });
  it('switch ON: 22 scenes, version 5, the newest scene is 22 (the constants of the full story)', () => {
    expect(sceneCountFor(on)).toBe(SCENE_COUNT);
    expect(storyVersionFor(on)).toBe(STORY_VERSION);
    expect(newestSceneFor(on)).toBe(WHATS_NEW_SCENE);
  });
  it('the chip for version 5 is only for a switch that is ON: a dentist who saw version 4 sees it, pointing at scene 22', () => {
    const seen4 = { settingsLoaded: true, onboarded: true, caseCount: 3, seenVersion: 4 };
    expect(whatsNewDecision(seen4, storyVersionFor(off))).toBe(false);
    expect(whatsNewDecision(seen4, storyVersionFor(on))).toBe(true);
    expect(whatsNewSceneFor(4, storyVersionFor(on))).toBe(22);
  });
  it('the switch OFF never points at scene 22, whoever is asking, and a dentist who saw version 5 and loses the switch sees no chip', () => {
    for (const seen of [0, 1, 2, 3, 4, 5, 6]) expect(whatsNewSceneFor(seen, storyVersionFor(off)), `seen ${seen}`).toBeLessThanOrEqual(21);
    expect(whatsNewSceneFor(3, storyVersionFor(off))).toBe(18);
    expect(whatsNewSceneFor(4, storyVersionFor(off))).toBe(18);
    expect(whatsNewDecision({ settingsLoaded: true, onboarded: true, caseCount: 3, seenVersion: 5 }, storyVersionFor(off))).toBe(false);
  });
});

describe('the one-time "See what’s new" chip', () => {
  const base = { settingsLoaded: true, onboarded: true, caseCount: 3, seenVersion: 1 };

  it('the full story is version 5, which starts at scene 22 (version 4 started at 18, 3 at 14, 2 at 10), remembered under one device-only key', () => {
    expect(STORY_VERSION).toBe(5);
    expect(WHATS_NEW_SCENE).toBe(22);
    expect(STORY_VERSION_FIRST_SCENE).toEqual({ 2: 10, 3: 14, 4: 18, 5: 22 });
    // The newest version's first scene is a real scene, and every earlier version's start comes before it.
    expect(WHATS_NEW_SCENE).toBe(STORY_VERSION_FIRST_SCENE[STORY_VERSION]);
    expect(WHATS_NEW_SCENE).toBeLessThanOrEqual(SCENE_COUNT);
    expect(SEEN_STORY_VERSION_KEY).toBe('howItWorks.seenStoryVersion');
  });
  it('shows for a dentist past the first run, with a case, who has not seen this version', () => {
    expect(whatsNewDecision(base)).toBe(true);
    expect(whatsNewDecision({ ...base, seenVersion: 0 })).toBe(true);
  });
  it('shows for a dentist who saw version 0 to 4, and not for one who saw version 5 (the full story)', () => {
    for (const seenVersion of [0, 1, 2, 3, 4]) expect(whatsNewDecision({ ...base, seenVersion }), `seen ${seenVersion}`).toBe(true);
    expect(whatsNewDecision({ ...base, seenVersion: 5 })).toBe(false);
  });
  it('opens at the first scene the dentist has not seen: 22 after version 4, 18 after version 3, 14 after version 2, 10 after version 1 (or no note), 22 once up to date', () => {
    expect(whatsNewSceneFor(4)).toBe(22);
    expect(whatsNewSceneFor(3)).toBe(18);
    expect(whatsNewSceneFor(2)).toBe(14);
    expect(whatsNewSceneFor(1)).toBe(10);
    expect(whatsNewSceneFor(0)).toBe(10);
    expect(whatsNewSceneFor(null)).toBe(10);
    expect(whatsNewSceneFor(undefined)).toBe(10);
    expect(whatsNewSceneFor(5)).toBe(WHATS_NEW_SCENE);
  });
  it('is hidden once this version (or a newer one) has been seen', () => {
    expect(whatsNewDecision({ ...base, seenVersion: STORY_VERSION })).toBe(false);
    expect(whatsNewDecision({ ...base, seenVersion: STORY_VERSION + 1 })).toBe(false);
    // The rule moves on by itself with the next story version.
    expect(whatsNewDecision({ ...base, seenVersion: STORY_VERSION }, STORY_VERSION + 1)).toBe(true);
  });
  it('is hidden in the first-run flow (not onboarded yet), whatever else is true', () => {
    expect(whatsNewDecision({ ...base, onboarded: false })).toBe(false);
    expect(whatsNewDecision({ ...base, onboarded: false, seenVersion: 0 })).toBe(false);
  });
  it('is hidden without a case, and waits while the case list is loading', () => {
    expect(whatsNewDecision({ ...base, caseCount: 0 })).toBe(false);
    expect(whatsNewDecision({ ...base, caseCount: null })).toBe(false);
  });
  it('waits for the settings and for the note of the seen version to load (never flashes)', () => {
    expect(whatsNewDecision({ ...base, settingsLoaded: false })).toBe(false);
    expect(whatsNewDecision({ ...base, seenVersion: null })).toBe(false);
  });
});

describe('the three parts of the story', () => {
  const on = { teams: true };
  const off = { teams: false };

  it('are cut by topic: Make a case, Treat follow and share, Your account your way', () => {
    expect(STORY_PARTS[1]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(STORY_PARTS[2]).toEqual([14, 18, 19, 20, 15, 10, 22]);
    expect(STORY_PARTS[3]).toEqual([11, 16, 17, 12, 21, 13]);
    expect(PART_IDS).toEqual([1, 2, 3]);
  });

  it.each([
    ['with Team cases on', on, 22],
    ['with Team cases off', off, 21],
  ])('every scene is in exactly one part %s', (_name, flags, scenes) => {
    const count = sceneCountFor(flags);
    expect(count).toBe(scenes);
    const played = allScenesInPartOrder(count);
    expect(played).toHaveLength(count);
    expect([...played].sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    expect(new Set(played).size).toBe(count);
    for (let n = 1; n <= count; n++) {
      const owners = PART_IDS.filter((p) => partScenes(p, count).includes(n));
      expect(owners, `scene ${n}`).toHaveLength(1);
      expect(partOfScene(n, count)).toBe(owners[0]);
    }
    expect(partOfScene(count + 1, count)).toBeNull();
  });

  it('scene 22 (Team cases) is the last scene of part 2, and only while the switch is on', () => {
    expect(partScenes(2, 22)).toEqual([14, 18, 19, 20, 15, 10, 22]);
    expect(partScenes(2, 21)).toEqual([14, 18, 19, 20, 15, 10]);
    expect(partScenes(1, 21)).toHaveLength(9);
    expect(partScenes(3, 21)).toHaveLength(6);
  });

  it('every part is short: 9, 7 (6) and 6 scenes, 20 to 30 seconds each', () => {
    expect(partSeconds(9)).toBe(30);
    expect(partSeconds(7)).toBe(20);
    expect(partSeconds(6)).toBe(20);
    expect(partSeconds(1)).toBe(5);
    expect(SCENE_MS * 9).toBeLessThan(30_000);
  });

  it('?part, ?scene and ?since are read strictly', () => {
    expect(parsePart('1')).toBe(1);
    expect(parsePart('3')).toBe(3);
    for (const bad of [null, undefined, '', '0', '4', 'x', '1.5']) expect(parsePart(bad)).toBeNull();
    expect(parseSceneNo('15')).toBe(15);
    expect(parseSceneNo('1')).toBe(1);
    expect(parseSceneNo('22', 21)).toBeNull();
    for (const bad of [null, undefined, '', '0', '23', 'x', '2.5']) expect(parseSceneNo(bad)).toBeNull();
    expect(parseSince('3', 5)).toBe(3);
    expect(parseSince('0', 5)).toBe(0);
    for (const bad of [null, '', '5', '9', '-1', 'x']) expect(parseSince(bad, 5)).toBeNull();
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

  it('is exactly the scenes added since the seen version, played part by part', () => {
    // Version 2 added scenes 10 to 13, 3 added 14 to 17, 4 added 18 to 21, 5 added 22.
    expect(whatsNewScenes(1, on)).toEqual([14, 18, 19, 20, 15, 10, 22, 11, 16, 17, 12, 21, 13]);
    expect(whatsNewScenes(2, on)).toEqual([14, 18, 19, 20, 15, 22, 16, 17, 21]);
    expect(whatsNewScenes(3, on)).toEqual([18, 19, 20, 22, 21]);
    expect(whatsNewScenes(4, on)).toEqual([22]);
    expect(whatsNewScenes(5, on)).toEqual([]);
  });

  it('never has scene 22 while Team cases is off', () => {
    expect(whatsNewScenes(1, off)).toEqual([14, 18, 19, 20, 15, 10, 11, 16, 17, 12, 21, 13]);
    expect(whatsNewScenes(2, off)).toEqual([14, 18, 19, 20, 15, 16, 17, 21]);
    expect(whatsNewScenes(3, off)).toEqual([18, 19, 20, 21]);
    expect(whatsNewScenes(4, off)).toEqual([]);
  });

  it('no note, zero or nonsense counts as version 1; and it starts where the scenes of the next version start', () => {
    for (const none of [0, null, undefined, -3]) expect(whatsNewScenes(none, on)).toEqual(whatsNewScenes(1, on));
    for (const seen of [1, 2, 3, 4]) expect(Math.min(...whatsNewScenes(seen, on))).toBe(whatsNewSceneFor(seen));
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
    expect(ask({ scene: '9' })).toEqual({ kind: 'part', part: 1, startAt: 8 });
    expect(ask({ scene: '15' })).toEqual({ kind: 'part', part: 2, startAt: 4 });
    expect(ask({ scene: '10' })).toEqual({ kind: 'part', part: 2, startAt: 5 });
    expect(ask({ scene: '22' })).toEqual({ kind: 'part', part: 2, startAt: 6 });
    expect(ask({ scene: '13' })).toEqual({ kind: 'part', part: 3, startAt: 5 });
  });
  it('?scene=22 without Team cases is not a scene: nothing asked', () => {
    expect(ask({ scene: '22' }, off)).toBeNull();
  });
  it('?part with ?scene: the part wins, and the scene counts only if it is in that part', () => {
    expect(ask({ part: '2', scene: '15' })).toEqual({ kind: 'part', part: 2, startAt: 4 });
    expect(ask({ part: '3', scene: '15' })).toEqual({ kind: 'part', part: 3, startAt: 0 });
  });
  it('?since=N is the What’s new playlist (only when there is something new)', () => {
    expect(ask({ since: '3' })).toEqual({ kind: 'news', since: 3 });
    expect(ask({ since: '4' }, off)).toBeNull();
    expect(ask({ since: '5' })).toBeNull();
    expect(trackFor({ kind: 'news', since: 3 }, on)).toEqual([18, 19, 20, 22, 21]);
  });
  it('?loop=1 loops one part with ?part, otherwise every scene part by part; ?scene sets where it starts', () => {
    expect(ask({ loop: true, part: '2' })).toEqual({ kind: 'part', part: 2, startAt: 0 });
    expect(ask({ loop: true })).toEqual({ kind: 'all', startAt: 0 });
    expect(ask({ loop: true, scene: '3' })).toEqual({ kind: 'all', startAt: 2 });
    expect(ask({ loop: true, scene: '13' })).toEqual({ kind: 'all', startAt: 21 });
    expect(trackFor({ kind: 'all', startAt: 0 }, off)).toHaveLength(21);
    expect(trackFor({ kind: 'part', part: 1, startAt: 0 }, off)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
