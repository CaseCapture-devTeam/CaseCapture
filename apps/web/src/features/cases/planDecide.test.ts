// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { cycleMark, deriveJourney, markKey, setStepPhotos, setStepTeeth, stepTeethOf, writeJourney } from './journey';
import { confirmStep, ensureSteps, gainedTeeth, moveStep, stepsOfOption, suggestionFor } from './planDecide';
import { syncPlanSteps } from './planSteps';

const tree = BUILTIN_TREE;
const sp = BUILT_IN_SPECIALTIES.prostho!;
const opts = { lang: 'en' as const, system: 'FDI' as const };
const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });

function planWith(items: Array<[string, string[]]>, base: ToothPlanData = empty()): ToothPlanData {
  let p = base;
  for (const [item, teeth] of items) p = applyPlanItem(p, teeth, item, true, tree);
  return p;
}
const caseOf = (p: ToothPlanData | undefined, over: Partial<CaseRecord> = {}): CaseRecord => ({ specialty: 'prostho', steps: {}, plan: [], justify: {}, widgets: p ? { teethPlan: p } : {}, ...over }) as CaseRecord;
const planOf = (c: CaseRecord) => parseToothPlan(c.widgets?.teethPlan, tree);
const stages = (c: CaseRecord) => deriveJourney(c, sp).stages;
const stepsOf = (c: CaseRecord) => stages(c).flatMap((s) => s.steps.map((x) => ({ stage: s.id, text: x.text, status: x.status, teeth: x.teeth })));

/** The chart moves from `before` to `after`: the same thing the chart's commit does, steps part only. */
function choose(c: CaseRecord, after: ToothPlanData): CaseRecord {
  const before = planOf(c);
  let next: CaseRecord = { ...c, widgets: { ...c.widgets, teethPlan: after } };
  next = syncPlanSteps(next, sp, tree, { system: 'FDI' });
  return ensureSteps(next, sp, tree, gainedTeeth(before, planOf(next), tree), opts);
}

describe('gainedTeeth', () => {
  it('names the teeth each option gained, in chart order, and leaves out what gained nothing or lost teeth', () => {
    const before = planWith([['crown', ['16', '26']], ['rct', ['36']]]);
    const after = planWith([['crown', ['16', '17']], ['rct', ['36']], ['implant', ['46']]]);
    expect(gainedTeeth(before, after, tree)).toEqual([{ item: 'crown', teeth: ['17'] }, { item: 'implant', teeth: ['46'] }]);
  });
});

describe('ensureSteps: every treatment chosen has its step', () => {
  it('puts a treatment in its stage when that is sure, and the record carries no mark', () => {
    const c = choose(caseOf(undefined), planWith([['crown', ['16']]]));
    const s = suggestionFor(c, sp, tree, 'crown', ['16'], opts)!;
    expect(s.sure).toBe(true);
    expect(stepsOf(c).map((x) => [x.stage, x.text])).toEqual([[s.suggestion.stageId, 'Crown: 16']]);
    expect(planOf(c)._steps!['crown@16']!.guess).toBeUndefined();
  });

  it('puts a treatment whose stage is only a guess in the best guess, marked "check stage"', () => {
    const c = choose(caseOf(undefined), planWith([['implant', ['46']]]));
    const made = stepsOf(c).filter((x) => x.text.startsWith('Implant'));
    expect(made).toHaveLength(1); // never left as a suggestion to pick up
    const rec = planOf(c)._steps!['implant@46']!;
    expect(rec.stage).toBe(made[0]!.stage);
    expect(rec.guess).toBe(true);
    expect(stepsOfOption(c, sp, tree, 'implant', ['46'])[0]!.guess).toBe(true);
  });

  it('teeth chosen together are one step, a tooth chosen later is its own (it never joins), and "Other" makes none', () => {
    let c = choose(caseOf(undefined), planWith([['crown', ['16', '26']]]));
    c = choose(c, planWith([['crown', ['16', '26', '36']]], planOf(c)));
    c = choose(c, planWith([['other', ['11']]], planOf(c)));
    expect(stepsOf(c).map((x) => [x.text, x.teeth])).toEqual([['Crown: 16, 26', ['16', '26']], ['Crown: 36', ['36']]]);
  });

  it('words a group by its name: "Crown: full mouth"', () => {
    const mouth = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
    const c = choose(caseOf(undefined), planWith([['crown', mouth]]));
    expect(stepsOf(c).map((x) => x.text)).toEqual(['Crown: full mouth']);
  });

  it('does nothing for a treatment that gained nothing: what was planned before is not rewritten', () => {
    const planned = caseOf(planWith([['crown', ['16']]]));
    const same = ensureSteps(planned, sp, tree, gainedTeeth(planOf(planned), planOf(planned), tree), opts);
    expect(same).toBe(planned);
    expect(stepsOf(same)).toEqual([]);
  });

  it('never joins an open step the dentist wrote: a tooth that such a step already holds gets no second one', () => {
    let c = caseOf(undefined, { steps: { '0': [{ text: 'Crown prep', hl: false }] } });
    const stage = stages(c)[0]!.id;
    writeJourney(c, setStepTeeth(c.journey, stage, 'Crown prep', ['16']));
    c = choose(c, planWith([['crown', ['16', '26']]]));
    const texts = stepsOf(c).map((x) => x.text);
    expect(texts).toContain('Crown prep');
    expect(texts).toContain('Crown: 26'); // 16 is already in an open step that names the crown
    expect(texts).not.toContain('Crown: 16');
  });

  it('a ticked step is history: a new tooth gets its own open step, and so does the same tooth planned again', () => {
    let c = choose(caseOf(undefined), planWith([['crown', ['16']]]));
    const at = stages(c).find((s) => s.steps.some((x) => x.text === 'Crown: 16'))!.id;
    c = { ...c };
    writeJourney(c, cycleMark(c.journey, at, 'Crown: 16', 1)); // ticked
    // a new tooth
    c = choose(c, planWith([['crown', ['17']]], planOf(c)));
    const crowns = (list: CaseRecord) => stepsOf(list).filter((x) => x.text.startsWith('Crown')).map((x) => [x.text, x.status, x.teeth]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(crowns(c)).toEqual([
      ['Crown: 16', 'done', ['16']],
      ['Crown: 17', 'planned', ['17']], // a stage that is done is skipped: the new step may be in a later stage, but it is its own and open
    ]);
    // the ticked tooth taken off and planned again: the ticked step stays as it was and a new open one follows
    let again = choose(c, planWith([['crown', ['17']]], { ...planOf(c), teeth: {} }));
    again = choose(again, planWith([['crown', ['16', '17']]], planOf(again)));
    expect(stepsOf(again).filter((x) => x.text.startsWith('Crown: 16')).map((x) => [x.text, x.status]).sort()).toEqual([
      ['Crown: 16', 'done'], // the ticked step is exactly as it was
      ['Crown: 16', 'planned'], // and the tooth planned again has an open one of its own (in another stage: this one is finished)
    ]);
  });

  it('the same wording as a ticked step in a stage that is still open gets a counter and is open', () => {
    const stageId = suggestionFor(caseOf(planWith([['crown', ['16']]])), sp, tree, 'crown', ['16'], opts)!.suggestion.stageId;
    let c = caseOf(planWith([['crown', ['26']]]), { steps: { [stageId.slice(2)]: [{ text: 'Crown: 16', hl: false }, { text: 'Seat it', hl: false }] } });
    writeJourney(c, setStepTeeth(cycleMark(c.journey, stageId, 'Crown: 16', 1), stageId, 'Crown: 16', ['16']));
    c = choose(c, planWith([['crown', ['16']]], planOf(c)));
    expect(stepsOf(c).filter((x) => x.stage === stageId).map((x) => [x.text, x.status])).toEqual([
      ['Crown: 16', 'done'],
      ['Seat it', 'planned'],
      ['Crown: 16 (2)', 'planned'],
    ]);
  });

  it('taking the treatment off the tooth takes back what was made, but only an open step (a ticked one is history)', () => {
    let c = choose(caseOf(undefined), planWith([['crown', ['16']], ['implant', ['46']]]));
    const at = stages(c).find((s) => s.steps.some((x) => x.text === 'Crown: 16'))!.id;
    c = { ...c };
    writeJourney(c, cycleMark(c.journey, at, 'Crown: 16', 1));
    c = choose(c, { ...planOf(c), teeth: {} }); // everything taken off
    expect(stepsOf(c).map((x) => [x.text, x.status])).toEqual([['Crown: 16', 'done']]); // the open implant step went, the ticked one stayed
  });
});

describe('moveStep: the stage of an open step', () => {
  const made = () => {
    const c = choose(caseOf(undefined), planWith([['implant', ['46']]]));
    const from = stages(c).find((s) => s.steps.some((x) => x.text === 'Implant: 46'))!;
    const to = stages(c).find((s) => s.id !== from.id)!;
    return { c, from, to };
  };

  it('moves the open step (with its teeth and photos), clears the "check stage" mark and follows the record', () => {
    const { c: start, from, to } = made();
    expect(planOf(start)._steps!['implant@46']!.guess).toBe(true);
    const c = { ...start };
    writeJourney(c, setStepPhotos(c.journey, from.id, 'Implant: 46', [{ id: 'ph1', role: 'during' }]));
    const next = moveStep(c, sp, tree, { stageId: from.id, text: 'Implant: 46' }, to.id);
    expect(stages(next).find((s) => s.id === from.id)!.steps.map((x) => x.text)).not.toContain('Implant: 46');
    const moved = stages(next).find((s) => s.id === to.id)!.steps.find((x) => x.text === 'Implant: 46')!;
    expect(moved.teeth).toEqual(['46']);
    expect(moved.photos.map((p) => p.id)).toEqual(['ph1']);
    const rec = planOf(next)._steps!['implant@46']!;
    expect(rec.stage).toBe(to.id);
    expect(rec.guess).toBeUndefined();
    expect(stepTeethOf(next.journey, markKey(from.id, 'Implant: 46'))).toEqual([]);
    // a step with a photo has been worked on: taking the tooth off the plan leaves it
    const gone = syncPlanSteps({ ...next, widgets: { ...next.widgets, teethPlan: { ...planOf(next), teeth: {} } } }, sp, tree);
    expect(stepsOf(gone).map((x) => x.text)).toEqual(['Implant: 46']);
  });

  it('the moved step still follows the plan: taking the tooth off takes it out of its new stage', () => {
    const { c, from, to } = made();
    const next = moveStep(c, sp, tree, { stageId: from.id, text: 'Implant: 46' }, to.id);
    const gone = syncPlanSteps({ ...next, widgets: { ...next.widgets, teethPlan: { ...planOf(next), teeth: {} } } }, sp, tree);
    expect(stepsOf(gone)).toEqual([]);
  });

  it('choosing the stage it is in only confirms it', () => {
    const { c, from } = made();
    const next = confirmStep(c, tree, from.id, 'Implant: 46');
    expect(planOf(next)._steps!['implant@46']!.guess).toBeUndefined();
    expect(stepsOf(next)).toEqual(stepsOf(c));
    expect(moveStep(c, sp, tree, { stageId: from.id, text: 'Implant: 46' }, from.id)).toEqual(next);
  });

  it('never moves a step that is ticked or skipped, nor to a stage the case does not have, and never joins a step of the same words', () => {
    const { c, from, to } = made();
    const ticked = { ...c };
    writeJourney(ticked, cycleMark(ticked.journey, from.id, 'Implant: 46', 1));
    expect(moveStep(ticked, sp, tree, { stageId: from.id, text: 'Implant: 46' }, to.id)).toBe(ticked);
    expect(moveStep(c, sp, tree, { stageId: from.id, text: 'Implant: 46' }, 'p:99')).toBe(c);
    const twin = caseOf(planOf(c), { steps: { ...c.steps, [to.id.slice(2)]: [{ text: 'Implant: 46', hl: false }] }, journey: c.journey });
    const next = moveStep(twin, sp, tree, { stageId: from.id, text: 'Implant: 46' }, to.id);
    expect(stages(next).find((s) => s.id === to.id)!.steps.map((x) => x.text)).toEqual(['Implant: 46', 'Implant: 46 (2)']);
  });
});

describe('moveStep: a place in the new stage, and ticked or skipped steps that move too', () => {
  const hand = () =>
    caseOf(undefined, {
      steps: {
        '0': [{ text: 'Scale', hl: true }, { text: 'Polish', hl: false }],
        '1': [{ text: 'X', hl: false }, { text: 'Y', hl: false }, { text: 'Z', hl: false }],
      },
    });
  const [a, b] = ((c) => [stages(c)[0]!.id, stages(c)[1]!.id] as const)(hand());
  const names = (c: CaseRecord, id: string) => stages(c).find((s) => s.id === id)!.steps.map((x) => x.text);
  const from = { stageId: a, text: 'Scale' };
  const done = (c: CaseRecord, text = 'Scale', at = 1_700_000_000_000) => {
    const next = { ...c };
    writeJourney(next, cycleMark(next.journey, a, text, at));
    return next;
  };

  it('puts the step at the place asked for among the steps of the new stage: first, middle, last; a place out of range is clamped', () => {
    expect(names(moveStep(hand(), sp, tree, from, b, { at: 0 }), b)).toEqual(['Scale', 'X', 'Y', 'Z']);
    expect(names(moveStep(hand(), sp, tree, from, b, { at: 1 }), b)).toEqual(['X', 'Scale', 'Y', 'Z']);
    expect(names(moveStep(hand(), sp, tree, from, b, { at: 3 }), b)).toEqual(['X', 'Y', 'Z', 'Scale']);
    expect(names(moveStep(hand(), sp, tree, from, b, { at: 99 }), b)).toEqual(['X', 'Y', 'Z', 'Scale']);
    expect(names(moveStep(hand(), sp, tree, from, b, { at: -4 }), b)).toEqual(['Scale', 'X', 'Y', 'Z']);
    expect(names(moveStep(hand(), sp, tree, from, b, { at: Number.NaN }), b)).toEqual(['X', 'Y', 'Z', 'Scale']);
    expect(names(moveStep(hand(), sp, tree, from, b), b)).toEqual(['X', 'Y', 'Z', 'Scale']); // no place: the end, as before
    expect(names(moveStep(hand(), sp, tree, from, b, { at: 1 }), a)).toEqual(['Polish']);
  });

  it('a step the dentist wrote moves like any other, and keeps its highlight', () => {
    const next = moveStep(hand(), sp, tree, from, b, { at: 2 });
    expect(stages(next).find((s) => s.id === b)!.steps.map((x) => [x.text, x.hl])).toEqual([['X', false], ['Y', false], ['Scale', true], ['Z', false]]);
  });

  it('a ticked step moves only when asked to, and takes its tick and its date with it', () => {
    const ticked = done(hand());
    expect(moveStep(ticked, sp, tree, from, b)).toBe(ticked);
    expect(moveStep(ticked, sp, tree, from, b, { at: 0 })).toBe(ticked);
    const next = moveStep(ticked, sp, tree, from, b, { closed: true, at: 1 });
    const moved = stages(next).find((s) => s.id === b)!.steps;
    expect(moved.map((x) => [x.text, x.status, x.doneAt])).toEqual([['X', 'planned', null], ['Scale', 'done', 1_700_000_000_000], ['Y', 'planned', null], ['Z', 'planned', null]]);
    expect(names(next, a)).toEqual(['Polish']);
    expect(Object.keys(next.journey?.marks ?? {})).toEqual([markKey(b, 'Scale')]); // nothing is left behind under the old stage
  });

  it('a step an older version left as skipped moves with its mark too', () => {
    const skipped = { ...hand() };
    writeJourney(skipped, { ...(skipped.journey ?? { v: 1 }), marks: { [markKey(a, 'Scale')]: { s: 'skipped' } } }); // a tap can no longer make this
    const next = moveStep(skipped, sp, tree, from, b, { closed: true });
    expect(stages(next).find((s) => s.id === b)!.steps.at(-1)).toMatchObject({ text: 'Scale', status: 'skipped', doneAt: null });
    expect(Object.keys(next.journey?.marks ?? {})).toEqual([markKey(b, 'Scale')]);
  });

  it('the photos and the teeth of a ticked step go with it', () => {
    const c = done(hand());
    writeJourney(c, setStepTeeth(setStepPhotos(c.journey, a, 'Scale', [{ id: 'ph1', role: 'during' }]), a, 'Scale', ['16', '17']));
    const next = moveStep(c, sp, tree, from, b, { closed: true });
    const moved = stages(next).find((s) => s.id === b)!.steps.find((x) => x.text === 'Scale')!;
    expect(moved).toMatchObject({ status: 'done', teeth: ['17', '16'] }); // chart order
    expect(moved.photos.map((p) => p.id)).toEqual(['ph1']);
    expect(stepTeethOf(next.journey, markKey(a, 'Scale'))).toEqual([]);
  });

  it('never joins a step of the same words: the moved one gets a counter, and its tick follows the new words', () => {
    const twin = caseOf(undefined, { steps: { '0': [{ text: 'Scale', hl: false }], '1': [{ text: 'Scale', hl: false }, { text: 'Y', hl: false }] } });
    const ticked = done(twin);
    const next = moveStep(ticked, sp, tree, from, b, { closed: true, at: 0 });
    expect(stages(next).find((s) => s.id === b)!.steps.map((x) => [x.text, x.status])).toEqual([['Scale (2)', 'done'], ['Scale', 'planned'], ['Y', 'planned']]);
    expect(Object.keys(next.journey?.marks ?? {})).toEqual([markKey(b, 'Scale (2)')]);
  });

  it('a mark the new stage already holds for those words (left over) gives way to the one of the moved step', () => {
    const c = done(hand());
    writeJourney(c, { ...c.journey!, marks: { ...c.journey!.marks, [markKey(b, 'Scale')]: { s: 'skipped' } } });
    const next = moveStep(c, sp, tree, from, b, { closed: true });
    expect(next.journey?.marks?.[markKey(b, 'Scale')]).toEqual({ s: 'done', at: 1_700_000_000_000 });
  });

  it('the record of the chart follows a ticked step: its stage and its words', () => {
    const { c: start, from: f, to } = (() => {
      const c0 = choose(caseOf(undefined), planWith([['implant', ['46']]]));
      const fr = stages(c0).find((s) => s.steps.some((x) => x.text === 'Implant: 46'))!;
      return { c: c0, from: fr, to: stages(c0).find((s) => s.id !== fr.id)! };
    })();
    const c = { ...start };
    writeJourney(c, cycleMark(c.journey, f.id, 'Implant: 46', 5));
    const next = moveStep(c, sp, tree, { stageId: f.id, text: 'Implant: 46' }, to.id, { closed: true, at: 0 });
    const rec = planOf(next)._steps!['implant@46']!;
    expect(rec.stage).toBe(to.id);
    expect(rec.guess).toBeUndefined();
    expect(stages(next).find((s) => s.id === to.id)!.steps[0]).toMatchObject({ text: 'Implant: 46', status: 'done', doneAt: 5, teeth: ['46'] });
  });

  it('the stage it is in behaves as today (it only confirms), and a stage the case does not have changes nothing, ticked or not', () => {
    const c = done(hand());
    expect(moveStep(c, sp, tree, from, a, { closed: true, at: 0 })).toBe(c);
    expect(moveStep(c, sp, tree, from, 'p:99', { closed: true })).toBe(c);
    expect(moveStep(hand(), sp, tree, { stageId: a, text: 'Nope' }, b, { closed: true })).toEqual(hand());
  });
});

describe('stepsOfOption', () => {
  it('finds the steps made for an option and, in older cases, the steps whose words name it and that hold its teeth', () => {
    let c = caseOf(planWith([['crown', ['16']], ['rct', ['26']]]), { steps: { '0': [{ text: 'Crown prep', hl: false }] } });
    const stage = stages(c)[0]!.id;
    writeJourney(c, setStepTeeth(c.journey, stage, 'Crown prep', ['16']));
    expect(stepsOfOption(c, sp, tree, 'crown', ['16']).map((x) => x.text)).toEqual(['Crown prep']);
    expect(stepsOfOption(c, sp, tree, 'rct', ['26'])).toEqual([]); // nothing made, nothing named: "No step yet"
    c = choose(c, planWith([['rct', ['26', '36']]], planOf(c)));
    expect(stepsOfOption(c, sp, tree, 'rct', ['26', '36']).map((x) => x.text)).toEqual(['Root canal: 36']);
  });
});
