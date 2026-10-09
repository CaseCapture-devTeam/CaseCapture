import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { suggestionId } from '../schema';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from './planModel';
import { chipDentition, legacyIds, planChipText, planSuggestions, pruneDismissed, syncAppliedChips } from './planSuggest';

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const UPPER = MOUTH.slice(0, 16);
const planOn = (teeth: string[], item = 'crown', extra: Record<string, unknown> = {}): ToothPlanData => ({ ...applyPlanItem({ formatVersion: 1, teeth: {} } as ToothPlanData, teeth, item, true), ...extra }) as ToothPlanData;
const ctx = { lang: 'en', system: 'FDI', dentition: 'permanent' } as const;
const ROW = 'Additional dental TTT';
const caseWith = (plan: ToothPlanData, values: string[], over: Partial<CaseRecord> = {}): CaseRecord => {
  const c = blankCase(getSpecialty('prostho'));
  c.widgets = { teethPlan: plan };
  c.plan = [{ id: 'r1', label: ROW, values }];
  return Object.assign(c, over);
};

describe('plan chips name a group by its words', () => {
  it('"Crown: full mouth", "Crown: upper arch", "Crown: upper right" in the language of the case files; always numbers without a dentition', () => {
    expect(planChipText(planOn(MOUTH), 'crown', 'FDI', 'en', undefined, 'permanent')).toBe('Crown: full mouth');
    expect(planChipText(planOn(MOUTH), 'crown', 'FDI', 'ar', undefined, 'permanent')).toBe('تاج: الفم كامل');
    expect(planChipText(planOn(UPPER), 'crown', 'FDI', 'en', undefined, 'permanent')).toBe('Crown: upper arch');
    expect(planChipText(planOn(['11', '12', '13', '14', '15', '16', '17', '18']), 'crown', 'FDI', 'en', undefined, 'permanent')).toBe('Crown: upper right');
    expect(planChipText(planOn(MOUTH), 'crown', 'FDI', 'en')).toMatch(/^Crown: 18, 17, 16/);
    // a near miss and a short list stay numbers; the full mouth of a mixed chart is 52 teeth
    expect(planChipText(planOn(MOUTH.slice(1)), 'crown', 'FDI', 'en', undefined, 'permanent')).toMatch(/^Crown: 17, 16/);
    expect(planChipText(planOn(['16', '26']), 'crown', 'Universal', 'en', undefined, 'permanent')).toBe('Crown: 3, 14');
    expect(planChipText(planOn(MOUTH), 'crown', 'FDI', 'en', undefined, 'mixed')).toMatch(/^Crown: 18/);
  });

  it('the dentition of the case decides when the caller has none (the same rule as the chart)', () => {
    const c = caseWith(planOn(MOUTH), []);
    expect(chipDentition(c, parseToothPlan(c.widgets.teethPlan), { system: 'FDI' })).toBe('permanent');
    const mixed = caseWith(planOn(MOUTH), [], { widgets: { teethPlan: planOn(MOUTH), teeth: { formatVersion: 1, system: 'FDI', dentition: 'mixed', teeth: {} } } });
    expect(chipDentition(mixed, parseToothPlan(mixed.widgets.teethPlan), { system: 'FDI' })).toBe('mixed');
  });
});

describe('an older chip written tooth by tooth', () => {
  const OLD = `Crown: ${MOUTH.join(', ')}`;
  const applied = (text: string) => ({ _applied: { crown: text } });

  it('is replaced IN PLACE the next time the chart writes (one chip, its rationale moves with it); only reading changes nothing', () => {
    const plan = planOn(MOUTH, 'crown', applied(OLD));
    const c = caseWith(plan, ['Whitening', OLD]);
    c.justify[justifyKey(ROW, OLD)] = 'Generalised wear';
    planSuggestions(plan, 'FDI', 'en', 'prostho', undefined, 'permanent');
    expect(c.plan[0]!.values).toEqual(['Whitening', OLD]);
    const next = syncAppliedChips(c, plan, ctx);
    expect(c.plan[0]!.values).toEqual(['Whitening', 'Crown: full mouth']);
    expect(c.justify[justifyKey(ROW, 'Crown: full mouth')]).toBe('Generalised wear');
    expect(c.justify[justifyKey(ROW, OLD)]).toBeUndefined();
    expect(next._applied).toEqual({ crown: 'Crown: full mouth' });
  });

  it('a chip the dentist reworded is left alone and forgotten', () => {
    const plan = planOn(MOUTH, 'crown', applied(OLD));
    const c = caseWith(plan, ['Crowns for everything']);
    const next = syncAppliedChips(c, plan, ctx);
    expect(c.plan[0]!.values).toEqual(['Crowns for everything']);
    expect(next._applied).toBeUndefined();
  });

  it('a chip the dentist deleted is not brought back, and the old chip is never kept next to the same words', () => {
    const plan = planOn(MOUTH, 'crown', applied(OLD));
    const gone = caseWith(plan, []);
    syncAppliedChips(gone, plan, ctx);
    expect(gone.plan[0]!.values).toEqual([]);
    const typed = caseWith(plan, [OLD, 'Crown: full mouth']);
    syncAppliedChips(typed, plan, ctx);
    expect(typed.plan[0]!.values).not.toContain(OLD);
    expect(typed.plan[0]!.values.filter((v) => v === 'Crown: full mouth')).toHaveLength(1);
  });

  it('goes back to numbers when the teeth stop being a group', () => {
    const c = caseWith(planOn(MOUTH, 'crown', applied('Crown: full mouth')), ['Crown: full mouth']);
    syncAppliedChips(c, planOn(MOUTH.slice(1), 'crown', applied('Crown: full mouth')), ctx);
    expect(c.plan[0]!.values[0]).toMatch(/^Crown: 17, 16/);
  });

  it('keeps a dismissed chip dismissed while its words change (the id holds the text)', () => {
    const plan = planOn(MOUTH, 'crown');
    const was = planSuggestions(plan, 'FDI', 'en', 'prostho');
    const now = planSuggestions(plan, 'FDI', 'en', 'prostho', undefined, 'permanent');
    expect(now[0]!.id).not.toBe(was[0]!.id);
    const dismissed = { ...plan, _dismissed: [was[0]!.id] };
    expect(pruneDismissed(dismissed, now)._dismissed).toBeUndefined(); // without the renaming it is lost
    const renamed = legacyIds(plan, 'FDI', 'en', 'prostho', undefined, 'permanent');
    expect(pruneDismissed(dismissed, now, renamed)._dismissed).toEqual([now[0]!.id]);
    expect(suggestionId({ target: 'plan', text: 'Crown: full mouth', hint: now[0]!.hint })).toBe(now[0]!.id);
  });
});
