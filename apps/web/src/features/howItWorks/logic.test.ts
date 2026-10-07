import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { stepsFor } from '@/features/cases/editor/steps';
import {
  EDITOR_STEP_ORDER, SCENE_COUNT, SCENE_MS, SCENE_STEPS, SEEN_STORY_VERSION_KEY, STORY_VERSION, STORY_VERSION_FIRST_SCENE, WHATS_NEW_SCENE, afterScene, sceneLabel, autoShowDecision, parseLoop, parseScene, stepForKey, stepForSwipe, stepIndex, whatsNewDecision, whatsNewSceneFor,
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
    for (const bad of [null, undefined, '', '0', '22', '99', '-1', '2.5', 'x']) expect(parseScene(bad)).toBe(0);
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

describe('the twenty-one scenes follow the editor steps, then the app around the editor', () => {
  /**
   * The owner's order: Clinical records comes BEFORE Key findings. apps/web/src/features/cases/editor/steps.ts is being changed to
   * match on another branch, so this is written out here and not read from the editor's array.
   */
  const EXPECTED = ['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'export'];

  it('has twenty-one scenes, about 67 seconds in all', () => {
    expect(SCENE_COUNT).toBe(21);
    expect(SCENE_STEPS).toHaveLength(SCENE_COUNT);
    expect(SCENE_COUNT * SCENE_MS).toBeLessThan(70_000);
  });

  it('shows the editor steps in the editor order (notes has no scene; plan and justification share one; scenes 9 to 21 have no editor step)', () => {
    expect(SCENE_STEPS.flat()).toEqual(EXPECTED);
    expect(SCENE_STEPS.map((ids) => ids.length)).toEqual([1, 1, 1, 1, 1, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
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
    ]);
    await i18n.changeLanguage('ar');
    expect(labels(i18n.t.bind(i18n))[2]).toBe('الخطوة 3 · السجلات السريرية');
    expect(labels(i18n.t.bind(i18n)).slice(8)).toEqual(['بعد التصدير', 'المشاركة', 'على كل جهاز', 'قوالبك', 'المكافآت', 'رحلة العلاج', 'صفحة المريض', 'حسابك', 'التحديثات', 'صور الخطوات', 'مخطط الأسنان', 'الأخصائيون', 'قوالبك الخاصة']);
    await i18n.changeLanguage('en');
  });
});

describe('the one-time "See what’s new" chip', () => {
  const base = { settingsLoaded: true, onboarded: true, caseCount: 3, seenVersion: 1 };

  it('this is story version 4, which starts at scene 18 (version 3 started at 14, version 2 at 10), remembered under one device-only key', () => {
    expect(STORY_VERSION).toBe(4);
    expect(WHATS_NEW_SCENE).toBe(18);
    expect(STORY_VERSION_FIRST_SCENE).toEqual({ 2: 10, 3: 14, 4: 18 });
    // The newest version's first scene is a real scene, and every earlier version's start comes before it.
    expect(WHATS_NEW_SCENE).toBe(STORY_VERSION_FIRST_SCENE[STORY_VERSION]);
    expect(WHATS_NEW_SCENE).toBeLessThanOrEqual(SCENE_COUNT);
    expect(SEEN_STORY_VERSION_KEY).toBe('howItWorks.seenStoryVersion');
  });
  it('shows for a dentist past the first run, with a case, who has not seen this version', () => {
    expect(whatsNewDecision(base)).toBe(true);
    expect(whatsNewDecision({ ...base, seenVersion: 0 })).toBe(true);
  });
  it('shows for a dentist who saw version 0, 1, 2 or 3, and not for one who saw version 4', () => {
    for (const seenVersion of [0, 1, 2, 3]) expect(whatsNewDecision({ ...base, seenVersion }), `seen ${seenVersion}`).toBe(true);
    expect(whatsNewDecision({ ...base, seenVersion: 4 })).toBe(false);
  });
  it('opens at the first scene the dentist has not seen: 18 after version 3, 14 after version 2, 10 after version 1 (or no note), 18 once up to date', () => {
    expect(whatsNewSceneFor(3)).toBe(18);
    expect(whatsNewSceneFor(2)).toBe(14);
    expect(whatsNewSceneFor(1)).toBe(10);
    expect(whatsNewSceneFor(0)).toBe(10);
    expect(whatsNewSceneFor(null)).toBe(10);
    expect(whatsNewSceneFor(undefined)).toBe(10);
    expect(whatsNewSceneFor(4)).toBe(WHATS_NEW_SCENE);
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
