// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc, validateContent } from '@casecapture/shared';
import { updateSpecialty } from './docOps';
import { checkCategoryId, nextCategoryId, removeCategory, renameCategoryId, shotsUsing, toggleWidget, unknownWidgets } from './photoOps';

const doc = defaultContentDoc();
const sp = doc.specialties.items.ortho!;

describe('category ids', () => {
  it('accepts a good id and refuses bad, reserved and repeated ones', () => {
    const cats = sp.photoCats;
    expect(checkCategoryId(cats, 0, cats[0]!.id)).toBeNull(); // its own id is fine
    expect(checkCategoryId(cats, 0, 'New-1')).toBe('invalid');
    expect(checkCategoryId(cats, 0, '')).toBe('invalid');
    expect(checkCategoryId(cats, 0, 'profile')).toBe('reserved');
    expect(checkCategoryId(cats, 0, 'unused')).toBe('reserved');
    expect(checkCategoryId(cats, 0, cats[1]!.id)).toBe('duplicate');
    expect(checkCategoryId(cats, 0, cats[1]!.id.toUpperCase())).toBe('invalid');
  });
  it('a new id is never one that is taken', () => {
    const id = nextCategoryId(sp.photoCats);
    expect(sp.photoCats.some((c) => c.id === id)).toBe(false);
    expect(checkCategoryId(sp.photoCats, sp.photoCats.length, id)).toBeNull();
  });
});

describe('renaming and removing a category', () => {
  const withShots = updateSpecialty(doc, 'ortho', (s) => ({
    ...s,
    shots: [
      { label: 'One', cat: s.photoCats[0]!.id, icon: 'face-front' as const },
      { label: 'Two', cat: s.photoCats[1]!.id, icon: 'tooth' as const },
    ],
  })).specialties.items.ortho!;

  it('shots follow a renamed category, and the result is still valid', () => {
    const next = renameCategoryId(withShots, 0, 'extra');
    expect(next.photoCats[0]!.id).toBe('extra');
    expect(next.shots[0]!.cat).toBe('extra');
    expect(next.shots[1]!.cat).toBe(withShots.photoCats[1]!.id);
    expect(validateContent(updateSpecialty(doc, 'ortho', () => next))).toEqual([]);
  });
  it('removing a category removes its shots', () => {
    const id = withShots.photoCats[0]!.id;
    expect(shotsUsing(withShots.shots, id)).toBe(1);
    const next = removeCategory(withShots, 0);
    expect(next.photoCats.some((c) => c.id === id)).toBe(false);
    expect(next.shots.map((s) => s.label)).toEqual(['Two']);
    expect(validateContent(updateSpecialty(doc, 'ortho', () => next))).toEqual([]);
  });
  it('renaming to the same id or an unknown index changes nothing', () => {
    expect(renameCategoryId(withShots, 0, withShots.photoCats[0]!.id)).toBe(withShots);
    expect(renameCategoryId(withShots, 99, 'x')).toBe(withShots);
    expect(removeCategory(withShots, 99)).toBe(withShots);
  });
});

describe('widgets', () => {
  it('ticking adds last, unticking removes, order of the rest is kept', () => {
    expect(toggleWidget(['teeth', 'canals'], 'shade', true)).toEqual(['teeth', 'canals', 'shade']);
    expect(toggleWidget(['teeth', 'canals'], 'teeth', true)).toEqual(['teeth', 'canals']);
    expect(toggleWidget(['teeth', 'canals', 'shade'], 'canals', false)).toEqual(['teeth', 'shade']);
  });
  it('finds ids the app does not know', () => {
    expect(unknownWidgets(['teeth', 'holoScan'])).toEqual(['holoScan']);
  });
});
