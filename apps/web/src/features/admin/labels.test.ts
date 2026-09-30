// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { defaultContentDoc } from '@casecapture/shared';
import { caseTypeLabel, specialtyIds, specialtyLabel } from './labels';

describe('specialty labels', () => {
  it('use the built-in names when nothing is published', () => {
    expect(specialtyLabel('ortho', 'en')).toBe('Orthodontics');
    expect(specialtyLabel('ortho', 'ar')).not.toBe('ortho');
    expect(specialtyLabel(null, 'en')).toBe('—');
    expect(specialtyLabel('made-up', 'en')).toBe('made-up');
  });
  it('prefer the published content: renamed and newly added specialties', () => {
    const doc = defaultContentDoc();
    doc.specialties.items.ortho = { ...doc.specialties.items.ortho!, name: { en: 'Braces', ar: 'تقويم جديد' }, caseTypes: ['First type', 'Second type'] };
    doc.specialties.items.cleft = { ...doc.specialties.items.ortho!, id: 'cleft', builtIn: false, name: { en: 'Cleft care', ar: '' } };
    doc.specialties.order.push('cleft');
    expect(specialtyLabel('ortho', 'en', doc)).toBe('Braces');
    expect(specialtyLabel('ortho', 'ar', doc)).toBe('تقويم جديد');
    expect(specialtyLabel('cleft', 'ar', doc)).toBe('Cleft care'); // no Arabic name: falls back to English
    expect(caseTypeLabel('ortho', 1, doc)).toBe('Second type');
    expect(caseTypeLabel('cleft', 0, doc)).toBe('First type');
  });
  it('fall back to the built-ins for a specialty the document does not have', () => {
    const doc = defaultContentDoc();
    delete doc.specialties.items.endo;
    doc.specialties.order = doc.specialties.order.filter((id) => id !== 'endo');
    expect(specialtyLabel('endo', 'en', doc)).toBe('Endodontics');
    expect(caseTypeLabel('endo', 0, doc)).toBeTruthy();
    expect(caseTypeLabel('endo', 999, doc)).toBeNull();
    expect(caseTypeLabel('ortho', null, doc)).toBeNull();
  });
  it('list ids in the published order, then any the order forgot', () => {
    expect(specialtyIds(null)[0]).toBe('ortho');
    const doc = defaultContentDoc();
    doc.specialties.order = ['endo', ...doc.specialties.order.filter((id) => id !== 'endo' && id !== 'ortho')];
    const ids = specialtyIds(doc);
    expect(ids[0]).toBe('endo');
    expect(ids.at(-1)).toBe('ortho');
    expect(new Set(ids).size).toBe(ids.length);
  });
});
