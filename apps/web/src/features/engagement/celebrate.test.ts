import { describe, expect, it } from 'vitest';
import type { LevelInfo } from '@casecapture/shared';
import { burstPlan, exportMoment, markLevelCelebrated } from './celebrate';
import { levelProgress } from './levels';

describe('exportMoment', () => {
  it('celebrates the first export and the 10 / 25 / 50 / 100 / 250 / 500 / 1000 milestones, only for a newly exported case', () => {
    expect(exportMoment(true, 1)).toBe('first');
    expect(exportMoment(true, 2)).toBeNull();
    expect(exportMoment(true, 10)).toBe(10);
    expect(exportMoment(true, 25)).toBe(25);
    expect(exportMoment(true, 50)).toBe(50);
    expect(exportMoment(true, 100)).toBe(100);
    expect(exportMoment(true, 250)).toBe(250);
    expect(exportMoment(true, 500)).toBe(500);
    expect(exportMoment(true, 1000)).toBe(1000);
    expect(exportMoment(true, 251)).toBeNull();
    expect(exportMoment(true, 11)).toBeNull();
    expect(exportMoment(false, 10)).toBeNull();
    expect(exportMoment(false, 1)).toBeNull();
  });
});

describe('burstPlan', () => {
  it('uses reward amber for credits and levels, brand colours otherwise, and a bigger burst for a level', () => {
    expect(burstPlan('credits').colors).toContain('#f59e0b');
    expect(burstPlan('firstExport').colors).not.toContain('#f59e0b');
    expect(burstPlan('level').particleCount).toBeGreaterThan(burstPlan('credits').particleCount);
  });
});

describe('markLevelCelebrated', () => {
  it('is true once per level', () => {
    expect(markLevelCelebrated('silver')).toBe(true);
    expect(markLevelCelebrated('silver')).toBe(false);
    expect(markLevelCelebrated('gold')).toBe(true);
  });
});

const silver: LevelInfo = {
  id: 'silver',
  name: { en: 'Silver', ar: 'فضي' },
  cases: 92,
  next: { id: 'gold', name: { en: 'Gold', ar: 'ذهبي' }, minCases: 100, giftCredits: 5 },
};

describe('levelProgress', () => {
  it('says how many more cases to the next level, in the reader language', () => {
    expect(levelProgress(silver, 'en')).toEqual({ id: 'silver', name: 'Silver', cases: 92, next: { id: 'gold', name: 'Gold', remaining: 8, giftCredits: 5 }, pct: 92 });
    expect(levelProgress(silver, 'ar').next?.name).toBe('ذهبي');
  });
  it('is full at the top level', () => {
    expect(levelProgress({ ...silver, id: 'gold', next: null }, 'en')).toMatchObject({ next: null, pct: 100 });
  });
});
