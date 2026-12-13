import { describe, expect, it } from 'vitest';
import { markKey, setShowFor, setStepFor } from '@/features/cases/journey';
import { buildPreviewContext } from './context';
import { CHIP_DASH, chipFor, chipText, journeyOutline, planJourney, planSteps, withForItems } from './journeyPlan';
import { deckLabels } from './labels';
import { journeyCase } from './preview/fixtures';

/** "Show what each step is for": the files say which problem a step is for only when the dentist switched it on, in the deck's language. */
function caseOf(on: boolean, lang: 'en' | 'ar' = 'en') {
  const f = journeyCase('ortho', {});
  const first = f.c.steps['0']![0]!.text;
  const second = f.c.steps['0']![1]!.text;
  const third = f.c.steps['1']?.[0]?.text ?? f.c.steps['0']![2]!.text;
  f.c.widgets = {}; // no records: the problems are the two typed ones
  f.c.problem = { '0': [{ text: 'Upper crowding', hl: false }], '1': [{ text: 'Increased overjet', hl: false }] };
  f.c.output = { ...f.c.output, lang };
  let j = setStepFor(f.c.journey, 'p:0', first, ['c:upper crowding']);
  j = setStepFor(j, 'p:0', second, ['c:upper crowding', 'c:increased overjet']);
  j = setStepFor(j, f.c.steps['1']?.[0] ? 'p:1' : 'p:0', third, ['*']);
  f.c.journey = setShowFor(j, on);
  return { ...f, first, second, third, thirdStage: f.c.steps['1']?.[0] ? 'p:1' : 'p:0' };
}

describe('the files say what each step is for, when it is switched on', () => {
  it('prints "for <problem>" after the step in the journey chips, with the status after it, and "for the whole treatment" for a step for all of it', () => {
    const f = caseOf(true);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const chips = planJourney(ctx).flatMap((p) => p.rows.flatMap((r) => r.chips));
    const one = chips.find((c) => c.text === f.first)!;
    expect(chipText(one)).toContain(`${f.first}${CHIP_DASH}for Upper crowding`);
    const two = chips.find((c) => c.text === f.second)!;
    expect(two.suffix.startsWith('for Upper crowding and Increased overjet')).toBe(true);
    expect(chips.find((c) => c.text === f.third)!.suffix.startsWith('for the whole treatment')).toBe(true);
  });

  it('the web page\'s journey outline carries the same words', () => {
    const f = caseOf(true);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const chips = journeyOutline(ctx).flatMap((s) => s.chips);
    expect(chips.find((c) => c.text === f.first)!.suffix).toContain('for Upper crowding');
  });

  it('the plain steps table prints it after the step too (the cover\'s small table does not)', () => {
    const f = caseOf(true);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const items = planSteps(ctx).flatMap((p) => p.phases.flatMap((x) => x.phase.items.map((i) => i.text)));
    expect(items).toContain(`${f.first}${CHIP_DASH}for Upper crowding`);
    expect(ctx.phases.flatMap((p) => p.items.map((i) => i.text))).toContain(f.first);
  });

  it('prints nothing with the switch off, and the phases are exactly what they were', () => {
    const f = caseOf(false);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.phases.every((p) => p.forText === undefined)).toBe(true);
    const chips = planJourney(ctx).flatMap((p) => p.rows.flatMap((r) => r.chips));
    expect(chips.some((c) => c.suffix.includes('for '))).toBe(false);
    expect(chips.find((c) => c.text === f.first)!.text).toBe(f.first);
  });

  it('prints nothing when the owner switched the journey off for everybody', () => {
    const f = caseOf(true);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos, { journey: false });
    expect(ctx.phases.every((p) => p.forText === undefined)).toBe(true);
  });

  it('a step nobody linked says nothing', () => {
    const f = caseOf(true);
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const linked = new Set([markKey('p:0', f.first), markKey('p:0', f.second), markKey(f.thirdStage, f.third)]);
    const unlinked = ctx.phases.flatMap((p) => p.steps.filter((s) => !linked.has(`${p.id}|${s.key}`)));
    expect(unlinked.length).toBeGreaterThan(0);
    expect(ctx.phases.flatMap((p) => Object.keys(p.forText ?? {}))).toHaveLength(3);
  });

  it('is said in the deck language: Arabic words, no brackets', () => {
    const f = caseOf(true, 'ar');
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    const all = ctx.phases.flatMap((p) => Object.values(p.forText ?? {}));
    expect(all.some((x) => x.startsWith('لعلاج'))).toBe(true);
    expect(all).toContain('لكامل العلاج');
    expect(all.join('')).not.toMatch(/[()]/);
  });

  it('chipFor puts the problem before the date; withForItems leaves a phase with nothing to say as it is', () => {
    const L = deckLabels('en');
    expect(chipFor({ key: 'k', text: 'Bonding', hl: false, status: 'planned', doneAt: null }, L, 'en', 'for Crowding').suffix).toBe('for Crowding');
    expect(chipFor({ key: 'k', text: 'Bonding', hl: false, status: 'done', doneAt: null }, L, 'en', 'for Crowding').suffix).toBe(`for Crowding${CHIP_DASH}Done`);
    const plain = { items: [{ text: 'a', hl: false }], steps: [], forText: undefined } as never;
    expect(withForItems(plain)).toBe(plain);
  });
});
