import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { addNewItems, addedCount, diffSections, effectiveBase, hasChanges, NO_ROW, NO_SLOT, rebase } from './diff';
import { fromDraft, initialNextSlots, normalizeDraft, toDraft, type DraftSpecialty } from './convert';
import { sectionsOf, type Sections } from './types';

const ortho = BUILT_IN_SPECIALTIES.ortho!;
const std0 = (): Sections => sectionsOf(ortho);

/** What the owner publishes later: the same specialty with some changes. */
function owner(edit: (s: Sections) => void): Sections {
  const s = sectionsOf(ortho);
  edit(s);
  return s;
}

/** The dentist's template: the standard as drafted, then edited, then saved. */
function dentist(edit: (d: DraftSpecialty) => DraftSpecialty = (d) => d) {
  const start = normalizeDraft(toDraft(ortho), initialNextSlots(ortho));
  const next = normalizeDraft(edit(start.draft), start.next);
  const sp = fromDraft(next.draft, ortho);
  return { mine: sectionsOf(sp), next: next.next };
}

describe('diffSections', () => {
  it('nothing changed = no changes', () => {
    expect(hasChanges(diffSections(std0(), std0()))).toBe(false);
  });

  it('a renamed chip is not reported as one removed and one added', () => {
    const sleep = BUILT_IN_SPECIALTIES.sleep!;
    const before = sectionsOf(sleep);
    const col = before.problem.find((c) => c.presets.includes('OSA risk factors ≥ 3'))!;
    col.presets = col.presets.map((p) => (p === 'OSA risk factors ≥ 3' ? 'STOP-BANG ≥ 3' : p));
    expect(hasChanges(diffSections(before, sectionsOf(sleep)))).toBe(false);
  });

  it('lists the added and removed chips per section, column and row', () => {
    const current = owner((s) => {
      s.problem[0]!.presets.push('Thumb sucking');
      s.problem[1]!.presets = s.problem[1]!.presets.filter((p) => p !== 'Class III skeletal');
      s.plan[0]!.why!.push('Digital planning');
      s.findings.push('Retained primary tooth');
      s.caseTypes = ['Comprehensive'];
    });
    const changes = diffSections(std0(), current);
    expect(changes).toContainEqual({ section: 'problem', group: 'Pathology', added: ['Thumb sucking'], removed: [] });
    expect(changes).toContainEqual({ section: 'problem', group: 'Skeletal', added: [], removed: ['Class III skeletal'] });
    expect(changes).toContainEqual({ section: 'plan', group: 'Appliance', field: 'why', added: ['Digital planning'], removed: [] });
    expect(changes).toContainEqual({ section: 'findings', added: ['Retained primary tooth'], removed: [] });
    const types = changes.find((c) => c.section === 'caseTypes')!;
    expect(types.added).toEqual(['Comprehensive']);
    expect(addedCount(changes)).toBeGreaterThanOrEqual(4);
  });

  it('a new or removed column / row is reported as a whole, a renamed one as one of each', () => {
    const current = owner((s) => {
      s.steps.push({ label: 'Retention', presets: ['Hawley'] });
      s.plan = s.plan.filter((r) => r.label !== 'Anchorage');
      s.problem[0]!.label = 'Habits';
    });
    const c = diffSections(std0(), current);
    expect(c).toContainEqual({ section: 'steps', group: 'Retention', added: ['Hawley'], removed: [], groupAdded: true });
    expect(c.find((x) => x.section === 'plan' && x.group === 'Anchorage')).toMatchObject({ groupRemoved: true });
    expect(c.find((x) => x.group === 'Habits')).toMatchObject({ groupAdded: true });
    expect(c.find((x) => x.group === 'Pathology')).toMatchObject({ groupRemoved: true });
  });

  it('photo categories (by id) and shots', () => {
    const current = owner((s) => {
      s.photoCats.push({ id: 'models', label: 'Study models', kind: 'rad' });
      s.shots.push({ label: 'Models', cat: 'models', icon: 'tooth' });
    });
    const c = diffSections(std0(), current);
    expect(c).toContainEqual({ section: 'photoCats', added: ['Study models'], removed: [] });
    expect(c).toContainEqual({ section: 'shots', added: ['Models'], removed: [] });
  });
});

describe('Add the new items to mine', () => {
  it('appends what the owner added, in the dentist\'s own (renamed, reordered) columns, and touches nothing else', () => {
    const { mine, next } = dentist((d) => ({
      ...d,
      // the dentist renamed "Skeletal" to "Jaws", moved it first, removed one of its chips, added a chip of their own
      problem: [{ ...d.problem[1]!, label: 'Jaws', presets: [...d.problem[1]!.presets.filter((p) => p !== 'Class I skeletal'), 'My own chip'] }, d.problem[0]!, d.problem[2]!],
      findings: [...d.findings, 'My finding'],
    }));
    const current = owner((s) => {
      s.problem[1]!.presets.push('Transverse deficiency'); // new chip in the owner's "Skeletal"
      s.problem[1]!.presets.push('Class I skeletal'); // the owner "adds" nothing new here: it existed at base
      s.findings.push('Retained primary tooth');
    });
    const r = addNewItems(mine, next, std0(), current);
    const jaws = r.sections.problem[0]!;
    expect(jaws.label).toBe('Jaws');
    expect(jaws.presets).toContain('Transverse deficiency');
    expect(jaws.presets).toContain('My own chip');
    expect(jaws.presets).not.toContain('Class I skeletal'); // the dentist deleted it: it is not new, so it does not come back
    expect(r.sections.problem.map((c) => c.label)).toEqual(['Jaws', 'Pathology', 'Dental']); // order and removal kept ("Soft tissue" stays removed)
    expect(r.sections.findings.at(-1)).toBe('Retained primary tooth');
    expect(r.sections.findings).toContain('My finding');
    expect(r.added).toBe(2);
    // the dentist's own sections are exactly as they were
    expect(r.sections.plan).toEqual(mine.plan);
    expect(r.sections.steps).toEqual(mine.steps);
  });

  it('a plan row the dentist renamed still receives its new options and reasons', () => {
    const { mine, next } = dentist((d) => ({ ...d, plan: d.plan.map((p) => (p.label === 'Appliance' ? { ...p, label: 'Device' } : p)) }));
    const current = owner((s) => {
      s.plan[0]!.presets.push('Ceramic brackets');
      s.plan[0]!.why!.push('Esthetic demand');
    });
    const r = addNewItems(mine, next, std0(), current);
    const device = r.sections.plan.find((p) => p.label === 'Device')!;
    expect(device.presets.at(-1)).toBe('Ceramic brackets');
    expect(device.why!.at(-1)).toBe('Esthetic demand');
  });

  it('a brand-new column or row is added at the end with a fresh slot / its own key; a column the dentist removed stays removed', () => {
    const { mine, next } = dentist((d) => ({ ...d, problem: d.problem.filter((c) => c.label !== 'Dental') }));
    const current = owner((s) => {
      s.problem.push({ label: 'Habits', presets: ['Thumb sucking'] });
      s.problem[2]!.presets.push('Ectopic eruption'); // new chip in "Dental", which the dentist removed
      s.plan.push({ label: 'Follow-up', presets: ['3 months'], why: ['Monitor'] });
    });
    const r = addNewItems(mine, next, std0(), current);
    expect(r.sections.problem.map((c) => c.label)).toEqual(['Pathology', 'Skeletal', 'Soft tissue', 'Habits']);
    expect(r.sections.problem.at(-1)!.slot).toBe(4);
    expect(r.nextSlot.problem).toBe(5);
    expect(r.sections.plan.at(-1)).toMatchObject({ label: 'Follow-up', key: 'Follow-up', presets: ['3 months'] });
  });

  it('does nothing when the owner only removed or reworded things, and never goes over a list limit', () => {
    const { mine, next } = dentist();
    const removedOnly = owner((s) => {
      s.findings = s.findings.slice(1);
    });
    expect(addNewItems(mine, next, std0(), removedOnly).added).toBe(0);
    const full = { ...mine, caseTypes: Array.from({ length: 12 }, (_, i) => `T${i}`) };
    const r = addNewItems(full, next, std0(), owner((s) => s.caseTypes.push('One more')));
    expect(r.sections.caseTypes).toHaveLength(12);
  });

  it('after the merge the new base is the current standard, tied to the dentist\'s columns and rows, so the next merge adds nothing twice', () => {
    const { mine, next } = dentist((d) => ({ ...d, problem: [d.problem[1]!, d.problem[0]!, d.problem[2]!, d.problem[3]!] }));
    const current = owner((s) => s.problem[0]!.presets.push('Thumb sucking'));
    const first = addNewItems(mine, next, std0(), current);
    expect(first.base.problem.map((c) => c.slot)).toEqual([0, 1, 2, 3]);
    expect(first.base.plan.every((r) => r.key !== NO_ROW)).toBe(true);
    const second = addNewItems(first.sections, first.nextSlot, first.base, current);
    expect(second.added).toBe(0);
    expect(second.sections).toEqual(first.sections);
  });

  it('a template without a saved base compares with itself: it brings what the standard has that the template lacks', () => {
    const { mine, next } = dentist();
    const current = owner((s) => s.findings.push('Retained primary tooth'));
    expect(effectiveBase(undefined, mine).problem[2]!.slot).toBe(2);
    const r = addNewItems(mine, next, undefined, current);
    expect(r.sections.findings.at(-1)).toBe('Retained primary tooth');
  });
});

describe('Keep mine (the base moves on, the dentist\'s copy does not)', () => {
  it('records the current standard; items the owner added are then no longer "new"', () => {
    const { mine, next } = dentist();
    const current = owner((s) => s.findings.push('Retained primary tooth'));
    const newBase = rebase(std0(), mine, current);
    expect(newBase.findings).toContain('Retained primary tooth');
    // the next owner change is compared with THIS base
    const later = owner((s) => {
      s.findings.push('Retained primary tooth');
      s.findings.push('Another');
    });
    const changes = diffSections(newBase, later);
    expect(changes).toEqual([{ section: 'findings', added: ['Another'], removed: [] }]);
    expect(addNewItems(mine, next, newBase, later).sections.findings).not.toContain('Retained primary tooth');
  });

  it('marks columns and rows that the dentist does not have', () => {
    const { mine } = dentist((d) => ({ ...d, problem: d.problem.slice(0, 2), plan: d.plan.slice(1) }));
    const b = rebase(std0(), mine, std0());
    expect(b.problem.map((c) => c.slot)).toEqual([0, 1, 2, 3]); // origin kept even when the dentist has no such column now
    const c = rebase(undefined, mine, owner((s) => s.problem.push({ label: 'Habits', presets: [] })));
    expect(c.problem.at(-1)!.slot).toBe(NO_SLOT);
  });
});
