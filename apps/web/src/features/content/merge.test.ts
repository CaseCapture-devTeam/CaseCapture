import { describe, expect, it } from 'vitest';
import { defaultContentDoc, KNOWN_WIDGET_IDS, newSpecialtyContent, ORIGINAL_WIDGET_IDS, stampSeenWidgets, type ContentDoc } from '@casecapture/shared';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { effectiveDoc, listSpecialties, resolveSpecialty, specialtyFromContent, standardSpecialty, withCurrentChips } from './merge';

const doc = (edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
  const d = defaultContentDoc();
  edit(d);
  return { ...d, version: 1 };
};
const fullrehabItem = () => structuredClone(defaultContentDoc().specialties.items.fullrehab!);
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
    expect(ids).toHaveLength(BUILT_IN_ORDER.length - 1);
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

  it('a built-in specialty the document does not hold (the app gained it after the owner published) is offered from the built-in content, in its own place', () => {
    const d = doc((x) => {
      delete x.specialties.items.fullrehab;
      x.specialties.order = x.specialties.order.filter((i) => i !== 'fullrehab');
    });
    const ids = listSpecialties(d, []).map((s) => s.id);
    expect(ids).toEqual(BUILT_IN_ORDER);
    expect(ids.indexOf('fullrehab')).toBe(ids.indexOf('prostho') + 1);
    const sp = resolveSpecialty('fullrehab', d, []);
    expect(sp).toMatchObject({ id: 'fullrehab', name: BUILT_IN_SPECIALTIES.fullrehab!.name, nameAr: 'إعادة تأهيل الفم الكامل', builtIn: true });
    expect(sp.steps.map((c) => c.label)).toEqual(BUILT_IN_SPECIALTIES.fullrehab!.steps.map((c) => c.label));
    expect(standardSpecialty('fullrehab', d)!.plan.map((r) => r.label)).toEqual(BUILT_IN_SPECIALTIES.fullrehab!.plan.map((r) => r.label));
  });

  it('a document published before Full-mouth rehabilitation shows it for a new case and keeps the order and the switches of the owner', () => {
    const d = doc((x) => {
      delete x.specialties.items.fullrehab;
      x.specialties.order = ['general', ...x.specialties.order.filter((i) => i !== 'fullrehab' && i !== 'general')];
      x.specialties.items.endo!.enabled = false;
    });
    const ids = listSpecialties(d, []).map((s) => s.id);
    expect(ids[0]).toBe('general');
    expect(ids).toContain('fullrehab');
    expect(ids.indexOf('fullrehab')).toBe(ids.indexOf('prostho') + 1);
    expect(ids).not.toContain('endo');
    // switched off by the owner after it was rolled out: it is gone again
    const off = { ...d, specialties: { ...d.specialties, items: { ...d.specialties.items, fullrehab: { ...fullrehabItem(), enabled: false } }, order: [...d.specialties.order, 'fullrehab'] } };
    expect(listSpecialties(off, []).map((s) => s.id)).not.toContain('fullrehab');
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

describe('new tools reach devices with published content', () => {
  const original = new Set<string>(ORIGINAL_WIDGET_IDS);
  /** Published before the new tools existed: built-in specialties list only the original twelve; no record of seen tools. */
  const oldDoc = (edit: (d: ContentDoc) => void = () => undefined): ContentDoc => {
    const d = doc((x) => {
      for (const sp of Object.values(x.specialties.items)) sp.widgets = sp.widgets.filter((w) => original.has(w));
      edit(x);
    });
    return d;
  };
  const builtInTools = (id: string) => BUILT_IN_SPECIALTIES[id]!.widgets;
  const gainOf = (id: string) => builtInTools(id).filter((w) => !original.has(w));

  it('adds the built-in tools the document has never seen to each built-in specialty, after the owner’s own', () => {
    const d = oldDoc();
    const withGain = Object.keys(d.specialties.items).filter((id) => gainOf(id).length > 0);
    expect(withGain.length).toBeGreaterThan(0);
    for (const id of withGain) {
      const widgets = resolveSpecialty(id, d, []).widgets;
      expect(widgets).toEqual([...d.specialties.items[id]!.widgets, ...gainOf(id)]);
    }
    // the same for the list shown for a new case and for the standard version
    for (const sp of listSpecialties(d, [])) expect(sp.widgets).toEqual(resolveSpecialty(sp.id, d, []).widgets);
    expect(standardSpecialty('endo', d)!.widgets).toEqual(resolveSpecialty('endo', d, []).widgets);
  });

  it('a document that records the tools as seen (what a publish does) gets nothing added, and the owner’s removal sticks', () => {
    const d = oldDoc();
    const id = Object.keys(d.specialties.items).find((x) => gainOf(x).length > 0)!;
    // the owner switched the new tools on, removed one and published
    const rolled = effectiveDoc(d)!;
    const removed = gainOf(id)[0]!;
    const edited = stampSeenWidgets({ ...rolled, specialties: { ...rolled.specialties, items: { ...rolled.specialties.items, [id]: { ...rolled.specialties.items[id]!, widgets: rolled.specialties.items[id]!.widgets.filter((w) => w !== removed) } } } });
    expect(resolveSpecialty(id, edited, []).widgets).not.toContain(removed);
    expect(effectiveDoc(edited)).toBe(edited);
  });

  it('a document without the record has seen only the original twelve; with it, exactly what it lists', () => {
    const d = oldDoc();
    const id = Object.keys(d.specialties.items).find((x) => gainOf(x).length > 0)!;
    const tool = gainOf(id)[0]!;
    expect(resolveSpecialty(id, d, []).widgets).toContain(tool);
    // a record that lists this tool as seen (but the specialty lacks it) leaves it out
    const seenIt = { ...d, seenWidgets: [...ORIGINAL_WIDGET_IDS, tool] };
    expect(resolveSpecialty(id, seenIt, []).widgets).not.toContain(tool);
    // and one that has seen the whole catalogue adds nothing anywhere
    const all = { ...d, seenWidgets: [...KNOWN_WIDGET_IDS] };
    for (const key of Object.keys(all.specialties.items)) expect(resolveSpecialty(key, all, []).widgets).toEqual(all.specialties.items[key]!.widgets);
  });

  it('never touches the owner’s own (custom) specialties', () => {
    const d = oldDoc((x) => {
      x.specialties.items.mine = { ...newSpecialtyContent('mine'), enabled: true, widgets: ['teeth'] };
      x.specialties.order.push('mine');
    });
    expect(resolveSpecialty('mine', d, []).widgets).toEqual(['teeth']);
  });

  it('does not touch the dentist’s own templates, and still follows the standard tools for a copy of a standard specialty', () => {
    const d = oldDoc();
    const own = template('ortho~mine');
    expect(resolveSpecialty('ortho~mine', d, [own])).toBe(own);
    const copy = { ...BUILT_IN_SPECIALTIES.endo!, widgets: ['teeth'], baseVersion: 1 } as Specialty;
    expect(resolveSpecialty('endo', d, [copy]).widgets).toEqual(standardSpecialty('endo', d)!.widgets);
  });

  it('returns the same prepared document each time, and the published object is never changed', () => {
    const d = oldDoc();
    const before = JSON.stringify(d);
    expect(effectiveDoc(d)).toBe(effectiveDoc(d));
    expect(JSON.stringify(d)).toBe(before);
    expect(effectiveDoc(null)).toBeNull();
  });
});

describe('a renamed suggestion chip in published content and in templates', () => {
  const OLD = 'STOP-BANG ≥ 3';
  const NEW = 'OSA risk factors ≥ 3';

  it('shows the new wording once when the published document still holds the old one (or both)', () => {
    const d = doc((x) => {
      const col = x.specialties.items.sleep!.problem.find((c) => c.presets.includes(NEW))!;
      col.presets = col.presets.map((p) => (p === NEW ? OLD : p));
    });
    const presets = resolveSpecialty('sleep', d, []).problem.flatMap((c) => c.presets);
    expect(presets).toContain(NEW);
    expect(presets).not.toContain(OLD);
    const both = doc((x) => {
      const col = x.specialties.items.sleep!.problem.find((c) => c.presets.includes(NEW))!;
      col.presets = [OLD, ...col.presets];
    });
    expect(resolveSpecialty('sleep', both, []).problem.flatMap((c) => c.presets).filter((p) => p === NEW || p === OLD)).toEqual([NEW]);
  });

  it('shows a dentist’s saved template in the new wording without changing what is stored', () => {
    const base = BUILT_IN_SPECIALTIES.sleep!;
    const mine: Specialty = { ...base, id: 'sleep', builtIn: false, problem: base.problem.map((c) => ({ ...c, presets: c.presets.map((p) => (p === NEW ? OLD : p)) })) };
    const shown = resolveSpecialty('sleep', null, [mine]);
    expect(shown.problem.flatMap((c) => c.presets)).toContain(NEW);
    expect(shown.problem.flatMap((c) => c.presets)).not.toContain(OLD);
    expect(mine.problem.flatMap((c) => c.presets)).toContain(OLD); // stored copy untouched
    // a template with nothing renamed comes back as the very same object
    const plain = template('ortho~mine');
    expect(withCurrentChips(plain)).toBe(plain);
  });
});

describe('the neutral list of a problem column (a finding, not a problem)', () => {
  const soft = (sp: Specialty) => sp.problem.find((c) => c.label === 'Soft tissue')!;

  it('the built-in ortho Soft tissue column lists "Straight profile" and "Competent lips"', () => {
    expect(soft(BUILT_IN_SPECIALTIES.ortho!).neutral).toEqual(['Straight profile', 'Competent lips']);
    expect(soft(resolveSpecialty('ortho', doc(), [])).neutral).toEqual(['Straight profile', 'Competent lips']);
  });

  it('a published document with no neutral key on a built-in column gets the built-in list when read', () => {
    const d = doc((x) => {
      for (const c of x.specialties.items.ortho!.problem) delete c.neutral;
    });
    expect(soft(resolveSpecialty('ortho', d, [])).neutral).toEqual(['Straight profile', 'Competent lips']);
  });

  it('an explicit empty list is the owner\'s choice and stays empty', () => {
    const d = doc((x) => {
      x.specialties.items.ortho!.problem.find((c) => c.label === 'Soft tissue')!.neutral = [];
    });
    expect(soft(resolveSpecialty('ortho', d, [])).neutral).toBeUndefined();
  });

  it('the owner\'s own list is used as it is, and a word that is no longer a preset is ignored', () => {
    const d = doc((x) => {
      const col = x.specialties.items.ortho!.problem.find((c) => c.label === 'Soft tissue')!;
      col.neutral = ['Concave profile', 'Straight profile'];
      col.presets = col.presets.filter((p) => p !== 'Straight profile');
    });
    expect(soft(resolveSpecialty('ortho', d, [])).neutral).toEqual(['Concave profile']);
  });

  it('a column the owner renamed or reordered still finds its built-in list by its name; a new column has none', () => {
    const d = doc((x) => {
      const cols = x.specialties.items.ortho!.problem;
      for (const c of cols) delete c.neutral;
      cols.push({ label: 'My column', presets: ['Straight profile'] });
      cols.reverse();
    });
    const sp = resolveSpecialty('ortho', d, []);
    expect(soft(sp).neutral).toEqual(['Straight profile', 'Competent lips']);
    expect(sp.problem.find((c) => c.label === 'My column')!.neutral).toBeUndefined();
  });

  it('a dentist\'s own template keeps its list and shows it in the current wording', () => {
    const mine: Specialty = { ...template('ortho~mine'), problem: [{ label: 'Soft tissue', presets: ['Straight profile'], neutral: ['Straight profile'] }] };
    expect(soft(resolveSpecialty('ortho~mine', null, [mine])).neutral).toEqual(['Straight profile']);
  });
});

describe('the marks of a dentist\'s own copy of a built-in specialty', () => {
  const copy = (marks: string[] | undefined): Specialty => {
    const base = BUILT_IN_SPECIALTIES.ortho!;
    return { ...base, builtIn: false, problem: base.problem.map((c) => {
      const { neutral: _drop, ...rest } = c;
      void _drop;
      return { ...rest, presets: [...c.presets], ...(marks !== undefined && c.label === 'Soft tissue' ? { neutral: marks } : {}) };
    }) };
  };
  const softOf = (sp: Specialty) => sp.problem.find((c) => c.label === 'Soft tissue')!;

  it('a copy saved before the marks existed follows the built-in marks, the way the published content does', () => {
    expect(softOf(resolveSpecialty('ortho', null, [copy(undefined)])).neutral).toEqual(['Straight profile', 'Competent lips']);
  });

  it('its own list wins, and an explicit empty list stays empty', () => {
    expect(softOf(resolveSpecialty('ortho', null, [copy(['Convex profile'])])).neutral).toEqual(['Convex profile']);
    expect(softOf(resolveSpecialty('ortho', null, [copy([])])).neutral).toEqual([]);
  });

  it('a template of the dentist\'s own making (not a copy of a built-in id) never gets built-in marks', () => {
    const mine = { ...copy(undefined), id: 't_mine123456' };
    expect(softOf(resolveSpecialty('t_mine123456', null, [mine])).neutral).toBeUndefined();
  });
});
