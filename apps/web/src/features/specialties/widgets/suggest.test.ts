import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { useLearning } from '@/features/learning/engine';
import type { Specialty } from '@/features/specialties/catalog';
import { slotKey } from '@/features/templates/identity';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { suggestions, type Suggested } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { applySuggestion, placementOf, removeSuggestion } from './suggest';

/** "Class II skeletal" is suggested for the column called Skeletal; "Acute nasolabial angle" for Soft tissue. */
const chips = (sp: string) => suggestions(CEPH_SCHEMA, { sna: 86, snb: 79, nla: 90 }, sp);
const skeletal = (s: Suggested[]) => s.find((x) => x.text === 'Class II skeletal')!;
const soft = (s: Suggested[]) => s.find((x) => x.text === 'Acute nasolabial angle')!;

/** The dentist's own template: columns moved and removed, each keeping the slot it was created with. */
function customised(base: Specialty): Specialty {
  const byLabel = (l: string) => base.problem.findIndex((c) => c.label === l);
  const skel = { ...base.problem[byLabel('Skeletal')], slot: byLabel('Skeletal') };
  const soft = { ...base.problem[byLabel('Soft tissue')], slot: byLabel('Soft tissue') };
  const dental = { ...base.problem[byLabel('Dental')], slot: byLabel('Dental') };
  // Skeletal and Soft tissue swapped, Dental moved to the front; everything else removed.
  return { ...base, id: 'ortho', builtIn: false, problem: [dental, soft, skel] };
}

beforeAll(async () => {
  await openUserDb('suggest-test');
});
afterAll(() => deleteUserDb('suggest-test'));
beforeEach(() => {
  useLearning.setState({ items: new Map(), pairs: new Map() });
});
afterEach(async () => {
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('suggestions find their problem column the way the case editor does: by label, then by slot', () => {
  const ortho = getSpecialty('ortho');

  it('on the standard content the slot is the position, so nothing changes', () => {
    const c = blankCase(ortho);
    const p = placementOf(c, ortho, skeletal(chips('ortho')))!;
    expect(p).toMatchObject({ kind: 'problem', where: 'Skeletal', index: 1, slot: '1', field: 'ortho|problem.1' });
  });

  it('on a template with moved and removed columns the chip addresses the column’s SLOT, not its position', () => {
    const sp = customised(ortho);
    const c = blankCase(sp);
    const idx = sp.problem.findIndex((x) => x.label === 'Skeletal');
    expect(idx).toBe(2); // position in the dentist's template…
    expect(slotKey(sp.problem[idx], idx)).toBe('1'); // …is not the slot the case stores it under
    const p = placementOf(c, sp, skeletal(chips('ortho')))!;
    expect(p).toMatchObject({ kind: 'problem', where: 'Skeletal', index: 2, slot: '1', field: 'ortho|problem.1' });
    const q = placementOf(c, sp, soft(chips('ortho')))!;
    expect(q).toMatchObject({ where: 'Soft tissue', index: 1, slot: String(ortho.problem.findIndex((x) => x.label === 'Soft tissue')) });
  });

  it('"already added" reads the slot too: what the editor saved under the slot shows as added', () => {
    const sp = customised(ortho);
    const c = blankCase(sp);
    c.problem['1'] = [{ text: 'Class II skeletal', hl: false }]; // the editor's ColumnsStep stores under the slot
    expect(placementOf(c, sp, skeletal(chips('ortho')))!.present).toBe(true);
    // the old position-based key must not be mistaken for it
    const other = blankCase(sp);
    other.problem['2'] = [{ text: 'Class II skeletal', hl: false }];
    expect(placementOf(other, sp, skeletal(chips('ortho')))!.present).toBe(false);
  });

  it('adding the chip writes into the slot, leaves every other column alone and teaches the slot’s learning field', () => {
    const sp = customised(ortho);
    const c = blankCase(sp);
    c.problem['0'] = [{ text: 'untouched', hl: false }];
    c.problem['2'] = [{ text: 'also untouched', hl: false }];
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
    const s = skeletal(chips('ortho'));
    const p = placementOf(c, sp, s)!;
    expect(applySuggestion(p, s)).toBe(true);
    const after = useEditor.getState().c!;
    expect(after.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
    expect(after.problem['0']).toEqual([{ text: 'untouched', hl: false }]);
    expect(after.problem['2']).toEqual([{ text: 'also untouched', hl: false }]);
    // the learning engine hears about it under the same field the column's chip box uses
    const learned = [...useLearning.getState().items.values()].find((i) => i.value === 'Class II skeletal');
    expect(learned?.field).toBe('ortho|problem.1');
    // adding it again does nothing
    expect(applySuggestion(placementOf(useEditor.getState().c!, sp, s)!, s)).toBe(false);
  });

  it('a column that was removed from the template gets no chip, and what is saved under its slot is not touched', () => {
    const sp = customised(ortho);
    const withoutSkeletal = { ...sp, problem: sp.problem.filter((x) => x.label !== 'Skeletal') };
    const c = blankCase(withoutSkeletal);
    c.problem['1'] = [{ text: 'kept in the case', hl: false }];
    expect(placementOf(c, withoutSkeletal, skeletal(chips('ortho')))).toBeNull();
    expect(c.problem['1']).toEqual([{ text: 'kept in the case', hl: false }]);
  });

  it('two columns with the same label: the first one, like the editor lists them', () => {
    const sp = { ...ortho, problem: [{ ...ortho.problem[1], slot: 1 }, { ...ortho.problem[1], slot: 7 }] }; // both "Skeletal"
    const c = blankCase(sp);
    expect(placementOf(c, sp, skeletal(chips('ortho')))).toMatchObject({ index: 0, slot: '1' });
  });

  it('a template that renames a column (into Arabic, say) and moves it still gets the chip, in the column the dentist sees', () => {
    const base = customised(ortho);
    const arabic = { ...base, problem: base.problem.map((col) => (col.label === 'Skeletal' ? { ...col, label: 'هيكلي' } : col.label === 'Soft tissue' ? { ...col, label: 'الأنسجة الرخوة' } : col)) };
    const c = blankCase(arabic);
    const p = placementOf(c, arabic, skeletal(chips('ortho')))!;
    expect(p).toMatchObject({ kind: 'problem', where: 'هيكلي', index: 2, slot: '1', field: 'ortho|problem.1' });
    const q = placementOf(c, arabic, soft(chips('ortho')))!;
    expect(q).toMatchObject({ where: 'الأنسجة الرخوة', index: 1 });
    // adding it lands in the renamed column's slot
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
    expect(applySuggestion(p, skeletal(chips('ortho')))).toBe(true);
    expect(useEditor.getState().c!.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
  });

  it('a renamed column whose slot was removed gets no chip; a new column that carries the standard name takes it', () => {
    const base = customised(ortho);
    const dropped = { ...base, problem: base.problem.filter((x) => x.label !== 'Skeletal') };
    expect(placementOf(blankCase(dropped), dropped, skeletal(chips('ortho')))).toBeNull();
    const added = { ...dropped, problem: [...dropped.problem, { label: 'Skeletal', presets: [], slot: 9 }] };
    expect(placementOf(blankCase(added), added, skeletal(chips('ortho')))).toMatchObject({ where: 'Skeletal', slot: '9' });
  });

  it('a renamed plan row still gets its chips: found by the name it first had, and learned under it', () => {
    const rename = (sp: Specialty): Specialty => ({ ...sp, plan: sp.plan.map((r) => (r.label === 'Appliance' ? { ...r, label: 'الجهاز', key: 'Appliance' } : r)) });
    const sp = rename(ortho);
    const chip: Suggested = { id: 'x', target: 'plan', hint: ['Appliance'], text: 'Damon', flag: false, from: [] };
    // a case made after the rename holds the new name; one made before it holds the old name
    for (const label of ['الجهاز', 'Appliance']) {
      const c = blankCase(sp);
      const i = c.plan.findIndex((r) => r.label === 'Appliance' || r.label === 'الجهاز');
      c.plan[i] = { ...c.plan[i], label };
      expect(placementOf(c, sp, chip), label).toMatchObject({ kind: 'plan', index: i, where: label, field: 'ortho|plan.appliance' });
    }
    // a specialty with no such row: no chip
    const without = { ...ortho, plan: ortho.plan.filter((r) => r.label !== 'Appliance') };
    expect(placementOf(blankCase(without), without, chip)).toBeNull();
  });

  it('plan rows and findings are unaffected', () => {
    const sp = customised(ortho);
    const c = blankCase(sp);
    const s = suggestions(CEPH_SCHEMA, { sna: 86, snb: 79 }, 'ortho').find((x) => x.target === 'findings')!;
    expect(placementOf(c, sp, s)).toMatchObject({ kind: 'findings', slot: '', field: 'ortho|findings' });
  });
});

describe('removeSuggestion: the inverse of applySuggestion, in one undoable update', () => {
  const ortho = getSpecialty('ortho');
  const start = (mutate?: (c: ReturnType<typeof blankCase>) => void) => {
    const c = blankCase(ortho);
    mutate?.(c);
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  };
  const planChip: Suggested = { id: 'x', target: 'plan', hint: ['Extractions'], text: 'Therapeutic extraction', flag: false, from: [] };
  const finding = () => suggestions(CEPH_SCHEMA, { sna: 86, snb: 79 }, 'ortho').find((x) => x.target === 'findings')!;

  it('takes a problem chip out of its column and leaves the others, whatever its case', () => {
    start();
    const s = skeletal(chips('ortho'));
    expect(applySuggestion(placementOf(useEditor.getState().c!, ortho, s)!, s)).toBe(true);
    useEditor.getState().update((d) => void d.problem['1'].push({ text: 'Mine', hl: true }, { text: 'class II SKELETAL ', hl: false }));
    const p = placementOf(useEditor.getState().c!, ortho, s)!;
    expect(p.present).toBe(true);
    expect(removeSuggestion(p, s)).toBe(true);
    expect(useEditor.getState().c!.problem['1']).toEqual([{ text: 'Mine', hl: true }]);
    expect(placementOf(useEditor.getState().c!, ortho, s)!.present).toBe(false);
  });

  it('takes a key finding out of the findings', () => {
    start();
    const s = finding();
    applySuggestion(placementOf(useEditor.getState().c!, ortho, s)!, s);
    useEditor.getState().update((d) => void d.findings.push({ text: 'Other finding', flag: false }));
    expect(removeSuggestion(placementOf(useEditor.getState().c!, ortho, s)!, s)).toBe(true);
    expect(useEditor.getState().c!.findings).toEqual([{ text: 'Other finding', flag: false }]);
  });

  it('takes a plan chip out of its row and leaves the other values of the row', () => {
    start((c) => void (c.plan.find((r) => r.label === 'Extractions')!.values = ['Therapeutic extraction', 'Serial extraction']));
    const p = placementOf(useEditor.getState().c!, ortho, planChip)!;
    expect(p).toMatchObject({ kind: 'plan', present: true });
    expect(removeSuggestion(p, planChip)).toBe(true);
    expect(useEditor.getState().c!.plan.find((r) => r.label === 'Extractions')!.values).toEqual(['Serial extraction']);
  });

  it('is ONE undo step, and the undo puts the chip back where it was', () => {
    start();
    const s = skeletal(chips('ortho'));
    applySuggestion(placementOf(useEditor.getState().c!, ortho, s)!, s);
    const past = useEditor.getState().past.length;
    removeSuggestion(placementOf(useEditor.getState().c!, ortho, s)!, s);
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect(useEditor.getState().c!.problem['1']).toEqual([]);
    useEditor.getState().undo();
    expect(useEditor.getState().c!.problem['1']).toEqual([{ text: 'Class II skeletal', hl: false }]);
  });

  it('says false and changes nothing when the chip is not there', () => {
    start();
    const s = skeletal(chips('ortho'));
    const p = placementOf(useEditor.getState().c!, ortho, s)!;
    expect(removeSuggestion(p, s)).toBe(false);
    expect(removeSuggestion({ ...placementOf(useEditor.getState().c!, ortho, planChip)!, index: 99 }, planChip)).toBe(false);
    expect(useEditor.getState().c!.problem['1']).toBeUndefined();
  });

  it('reads the template’s column by its slot, as applySuggestion does', () => {
    const sp = customised(ortho);
    const c = blankCase(sp);
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
    const s = skeletal(chips('ortho'));
    applySuggestion(placementOf(c, sp, s)!, s);
    expect(useEditor.getState().c!.problem['1']).toHaveLength(1);
    expect(removeSuggestion(placementOf(useEditor.getState().c!, sp, s)!, s)).toBe(true);
    expect(useEditor.getState().c!.problem['1']).toEqual([]);
  });
});
