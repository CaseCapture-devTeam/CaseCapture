import { describe, expect, it } from 'vitest';
import { defaultContentDoc, newSpecialtyContent, type ContentDoc } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { listSpecialties, resolveSpecialty, specialtyFromContent } from './merge';

const doc = (edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version: 1 };
};
const template = (id: string): Specialty => ({ ...BUILT_IN_SPECIALTIES.ortho!, id, name: 'My ortho', builtIn: false });

describe('with no published content (first run, offline)', () => {
  it('uses the built-in specialties, in the built-in order', () => {
    expect(listSpecialties(null, []).map((s) => s.id)).toEqual(BUILT_IN_ORDER);
    expect(resolveSpecialty('endo', null, [])).toBe(BUILT_IN_SPECIALTIES.endo);
  });

  it('an unknown id falls back to "general" so a case can always open', () => {
    expect(resolveSpecialty('gone', null, []).id).toBe('general');
  });
});

describe('with published content', () => {
  it('shows only enabled specialties, in the published order', () => {
    const d = doc((x) => {
      x.specialties.items.endo!.enabled = false;
      x.specialties.order = ['general', ...x.specialties.order.filter((i) => i !== 'general')];
    });
    const ids = listSpecialties(d, []).map((s) => s.id);
    expect(ids[0]).toBe('general');
    expect(ids).not.toContain('endo');
    expect(ids).toHaveLength(13);
  });

  it("uses the owner's edited content (names, chips, case types, photo categories, shots)", () => {
    const d = doc((x) => {
      const o = x.specialties.items.ortho!;
      o.name.en = 'Orthodontics Plus';
      o.caseTypes.push('Surgical case');
      o.problem[0]!.presets.push('A new chip');
      o.photoCats.push({ id: 'models', label: 'Study models', kind: 'rad' });
      o.shots.push({ label: 'Models', cat: 'models', icon: 'tooth' });
    });
    const sp = resolveSpecialty('ortho', d, []);
    expect(sp.name).toBe('Orthodontics Plus');
    expect(sp.caseTypes).toContain('Surgical case');
    expect(sp.problem[0]!.presets).toContain('A new chip');
    expect(sp.photoCats.at(-1)).toEqual({ id: 'models', label: 'Study models', kind: 'rad' });
    expect(sp.shots.at(-1)).toEqual({ label: 'Models', cat: 'models', icon: 'tooth' });
    // the built-in copy is not touched
    expect(BUILT_IN_SPECIALTIES.ortho!.name).toBe('Orthodontics');
  });

  it('a disabled specialty is hidden from the picker, but a case that already uses it still opens', () => {
    const d = doc((x) => {
      x.specialties.items.tmd!.enabled = false;
    });
    expect(listSpecialties(d, []).map((s) => s.id)).not.toContain('tmd');
    const sp = resolveSpecialty('tmd', d, []);
    expect(sp.id).toBe('tmd');
    expect(sp.name).toBe('TMD / Occlusion');
  });

  it('a specialty the owner removed from the document still opens from the built-in copy', () => {
    const d = doc((x) => {
      delete x.specialties.items.sleep;
      x.specialties.order = x.specialties.order.filter((i) => i !== 'sleep');
    });
    expect(listSpecialties(d, []).map((s) => s.id)).not.toContain('sleep');
    expect(resolveSpecialty('sleep', d, [])).toBe(BUILT_IN_SPECIALTIES.sleep);
  });

  it('a brand new specialty shows up once enabled, and its case can be opened', () => {
    const d = doc((x) => {
      x.specialties.items.cleft = {
        ...newSpecialtyContent('cleft'),
        enabled: true,
        name: { en: 'Cleft care', ar: 'رعاية الشفة المشقوقة' },
        icon: 'baby',
      };
      x.specialties.order.push('cleft');
    });
    const ids = listSpecialties(d, []).map((s) => s.id);
    expect(ids.at(-1)).toBe('cleft');
    expect(resolveSpecialty('cleft', d, [])).toMatchObject({
      id: 'cleft',
      name: 'Cleft care',
      nameAr: 'رعاية الشفة المشقوقة',
      icon: 'baby',
      builtIn: false,
    });
  });

  it('an id nobody has falls back to the "general" of the document', () => {
    const d = doc((x) => {
      x.specialties.items.general!.name.en = 'Anything';
    });
    expect(resolveSpecialty('gone', d, []).name).toBe('Anything');
  });

  it("the dentist's own templates stay on top: listed after the published ones, and found first by id", () => {
    const mine = template('ortho~mine');
    const d = doc();
    expect(listSpecialties(d, [mine]).at(-1)).toBe(mine);
    expect(resolveSpecialty('ortho~mine', d, [mine])).toBe(mine);
    // a template that reuses a published id wins for that dentist
    const clash = template('endo');
    expect(resolveSpecialty('endo', d, [clash])).toBe(clash);
  });

  it('converts each document item once (same object each time) and copies the lists', () => {
    const d = doc();
    const item = d.specialties.items.ortho!;
    const a = specialtyFromContent(item);
    expect(specialtyFromContent(item)).toBe(a);
    a.findings.push('x');
    expect(item.findings).not.toContain('x');
  });
});
