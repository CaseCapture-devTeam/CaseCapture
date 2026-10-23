import { describe, expect, it } from 'vitest';
import { PREF_FLAG_LIST_MAX, PREF_TEAM_SEEN_MAX, prefValueSchema } from '@casecapture/shared';
import {
  FLAG_PREF_KEYS,
  FLAG_RULES,
  capTeamSeen,
  flagFromStored,
  flagOfKvKey,
  higherLevel,
  mergeDriveOffer,
  mergeGifts,
  mergeStoredFlag,
  mergeTeamSeen,
  sameSet,
  unionIds,
  unionSorted,
} from './flagRules';
import { emptyMeta, planPull, settle, samePref } from './merge';

describe('merging two devices\' memories: a flag only moves forward', () => {
  it('numbers: the larger wins (story version, medal, times)', () => {
    for (const key of ['seenStoryVersion', 'seenTeamScenes', 'medalSeen', 'shareMedalSeen', 'pushCardDismissedAt', 'driveProtectDismissedAt', 'exportInviteHiddenUntil', 'fifthExportCardAt'] as const) {
      const rule = FLAG_RULES[key]!;
      expect(rule.merge(4 as never, 6 as never)).toBe(6);
      expect(rule.merge(6 as never, 4 as never)).toBe(6);
    }
  });

  it('booleans: dismissed on either device is dismissed (never un-dismissed)', () => {
    for (const key of ['checklistDismissed', 'guestCardDismissed', 'sampleCardDismissed'] as const) {
      const rule = FLAG_RULES[key]!;
      expect(rule.merge(true as never, false as never)).toBe(true);
      expect(rule.merge(false as never, true as never)).toBe(true);
    }
  });

  it('lists: the union, sorted, capped to the newest', () => {
    expect(unionSorted([3, 1], [2, 3], 40)).toEqual([1, 2, 3]);
    const months = Array.from({ length: 30 }, (_, i) => `2025-${String((i % 12) + 1).padStart(2, '0')}`);
    expect(FLAG_RULES.summarySeen!.merge(months.slice(0, 5) as never, ['2026-09'] as never)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2026-09']);
    const many = Array.from({ length: 30 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`).filter((m) => Number(m.slice(5)) <= 12);
    expect(many.length).toBeLessThanOrEqual(24);
    // 24 is the cap: older months are dropped, the newest stay
    const wide = Array.from({ length: 30 }, (_, i) => `${2000 + i}-01`);
    const merged = FLAG_RULES.summarySeen!.merge(wide as never, [] as never) as string[];
    expect(merged).toHaveLength(24);
    expect(merged[23]).toBe('2029-01');
    expect(merged[0]).toBe('2006-01');
    // watched parts: cap 40
    expect(unionSorted(Array.from({ length: 50 }, (_, i) => i), [], 40)).toHaveLength(40);
  });

  it('id lists keep order while under the cap, and become canonical (sorted) over it', () => {
    expect(unionIds(['b', 'a'], ['c', 'a'], 60)).toEqual(['b', 'a', 'c']);
    const a = Array.from({ length: 40 }, (_, i) => `a${String(i).padStart(2, '0')}`);
    const b = Array.from({ length: 40 }, (_, i) => `b${String(i).padStart(2, '0')}`);
    const ab = unionIds(a, b, PREF_FLAG_LIST_MAX);
    const ba = unionIds(b, a, PREF_FLAG_LIST_MAX);
    expect(ab).toHaveLength(60);
    expect(ab).toEqual(ba);
    expect(sameSet(['x', 'y'], ['y', 'x'])).toBe(true);
    expect(sameSet(['x'], ['x', 'y'])).toBe(false);
  });

  it('Drive offers: each field the larger, a time never lost for a null', () => {
    const a = { dismissals: 2, lastDismissedAt: 100, welcomeAt: null, mirrorAt: null };
    const b = { dismissals: 1, lastDismissedAt: 300, welcomeAt: 50, mirrorAt: null };
    expect(mergeDriveOffer(a, b)).toEqual({ dismissals: 2, lastDismissedAt: 300, welcomeAt: 50, mirrorAt: null });
    expect(mergeDriveOffer(b, a)).toEqual(mergeDriveOffer(a, b));
  });

  it('gifts: union of ids, later time', () => {
    expect(mergeGifts({ ids: ['g1', 'g2'], at: 5 }, { ids: ['g2', 'g3'], at: 9 })).toEqual({ ids: ['g1', 'g2', 'g3'], at: 9 });
  });

  it('levels: the higher one in the natural order; invite day: the later', () => {
    expect(higherLevel('silver', 'bronze')).toBe('silver');
    expect(higherLevel('bronze', 'gold')).toBe('gold');
    expect(higherLevel('diamond', 'platinum')).toBe('diamond');
    expect(higherLevel('weird', 'bronze')).toBe('bronze');
    expect(higherLevel('aaa', 'bbb')).toBe(higherLevel('bbb', 'aaa'));
    expect(FLAG_RULES.inviteNudgeDay!.merge('2026-10-02' as never, '2026-10-09' as never)).toBe('2026-10-09');
  });

  it('every rule is commutative and idempotent on sample values', () => {
    const samples: Record<string, [unknown, unknown]> = {
      seenStoryVersion: [3, 6],
      seenTeamScenes: [5, 2],
      watchedParts: [[1, 3], [2]],
      guidesSeen: [['diagnose'], ['photos', 'diagnose']],
      checklistDismissed: [true, true],
      summarySeen: [['2026-08'], ['2026-09', '2026-08']],
      pushCardDismissedAt: [10, 20],
      driveOffer: [{ dismissals: 1, lastDismissedAt: 5, welcomeAt: null, mirrorAt: 7 }, { dismissals: 3, lastDismissedAt: null, welcomeAt: 2, mirrorAt: null }],
      driveProtectDismissedAt: [1, 2],
      giftsSeen: [{ ids: ['a'], at: 3 }, { ids: ['b', 'a'], at: 1 }],
      medalSeen: [10, 25],
      shareMedalSeen: [1, 3],
      levelSeen: ['gold', 'silver'],
      inviteNudgeDay: ['2026-10-01', '2026-10-05'],
      exportInviteHiddenUntil: [1000, 2000],
      fifthExportCardAt: [1000, 2000],
      guestCardDismissed: [false, true],
      sampleCardDismissed: [false, true],
      billingNotified: [['n1', 'n2'], ['n2', 'n3']],
      teamSeen: [{ c1: 5, c2: 9 }, { c2: 4, c3: 1 }],
    };
    for (const [key, [a, b]] of Object.entries(samples)) {
      const rule = FLAG_RULES[key as keyof typeof FLAG_RULES]!;
      const ab = rule.merge(a as never, b as never);
      const ba = rule.merge(b as never, a as never);
      expect(rule.same(ab as never, ba as never), key).toBe(true);
      expect(rule.same(rule.merge(ab as never, ab as never) as never, ab as never), key).toBe(true);
      expect(rule.same(rule.merge(ab as never, a as never) as never, ab as never), key).toBe(true);
      // the result is always valid for its own schema
      expect((prefValueSchema(key as 'teamSeen') as { safeParse: (v: unknown) => { success: boolean } }).safeParse(ab).success, key).toBe(true);
    }
  });
});

describe('team seen map', () => {
  it('per case the later moment; the newest 60 cases kept; a stable order', () => {
    expect(mergeTeamSeen({ c1: 5, c2: 9 }, { c2: 4, c3: 1 })).toEqual({ c1: 5, c2: 9, c3: 1 });
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`case${String(i).padStart(2, '0')}`, 1000 + i]));
    const capped = capTeamSeen(many);
    expect(Object.keys(capped)).toHaveLength(PREF_TEAM_SEEN_MAX);
    expect(capped['case79']).toBe(1079);
    expect(capped['case19']).toBeUndefined();
    expect(capped['case20']).toBe(1020);
    expect(JSON.stringify(mergeTeamSeen(many, {}))).toBe(JSON.stringify(mergeTeamSeen({}, many)));
    expect(prefValueSchema('teamSeen').safeParse(capped).success).toBe(true);
  });
});

describe('reading what a screen stored', () => {
  it('turns every stored shape into the preference value, or nothing for the empty state', () => {
    expect(flagFromStored('seenStoryVersion', 6)).toBe(6);
    expect(flagFromStored('seenStoryVersion', 0)).toBeUndefined();
    expect(flagFromStored('seenStoryVersion', 'six')).toBeUndefined();
    expect(flagFromStored('checklistDismissed', true)).toBe(true);
    expect(flagFromStored('checklistDismissed', false)).toBeUndefined();
    // the phone card once stored `true`: unreadable as a time, so it says nothing
    expect(flagFromStored('pushCardDismissedAt', true)).toBeUndefined();
    expect(flagFromStored('pushCardDismissedAt', 1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(flagFromStored('watchedParts', [2, 1, 2, 'x', 99])).toEqual([1, 2]);
    expect(flagFromStored('watchedParts', [])).toBeUndefined();
    expect(flagFromStored('guidesSeen', ['plan', 'Bad Id', 'diagnose', 'plan', 5])).toEqual(['diagnose', 'plan']);
    expect(flagFromStored('guidesSeen', [])).toBeUndefined();
    expect(flagFromStored('summarySeen', ['2026-09', 'nope'])).toEqual(['2026-09']);
    expect(flagFromStored('driveOffer', { dismissals: 0, lastDismissedAt: null, welcomeAt: null, mirrorAt: null })).toBeUndefined();
    expect(flagFromStored('driveOffer', { dismissals: 2, lastDismissedAt: 5, junk: 1 })).toEqual({ dismissals: 2, lastDismissedAt: 5, welcomeAt: null, mirrorAt: null });
    expect(flagFromStored('giftsSeen', { ids: ['a', 'bad id'], at: 12 })).toEqual({ ids: ['a'], at: 12 });
    expect(flagFromStored('giftsSeen', { ids: 'x', at: 1 })).toBeUndefined();
    expect(flagFromStored('levelSeen', 'silver')).toBe('silver');
    expect(flagFromStored('levelSeen', 'Silver Level')).toBeUndefined();
    expect(flagFromStored('inviteNudgeDay', '2026-10-02')).toBe('2026-10-02');
    expect(flagFromStored('inviteNudgeDay', 'yesterday')).toBeUndefined();
    expect(flagFromStored('teamSeen', { c1: 5, 'bad id': 3, c2: -1 })).toEqual({ c1: 5 });
    expect(flagFromStored('almostSeen', 'Gold')).toBe('Gold');
    expect(flagFromStored('almostSeen', '')).toBeUndefined();
  });

  it('knows which stored row belongs to which memory', () => {
    expect(flagOfKvKey('hero.levelSeen')).toBe('levelSeen');
    expect(flagOfKvKey('team.seen.abc')).toBe('teamSeen');
    expect(flagOfKvKey('team.guestCard.dismissed')).toBe('guestCardDismissed');
    expect(flagOfKvKey('sample.card.dismissed')).toBe('sampleCardDismissed');
    expect(flagOfKvKey('push.enabled')).toBeUndefined();
    expect(flagOfKvKey('hero.rewardsOpen')).toBeUndefined();
    expect(flagOfKvKey('cc.rail')).toBeUndefined();
    expect(FLAG_PREF_KEYS).toHaveLength(22);
    expect(flagOfKvKey('hero.shareMedalSeen')).toBe('shareMedalSeen');
    expect(flagOfKvKey('guide.seen')).toBe('guidesSeen');
  });

  it('a stored copy from a backup merges into the device\'s (and a smaller one changes nothing)', () => {
    expect(mergeStoredFlag('howItWorks.seenStoryVersion', 4, 6)).toEqual({ value: 6 });
    expect(mergeStoredFlag('howItWorks.seenStoryVersion', 6, 4)).toBeUndefined();
    expect(mergeStoredFlag('howItWorks.watchedParts', [1], [2])).toEqual({ value: [1, 2] });
    expect(mergeStoredFlag('hero.unknown', 1, 2)).toBeUndefined();
  });
});

describe('planPull / settle with a memory', () => {
  const NOW = 1_000_000;
  it('the account has more: the device takes the merge and stays clean', () => {
    const plan = planPull({ medalSeen: 3 }, emptyMeta(), { medalSeen: { value: 10, at: 500 } }, NOW);
    expect(plan.adopt.medalSeen).toBe(10);
    expect(plan.push).toEqual([]);
    expect(plan.meta.keys.medalSeen).toEqual({ at: 500 });
  });
  it('the device has more: nothing is replaced, the merge is sent back', () => {
    const plan = planPull({ medalSeen: 30 }, emptyMeta(), { medalSeen: { value: 10, at: 500 } }, NOW);
    expect(plan.adopt.medalSeen).toBeUndefined();
    expect(plan.push).toEqual(['medalSeen']);
  });
  it('each has something: the device adopts the union AND sends it', () => {
    const plan = planPull({ watchedParts: [1] }, emptyMeta(), { watchedParts: { value: [2], at: 500 } }, NOW);
    expect(plan.adopt.watchedParts).toEqual([1, 2]);
    expect(plan.push).toEqual(['watchedParts']);
  });
  it('a dismissal is never undone by an older account value', () => {
    const plan = planPull({ checklistDismissed: true }, emptyMeta(), { checklistDismissed: { value: false, at: 9_999 } }, NOW);
    expect(plan.adopt.checklistDismissed).toBeUndefined();
    expect(plan.push).toEqual(['checklistDismissed']);
  });
  it('a fresh device with nothing set neither sends nor loses anything', () => {
    const plan = planPull({}, emptyMeta(), {}, NOW);
    expect(plan.push.filter((k) => FLAG_PREF_KEYS.includes(k as never))).toEqual([]);
  });
  it('a push that lost a race keeps both: the answer is merged with what was sent', () => {
    const meta = { ...emptyMeta(), keys: { watchedParts: { at: 0, dirtySince: 7 } } };
    const out = settle(meta, [{ key: 'watchedParts', value: [1, 3] }], { watchedParts: 7 }, { watchedParts: { value: [2], at: 800 } });
    expect(out.adopt.watchedParts).toEqual([1, 2, 3]);
    // the account holds only [2]: ours is still to be sent
    expect(out.meta.keys.watchedParts).toEqual({ at: 800, dirtySince: 7 });
    const done = settle(meta, [{ key: 'watchedParts', value: [1, 3] }], { watchedParts: 7 }, { watchedParts: { value: [1, 3], at: 900 } });
    expect(done.meta.keys.watchedParts).toEqual({ at: 900 });
    expect(done.adopt.watchedParts).toBeUndefined();
  });
  it('samePref no longer cares about the order of object keys', () => {
    expect(samePref({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(samePref([1, 2], [2, 1])).toBe(false);
  });
});
