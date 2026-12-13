import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { planLearnKeys } from '@/features/cases/editor/planKeys';
import { planField, whyField } from '@/features/learning/engine';
import { buildPreviewContext } from '@/features/export/context';
import { blankCase } from '@/features/cases/repo';
import { matchPlanRow, planStableKey, slotKey, slotOf } from './identity';
import { fromDraft, normalizeDraft, toDraft, initialNextSlots } from './convert';

const ortho = BUILT_IN_SPECIALTIES.ortho!;

/** The dentist's template after a few edits made through the draft (what the editor does). */
function customised(edit: (d: ReturnType<typeof toDraft>) => ReturnType<typeof toDraft>) {
  const start = normalizeDraft(toDraft(ortho), initialNextSlots(ortho));
  const next = normalizeDraft(edit(start.draft), start.next);
  return { sp: fromDraft(next.draft, ortho), next: next.next };
}

describe('slots', () => {
  it('the standard content has no slot: a column is found by its position', () => {
    expect(slotOf({}, 2)).toBe(2);
    expect(slotKey({}, 0)).toBe('0');
    expect(slotKey({ slot: 7 }, 0)).toBe('7');
  });

  it('customising gives every column the position it has now, and a new column the next free slot', () => {
    const { sp } = customised((d) => ({ ...d, problem: [...d.problem, { label: 'Habits', presets: [] }] }));
    expect(sp.problem.map((c) => c.slot)).toEqual([0, 1, 2, 3, 4]);
  });

  it('a slot is not handed out twice, even after the last column was removed and another added', () => {
    const first = customised((d) => ({ ...d, problem: d.problem.slice(0, 3) }));
    // Another session: the dentist adds a column after removing the highest one.
    const again = normalizeDraft({ ...toDraft(first.sp), problem: [...toDraft(first.sp).problem, { label: 'New', presets: [] }] }, first.next);
    expect(again.draft.problem.at(-1)!.slot).toBe(4); // 3 was the removed column's slot
    expect(again.next.problem).toBe(5);
  });
});

describe('plan row keys', () => {
  it('a renamed row keeps its first name, and a case row with the old name still finds it', () => {
    const { sp } = customised((d) => ({ ...d, plan: d.plan.map((r) => (r.label === 'Appliance' ? { ...r, label: 'Device' } : r)) }));
    const row = sp.plan.find((r) => r.label === 'Device')!;
    expect(row.key).toBe('Appliance');
    expect(matchPlanRow(sp.plan, 'Appliance')).toBe(row);
    expect(matchPlanRow(sp.plan, ' device ')).toBe(row);
    expect(planStableKey(sp.plan, 'Device')).toBe('Appliance');
    expect(planStableKey(sp.plan, 'Something else')).toBe('Something else');
  });

  it('prefers the row that is called that now over a row that used to be', () => {
    const rows = [
      { label: 'Appliance', presets: [], key: 'Old' },
      { label: 'Old', presets: [] },
    ];
    expect(matchPlanRow(rows, 'Old')).toBe(rows[1]);
  });
});

describe('learned suggestions keep working with customised columns and rows', () => {
  it('plan: the learning field stays "ortho|plan.appliance" after the row was renamed in the template', () => {
    const { sp } = customised((d) => ({ ...d, plan: d.plan.map((r) => (r.label === 'Appliance' ? { ...r, label: 'Device' } : r)) }));
    const before = planLearnKeys('ortho', ortho.plan, { label: 'Appliance' }, 0);
    // A case made before the rename (row called "Appliance") and one made after (row called "Device")
    const oldCase = planLearnKeys('ortho', sp.plan, { label: 'Appliance' }, 0);
    const newCase = planLearnKeys('ortho', sp.plan, { label: 'Device' }, 0);
    expect(before.field).toBe(planField('ortho', 'Appliance'));
    expect(oldCase.field).toBe(before.field);
    expect(newCase.field).toBe(before.field);
    expect(newCase.matchedPreset).toBe('Device');
  });

  it('plan reasons: the "why" field also uses the row\'s first name', () => {
    const { sp } = customised((d) => ({ ...d, plan: d.plan.map((r) => (r.label === 'Appliance' ? { ...r, label: 'Device' } : r)) }));
    const match = matchPlanRow(sp.plan, 'Device')!;
    expect(whyField('ortho', match.key ?? 'Device', 'Roth')).toBe(whyField('ortho', 'Appliance', 'Roth'));
  });

  it('problem columns: reordering or removing a column does not change another column\'s learned key (the slot is the key)', () => {
    const { sp } = customised((d) => ({ ...d, problem: [d.problem[3]!, d.problem[1]!, d.problem[2]!] })); // Skeletal moved up, Pathology removed
    const keys = sp.problem.map((c, i) => `ortho|problem.${slotKey(c, i)}`);
    expect(keys).toEqual(['ortho|problem.3', 'ortho|problem.1', 'ortho|problem.2']);
    // …while with the standard each column is keyed by its position, exactly as before.
    expect(ortho.problem.map((c, i) => `ortho|problem.${slotKey(c, i)}`)).toEqual(['ortho|problem.0', 'ortho|problem.1', 'ortho|problem.2', 'ortho|problem.3']);
  });
});

describe('removing or moving a column does not lose what cases hold', () => {
  const caseWithData = () => {
    const c = blankCase(ortho);
    c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '1': [{ text: 'Class II skeletal', hl: true }], '2': [{ text: 'Spacing', hl: false }], '3': [{ text: 'Gummy smile', hl: false }] };
    c.steps = { '0': [{ text: 'Extractions', hl: false }] };
    return c;
  };
  const cols = (c: ReturnType<typeof caseWithData>, sp: typeof ortho) => buildPreviewContext(c, sp, []).problemCols.map((x) => [x.name, x.items.map((i) => i.text)]);

  it('the standard still shows each case column under its own name', () => {
    expect(cols(caseWithData(), ortho)).toEqual([
      ['Pathology', ['Mouth breather']],
      ['Skeletal', ['Class II skeletal']],
      ['Dental', ['Spacing']],
      ['Soft tissue', ['Gummy smile']],
    ]);
  });

  it('a removed column in the middle: the others keep their text, the removed text stays in the case (not shown)', () => {
    const { sp } = customised((d) => ({ ...d, problem: d.problem.filter((c) => c.label !== 'Skeletal') }));
    const c = caseWithData();
    expect(cols(c, sp)).toEqual([
      ['Pathology', ['Mouth breather']],
      ['Dental', ['Spacing']],
      ['Soft tissue', ['Gummy smile']],
    ]);
    // Nothing was deleted from the case itself.
    expect(c.problem['1']).toEqual([{ text: 'Class II skeletal', hl: true }]);
  });

  it('moved and renamed columns keep their text; a new column starts empty even where a removed one used to be', () => {
    const { sp } = customised((d) => ({
      ...d,
      problem: [{ ...d.problem[2]!, label: 'Teeth' }, d.problem[0]!, { label: 'Habits', presets: [] }],
    }));
    expect(cols(caseWithData(), sp)).toEqual([
      ['Teeth', ['Spacing']],
      ['Pathology', ['Mouth breather']],
      ['Habits', []],
    ]);
  });

  it('treatment phases work the same way', () => {
    const { sp } = customised((d) => ({ ...d, steps: [d.steps[1]!, d.steps[0]!] }));
    const ctx = buildPreviewContext(caseWithData(), sp, []);
    expect(ctx.phases.map((p) => [p.label, p.items.length])).toEqual([
      ['In progress', 0],
      ['Initial', 1],
    ]);
  });
});
