import { beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, openUserDb } from '@/storage/db';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { isSample, isSampleId, realCases } from './flag';

describe('the sample mark', () => {
  it('is an object on the case and nothing else (tolerant)', () => {
    expect(isSample({ sample: { v: 1, at: 1, story: 'ortho' } })).toBe(true);
    for (const bad of [undefined, null, false, true, 0, 1, 'sample', [], [1]]) expect(isSample({ sample: bad }), String(bad)).toBe(false);
    expect(isSample(null)).toBe(false);
    expect(isSample(undefined)).toBe(false);
    expect(isSample({})).toBe(false);
  });

  it('realCases leaves the sample out, in order', () => {
    const list = [{ id: 'a' }, { id: 'b', sample: { v: 1 } }, { id: 'c' }];
    expect(realCases(list).map((x) => x.id)).toEqual(['a', 'c']);
  });

  describe('by id', () => {
    beforeEach(async () => {
      await openUserDb('sample-flag-test');
      await db.cases.clear();
      return () => closeUserDb();
    });
    it('reads the saved copy and never throws', async () => {
      const a = blankCase(BUILT_IN_SPECIALTIES.ortho!);
      const b = { ...blankCase(BUILT_IN_SPECIALTIES.ortho!), sample: { v: 1 as const, at: 1, story: 'ortho' } };
      await db.cases.bulkPut([a, b]);
      expect(await isSampleId(a.id)).toBe(false);
      expect(await isSampleId(b.id)).toBe(true);
      expect(await isSampleId('nope')).toBe(false);
    });
  });
});
