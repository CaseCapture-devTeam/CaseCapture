import { afterEach, describe, expect, it } from 'vitest';
import { getSpecialty, useSpecialties } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_ORDER, type Specialty } from '@/features/specialties/catalog';
import { TOOTH_STATUS_IDS } from '@/features/specialties/widgets/teeth/builtinRoots';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { COLUMN_HINTS, hintsFor, problemPlacement } from './problemColumn';
import { deriveDiagnosis } from './autoDiagnosis';
import { chartOf } from './cycle.testkit';

const where = (specialty: string, option: string) => {
  const sp = getSpecialty(specialty);
  const p = problemPlacement(blankCase(sp), sp, option, 'x');
  return p ? p.where : null;
};

afterEach(() => useSpecialties.setState({ custom: [] }));

describe('where a tooth-chart item goes in the problem list of each specialty', () => {
  it('every finding root lands in a named column in all 15 built-in specialties', () => {
    for (const id of BUILT_IN_ORDER) {
      const sp = getSpecialty(id);
      for (const root of TOOTH_STATUS_IDS) {
        const p = problemPlacement(blankCase(sp), sp, root, 'x');
        expect(p, `${id} / ${root}`).not.toBeNull();
        expect(sp.problem[p!.index].label.trim(), `${id} / ${root}`).not.toBe('');
        // the slot is the column's position (the standard content has no slot of its own)
        expect(p!.slot).toBe(String(p!.index));
      }
    }
  });

  it('has a hint table row for every built-in specialty', () => {
    expect(Object.keys(COLUMN_HINTS).sort()).toEqual([...BUILT_IN_ORDER].sort());
  });

  it('every name in the table is a column of its specialty (so no hint is a typo)', () => {
    for (const [id, table] of Object.entries(COLUMN_HINTS)) {
      const labels = getSpecialty(id).problem.map((c) => c.label);
      const names = [...table.default, ...Object.values(table.by ?? {}).flat()];
      for (const name of names) expect(labels, `${id}: ${name}`).toContain(name);
    }
  });

  it('prostho: missing, abutment, pontic, crown, implant go to "Missing / failing teeth", the rest to "Findings"', () => {
    for (const o of ['missing', 'abutment', 'pontic', 'crown', 'implant']) expect(where('prostho', o), o).toBe('Missing / failing teeth');
    expect(where('prostho', 'caries')).toBe('Findings');
    expect(where('prostho', 'wear')).toBe('Occlusion & function');
  });

  it('endo: pulp to the pulpal diagnosis, the periapical kinds to the periapical diagnosis, the rest to Clinical / Radiographic', () => {
    expect(where('endo', 'pulp.irreversible')).toBe('Pulpal diagnosis');
    expect(where('endo', 'pulp')).toBe('Pulpal diagnosis');
    expect(where('endo', 'pulp.apicalPeriodontitis')).toBe('Periapical diagnosis');
    expect(where('endo', 'rct.periapical')).toBe('Periapical diagnosis');
    expect(where('endo', 'caries.deep')).toBe('Clinical / Radiographic');
    expect(where('endo', 'rct')).toBe('Clinical / Radiographic');
  });

  it('perio: periodontal, recession and mobile go to "Clinical findings"', () => {
    for (const o of ['periodontal', 'periodontal.furcation.grade2', 'recession', 'mobile.grade3']) expect(where('perio', o), o).toBe('Clinical findings');
  });

  it('ortho and aligner: "Dental" (ortho sends pathology and gum problems to their own columns)', () => {
    expect(where('ortho', 'malposition')).toBe('Dental');
    expect(where('ortho', 'caries')).toBe('Pathology');
    expect(where('ortho', 'recession')).toBe('Soft tissue');
    expect(where('aligner', 'malposition')).toBe('Dental');
    expect(where('aligner', 'caries')).toBe('Dental');
    expect(where('aligner', 'discoloured')).toBe('Esthetic');
  });

  it('surgery: impacted, extraction and trauma go to "Diagnosis"', () => {
    for (const o of ['impacted.full', 'extraction.surgical', 'trauma.avulsion']) expect(where('surgery', o), o).toBe('Diagnosis');
    expect(where('surgery', 'caries')).toBe('Clinical / Radiographic');
  });

  it('the rest of the specialties', () => {
    expect(where('fullrehab', 'crown')).toBe('Teeth & restorations');
    expect(where('fullrehab', 'periodontal')).toBe('Periodontium');
    expect(where('implant', 'missing')).toBe('Edentulous site');
    expect(where('implant', 'implant.periImplantitis')).toBe('Bone & soft tissue');
    expect(where('pedo', 'caries')).toBe('Dental findings');
    expect(where('cosmetic', 'discoloured')).toBe('Esthetic concerns');
    expect(where('cosmetic', 'recession')).toBe('Gingival / soft tissue');
    expect(where('resto', 'caries.root')).toBe('Caries / defects');
    expect(where('general', 'caries')).toBe('Findings');
    expect(where('tmd', 'wear')).toBe('Contributing factors');
    expect(where('sleep', 'mobile')).toBe('Oral findings');
    expect(where('oralmed', 'caries')).toBe('Site');
  });

  it('asks the most specific entry first, then the specialty default, then the generic names', () => {
    expect(hintsFor('endo', 'pulp.apicalPeriodontitis').slice(0, 2)).toEqual(['Periapical diagnosis', 'Clinical / Radiographic']);
    expect(hintsFor('nothing', 'caries')).toEqual(expect.arrayContaining(['Findings', 'Dental']));
  });
});

describe("a dentist's own template: renamed, moved or removed columns", () => {
  const template = (edit: (sp: Specialty) => Specialty): Specialty => {
    const std = getSpecialty('prostho');
    const sp = edit({ ...std, builtIn: false, problem: std.problem.map((c, i) => ({ ...c, slot: i })) });
    useSpecialties.setState({ custom: [{ ...sp, baseId: 'prostho', updatedAt: 1 }] });
    return getSpecialty('prostho');
  };
  const place = (sp: Specialty, option: string) => problemPlacement(blankCase(sp), sp, option, 'x');

  it('finds a renamed column by its slot', () => {
    const sp = template((s) => ({ ...s, problem: s.problem.map((c, i) => (i === 0 ? { ...c, label: 'الأسنان المفقودة' } : c)) }));
    expect(place(sp, 'missing')).toMatchObject({ where: 'الأسنان المفقودة', slot: '0' });
  });

  it('finds a moved column: the slot stays, the position changes', () => {
    const sp = template((s) => ({ ...s, problem: [s.problem[2], s.problem[0], s.problem[1], s.problem[3]] }));
    const p = place(sp, 'missing')!;
    expect(p.where).toBe('Missing / failing teeth');
    expect(p.slot).toBe('0'); // the column's fixed slot, not its new position (1)
    expect(p.index).toBe(1);
  });

  it('falls back to the specialty default when the column was removed', () => {
    const sp = template((s) => ({ ...s, problem: s.problem.filter((_, i) => i !== 0) }));
    expect(place(sp, 'missing')).toMatchObject({ where: 'Findings', slot: '2' });
  });

  it('is simply not placed when no column of the template can take a finding (and never throws)', () => {
    const sp = template((s) => ({ ...s, problem: [{ label: 'Photos remarks', presets: [], slot: 10 }, { label: '', presets: [], slot: 11 }] }));
    expect(place(sp, 'missing')).toBeNull();
    const none = template((s) => ({ ...s, problem: [] }));
    expect(place(none, 'missing')).toBeNull();
  });

  it('the diagnosis items follow the template: no column that can take it gives no problem chip', () => {
    const sp = template((s) => ({ ...s, problem: [{ label: 'Remarks', presets: [], slot: 10 }] }));
    const c = blankCase(sp);
    c.widgets = { teeth: chartOf({ '36': ['missing'] }) };
    const items = deriveDiagnosis(c, sp, BUILTIN_TREE, 'en', { taught: {} });
    expect(items).toHaveLength(1);
    expect(items[0].problem).toBeUndefined();
  });

  it('a template made from scratch (no standard behind it) is matched by the generic names', () => {
    const own: Specialty = { ...getSpecialty('general'), id: 't_abc123', builtIn: false, problem: [{ label: 'Summary', presets: [] }, { label: 'Clinical findings', presets: [], slot: 4 }] };
    useSpecialties.setState({ custom: [{ ...own, baseId: 'general', updatedAt: 1 }] });
    const sp = getSpecialty('t_abc123');
    expect(place(sp, 'caries')).toMatchObject({ where: 'Clinical findings', slot: '4' });
  });
});
