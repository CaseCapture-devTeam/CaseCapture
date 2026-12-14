import { describe, expect, it } from 'vitest';
import { editedOf, setEditedAt, type EditClock } from './edited';

describe('editedOf / setEditedAt', () => {
  it('a case without the pair was edited at its own time (every case made before this existed)', () => {
    expect(editedOf({ updatedAt: 500 })).toBe(500);
  });

  it('the pair counts while it belongs to the latest save', () => {
    const c: EditClock = { updatedAt: 900 };
    setEditedAt(c, 400);
    expect(c).toEqual({ updatedAt: 900, editedAt: 400, autoAt: 900 });
    expect(editedOf(c)).toBe(400);
  });

  it('any other write moves updatedAt and makes the pair stale: the case counts as edited then (the safe default)', () => {
    const c: EditClock = { updatedAt: 900, editedAt: 400, autoAt: 900 };
    c.updatedAt = 1200; // a writer that knows nothing about the pair
    expect(editedOf(c)).toBe(1200);
  });

  it('nothing to remember when the last edit is the save itself', () => {
    const c: EditClock = { updatedAt: 900, editedAt: 400, autoAt: 900 };
    setEditedAt(c, 900);
    expect(c).toEqual({ updatedAt: 900 });
    setEditedAt(c, 5000);
    expect(c).toEqual({ updatedAt: 900 });
  });

  it('a damaged pair (an edit after the save) is ignored', () => {
    expect(editedOf({ updatedAt: 900, editedAt: 950, autoAt: 900 })).toBe(900);
    expect(editedOf({ updatedAt: 900, editedAt: Number.NaN, autoAt: 900 })).toBe(900);
  });
});
