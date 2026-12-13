// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fitMarks } from './photoMarks';

describe('fitMarks', () => {
  it('shows every mark that fits on two lines', () => {
    expect(fitMarks([])).toEqual({ shown: [], more: 0 });
    expect(fitMarks(['Cover'])).toEqual({ shown: ['Cover'], more: 0 });
    expect(fitMarks(['Before', 'After'])).toEqual({ shown: ['Before', 'After'], more: 0 });
    expect(fitMarks(['Beside name', 'Before'])).toEqual({ shown: ['Beside name', 'Before'], more: 0 });
  });

  it('keeps the first marks and counts the rest', () => {
    const r = fitMarks(['Cover', 'Beside name', 'Before', 'After', 'Before/after', 'Edited']);
    expect(r.shown.length).toBeGreaterThanOrEqual(1);
    expect(r.shown.length).toBeLessThan(6);
    expect(r.shown).toEqual(['Cover', 'Beside name', 'Before', 'After', 'Before/after', 'Edited'].slice(0, r.shown.length));
    expect(r.more).toBe(6 - r.shown.length);
  });

  it('always shows at least one mark, however long', () => {
    expect(fitMarks(['A very long mark that cannot fit at all', 'Another very long mark here', 'Before'])).toEqual({ shown: ['A very long mark that cannot fit at all'], more: 2 });
    expect(fitMarks(['A very long mark that cannot fit at all'])).toEqual({ shown: ['A very long mark that cannot fit at all'], more: 0 });
  });
});
