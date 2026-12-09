import { describe, expect, it } from 'vitest';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES, deckPhotoCats, photoCategoriesFor, resolveKind, type Specialty } from './catalog';

const ids = (sp: Specialty) => photoCategoriesFor(sp).map((c) => c.id);
const withCats = (photoCats: Specialty['photoCats']): Specialty => ({ ...BUILT_IN_SPECIALTIES.general!, photoCats });

describe('the photo categories of a specialty', () => {
  it('list the diagnosis photos and then the step photos right before the final category, after the during one', () => {
    for (const id of BUILT_IN_ORDER) {
      const sp = BUILT_IN_SPECIALTIES[id]!;
      const list = photoCategoriesFor(sp);
      const at = list.findIndex((c) => c.id === 'steps');
      expect(list[0]!.id, id).toBe('profile');
      expect(list.at(-1)!.id, id).toBe('unused');
      if (sp.photoCats.some((c) => c.kind === 'final')) expect(list[at + 1]!.kind, id).toBe('final');
      else expect(list[at + 1]!.id, id).toBe('unused');
      const during = list.findIndex((c) => c.kind === 'during');
      if (during >= 0) expect(during, id).toBeLessThan(at);
      // the diagnosis photos sit right before the step photos (the diagnosis comes first), as a bucket of their own
      expect(list[at - 1], id).toEqual({ id: 'diagnosis', label: 'Diagnosis photos', kind: 'diagnosis' });
      // nothing is lost or doubled: the specialty's own categories, in their own order, plus the fixed ones (the scans right after the first intraoral category)
      expect(list.filter((c) => !['profile', 'diagnosis', 'steps', 'unused', 'scan'].includes(c.id)).map((c) => c.id), id).toEqual(sp.photoCats.map((c) => c.id));
      const intra = list.findIndex((c) => c.kind === 'intra');
      if (intra >= 0) expect(list[intra + 1]!.id, id).toBe('scan');
    }
  });

  it('the diagnosis bucket is never what an automatic sort falls back on', () => {
    const cats = photoCategoriesFor(withCats([]));
    expect(resolveKind(cats, 'intra')).toBe('unused');
    expect(cats.find((c) => c.id === 'diagnosis')!.kind).toBe('diagnosis');
  });

  it('a cosmetic case reads Before, the step photos, After', () => {
    const list = photoCategoriesFor(BUILT_IN_SPECIALTIES.cosmetic!);
    const labels = list.map((c) => c.label);
    expect(labels.indexOf('Before')).toBeLessThan(labels.indexOf('Treatment-step photos'));
    expect(labels.indexOf('Treatment-step photos')).toBe(labels.indexOf('After') - 1);
  });

  it("a dentist's own template without a final category keeps the step photos before Don't use", () => {
    expect(ids(withCats([{ id: 'a', label: 'A', kind: 'intra' }, { id: 'd', label: 'D', kind: 'during' }]))).toEqual(['profile', 'a', 'scan', 'd', 'diagnosis', 'steps', 'unused']);
    expect(ids(withCats([]))).toEqual(['profile', 'diagnosis', 'steps', 'unused']);
  });

  it("a dentist's own template with several finals, or other categories after the final one, still works", () => {
    const sp = withCats([
      { id: 'a', label: 'A', kind: 'intra' },
      { id: 'f1', label: 'F1', kind: 'final' },
      { id: 'f2', label: 'F2', kind: 'final' },
      { id: 'x', label: 'X', kind: 'rad' },
    ]);
    expect(ids(sp)).toEqual(['profile', 'a', 'scan', 'diagnosis', 'steps', 'f1', 'f2', 'x', 'unused']);
    expect(resolveKind(photoCategoriesFor(sp), 'final')).toBe('f1');
    expect(resolveKind(photoCategoriesFor(sp), 'rad')).toBe('x');
    // the diagnosis bucket is an ordinary gallery category in the files for now (the step bucket is not: it has its own gallery)
    expect(deckPhotoCats(photoCategoriesFor(sp)).map((c) => c.id)).toEqual(['a', 'scan', 'diagnosis', 'x']);
  });

  it('the kinds still resolve to the same category in every built-in specialty', () => {
    for (const id of BUILT_IN_ORDER) {
      const cats = photoCategoriesFor(BUILT_IN_SPECIALTIES[id]!);
      for (const kind of ['during', 'final', 'face', 'intra']) {
        expect(resolveKind(cats, kind), `${id} ${kind}`).toBe(resolveKind([...cats].filter((c) => c.id !== 'steps' && c.id !== 'diagnosis'), kind));
      }
    }
  });
});
