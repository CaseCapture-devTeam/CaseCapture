// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc, diffContent, validateContent } from '@casecapture/shared';
import {
  addSpecialty,
  buildNewSpecialty,
  checkSpecialtyId,
  countChips,
  diffLines,
  enabledCount,
  isLastEnabled,
  moveSpecialty,
  orderedSpecialties,
  removeSpecialty,
  slugify,
  updateSpecialty,
} from './docOps';

describe('specialty list edits', () => {
  it('moves a specialty one step and keeps the document valid', () => {
    const doc = defaultContentDoc();
    const [a, b] = doc.specialties.order;
    const moved = moveSpecialty(doc, b!, -1);
    expect(moved.specialties.order.slice(0, 2)).toEqual([b, a]);
    expect(validateContent(moved)).toEqual([]);
    expect(doc.specialties.order[0]).toBe(a); // the input is untouched
  });
  it('the first cannot move earlier, the last cannot move later', () => {
    const doc = defaultContentDoc();
    const order = doc.specialties.order;
    expect(moveSpecialty(doc, order[0]!, -1).specialties.order).toEqual(order);
    expect(moveSpecialty(doc, order[order.length - 1]!, 1).specialties.order).toEqual(order);
  });
  it('adds a new specialty last, switched off, and the document stays valid', () => {
    const doc = defaultContentDoc();
    const next = addSpecialty(doc, buildNewSpecialty('cleft', 'Cleft care', 'رعاية الشفة الأرنبية'));
    expect(next.specialties.order.at(-1)).toBe('cleft');
    expect(next.specialties.items.cleft).toMatchObject({ enabled: false, builtIn: false, name: { en: 'Cleft care', ar: 'رعاية الشفة الأرنبية' } });
    expect(validateContent(next)).toEqual([]);
  });
  it('an id that exists is not added twice', () => {
    const doc = defaultContentDoc();
    expect(addSpecialty(doc, buildNewSpecialty('ortho', 'x', 'y'))).toBe(doc);
  });
  it('deletes only specialties the owner added', () => {
    const doc = addSpecialty(defaultContentDoc(), buildNewSpecialty('cleft', 'Cleft', 'شق'));
    expect(removeSpecialty(doc, 'ortho')).toBe(doc);
    const gone = removeSpecialty(doc, 'cleft');
    expect('cleft' in gone.specialties.items).toBe(false);
    expect(gone.specialties.order).not.toContain('cleft');
    expect(validateContent(gone)).toEqual([]);
  });
  it('forgotten specialties still show, after the ordered ones', () => {
    const doc = defaultContentDoc();
    const broken = { ...doc, specialties: { ...doc.specialties, order: doc.specialties.order.filter((id) => id !== 'ortho') } };
    expect(orderedSpecialties(broken).at(-1)!.id).toBe('ortho');
    // a move repairs the order
    expect(moveSpecialty(broken, 'endo', 1).specialties.order).toContain('ortho');
  });
  it('knows the last enabled specialty', () => {
    let doc = defaultContentDoc();
    expect(isLastEnabled(doc, 'ortho')).toBe(false);
    for (const id of doc.specialties.order.slice(1)) doc = updateSpecialty(doc, id, (s) => ({ ...s, enabled: false }));
    expect(enabledCount(doc)).toBe(1);
    expect(isLastEnabled(doc, doc.specialties.order[0]!)).toBe(true);
    // turning the last one off is exactly what the checker refuses
    const off = updateSpecialty(doc, doc.specialties.order[0]!, (s) => ({ ...s, enabled: false }));
    expect(validateContent(off).map((i) => i.code)).toContain('no_enabled_specialty');
  });
  it('updateSpecialty leaves the document alone for an unknown id or no change', () => {
    const doc = defaultContentDoc();
    expect(updateSpecialty(doc, 'nope', (s) => ({ ...s }))).toBe(doc);
    expect(updateSpecialty(doc, 'ortho', (s) => s)).toBe(doc);
  });
});

describe('new specialty id', () => {
  it('suggests an id from the English name', () => {
    expect(slugify('Cleft & Craniofacial')).toBe('cleft-craniofacial');
    expect(slugify('  Oral   Medicine ')).toBe('oral-medicine');
    expect(slugify('3D printing')).toBe('s-3d-printing');
    expect(slugify('تقويم')).toBe('');
  });
  it('checks the id against the rules and against existing ones', () => {
    const doc = defaultContentDoc();
    expect(checkSpecialtyId(doc, 'cleft')).toBeNull();
    expect(checkSpecialtyId(doc, 'Cleft')).toBe('invalid');
    expect(checkSpecialtyId(doc, 'a')).toBe('invalid');
    expect(checkSpecialtyId(doc, 'ortho')).toBe('taken');
  });
});

describe('summaries', () => {
  it('counts every suggestion chip', () => {
    const sp = { ...defaultContentDoc().specialties.items.ortho! };
    const expected =
      sp.problem.reduce((n, c) => n + c.presets.length, 0) +
      sp.steps.reduce((n, c) => n + c.presets.length, 0) +
      sp.plan.reduce((n, r) => n + r.presets.length + r.why.length, 0) +
      sp.findings.length +
      sp.cc.length;
    expect(countChips(sp)).toBe(expected);
    expect(expected).toBeGreaterThan(0);
  });
  it('lists only what changed', () => {
    const before = defaultContentDoc();
    expect(diffLines(diffContent(before, before))).toEqual([]);
    let after = updateSpecialty(before, 'ortho', (s) => ({ ...s, cc: [...s.cc, 'A new complaint'] }));
    after = moveSpecialty(after, 'endo', -1);
    after = addSpecialty(after, buildNewSpecialty('cleft', 'Cleft', 'شق'));
    const lines = diffLines(diffContent(before, after));
    expect(lines.map((l) => l.kind)).toEqual(['added', 'changed', 'order']);
    expect(lines[0]!.ids).toEqual(['cleft']);
    expect(lines[1]!.ids).toEqual(['ortho']);
  });
});

describe('diffLines: the tooth chart', () => {
  it('says so when the published tooth-chart options changed', () => {
    const before = defaultContentDoc();
    const after = { ...before, toothOptions: { v: 1 as const, findings: [], plan: [], firstBySpecialty: {} } };
    expect(diffLines(diffContent(before, after)).map((l) => l.kind)).toEqual(['toothChart']);
  });
});
