import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { cycleMark, deriveJourney, writeJourney } from '@/features/cases/journey';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { BUILTIN_TREE } from './builtinTree';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from './planModel';
import { applyPlanChip, commitPlanChart, planSuggestions, writeNewLines } from './planSuggest';

const tree = BUILTIN_TREE;
const empty = (): ToothPlanData => ({ formatVersion: 1, teeth: {} });
const withItems = (items: Array<[string, string[]]>, base: ToothPlanData = empty()): ToothPlanData => items.reduce((p, [item, teeth]) => applyPlanItem(p, teeth, item, true, tree), base);
const auto = { lang: 'en' as const };
const ctx = { lang: 'en' as const, system: 'FDI' as const, specialtyId: 'prostho', tree, dentition: 'permanent' as const, auto };
const ROW = 'Prosthesis type';

const c = (): CaseRecord => useEditor.getState().c!;
const plan = () => parseToothPlan(c().widgets.teethPlan, tree);
const rowValues = (label = ROW) => c().plan.find((r) => r.label === label)?.values ?? [];
const steps = () => deriveJourney(c(), getSpecialty('prostho')).stages.flatMap((s) => s.steps.map((x) => [x.text, x.status] as const));

beforeAll(async () => {
  await openUserDb('plan-decide-test');
});
afterAll(() => deleteUserDb('plan-decide-test'));
afterEach(async () => {
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

function start(over: (c: CaseRecord) => void = () => undefined) {
  const base = blankCase(getSpecialty('prostho'));
  over(base);
  useEditor.setState({ c: base, photos: [], past: [], future: [], save: 'saved' });
}
const choose = (p: ToothPlanData, withAuto = true) => commitPlanChart(p, withAuto ? ctx : { ...ctx, auto: undefined });

describe('choosing a treatment writes its line and its step in one update', () => {
  it('writes the plan line (what the "Suggested for this case" chip would have added) and the step, remembered, with ONE undo', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    expect(rowValues()).toContain('Crown: 16');
    expect(plan()._applied).toEqual({ crown: 'Crown: 16' });
    expect(steps()).toEqual([['Crown: 16', 'planned']]);
    expect(useEditor.getState().past).toHaveLength(1);
    useEditor.getState().undo();
    expect(rowValues()).not.toContain('Crown: 16');
    expect(steps()).toEqual([]);
    expect(c().widgets.teethPlan).toBeUndefined();
  });

  it('keeps the line and the step in step with the teeth, and takes both back when the treatment leaves the tooth', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    choose(withItems([['crown', ['16', '26']]], plan()));
    expect(rowValues()).toContain('Crown: 16, 26');
    expect(rowValues()).not.toContain('Crown: 16');
    expect(steps().map((x) => x[0]).sort()).toEqual(['Crown: 16', 'Crown: 26']); // 26 is chosen later: its own step
    choose({ ...plan(), teeth: {} });
    expect(rowValues()).not.toContain('Crown: 16, 26');
    expect(steps()).toEqual([]);
    expect(plan()._applied).toBeUndefined();
  });

  it('never writes a line he deleted, nor overwrites one he reworded, while the treatment stays planned', () => {
    start();
    choose(withItems([['crown', ['16']], ['rct', ['26']]]));
    expect(rowValues()).toEqual(expect.arrayContaining(['Crown: 16']));
    // he deletes the crown line and rewords the root canal line
    useEditor.getState().update((d) => {
      for (const r of d.plan) r.values = r.values.filter((v) => v !== 'Crown: 16').map((v) => (v === 'Root canal: 26' ? 'RCT with a new file' : v));
    });
    // the next change of the chart (a tooth added to each) touches both treatments
    choose(withItems([['crown', ['17']], ['rct', ['27']]], plan()));
    const lines = c().plan.flatMap((r) => r.values);
    expect(lines).not.toContain('Crown: 16, 17');
    expect(lines.some((v) => v.startsWith('Crown:'))).toBe(false); // not written again
    expect(lines).toContain('RCT with a new file'); // not overwritten
    expect(lines).not.toContain('Root canal: 26, 27');
    expect(plan()._lineOff?.sort()).toEqual(['crown', 'rct']);
    expect(plan()._applied).toBeUndefined();
    // the steps are still made: the line is his, the step is the app's
    expect(steps().map((x) => x[0]).sort()).toEqual(['Crown: 16', 'Crown: 17', 'Root canal: 26', 'Root canal: 27']);
  });

  it('forgets that a line was his when the treatment leaves the chart: planned again later, it is written again', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    useEditor.getState().update((d) => {
      for (const r of d.plan) r.values = r.values.filter((v) => v !== 'Crown: 16');
    });
    choose(withItems([['crown', ['17']]], plan())); // the deletion is noticed now
    expect(plan()._lineOff).toEqual(['crown']);
    choose({ ...plan(), teeth: {} });
    expect(plan()._lineOff).toBeUndefined();
    choose(withItems([['crown', ['36']]], plan()));
    expect(rowValues()).toContain('Crown: 36');
  });

  it('never doubles a line he typed with the same words', () => {
    start((x) => {
      x.plan = [{ id: 'r1', label: ROW, values: ['Crown: 16'] }];
    });
    choose(withItems([['crown', ['16']]]));
    expect(rowValues().filter((v) => v === 'Crown: 16')).toHaveLength(1);
    expect(plan()._applied).toBeUndefined(); // his line, not the app's
    expect(steps()).toEqual([['Crown: 16', 'planned']]);
  });

  it('does not touch a treatment that was planned before and gained nothing (an older case is not rewritten)', () => {
    start((x) => {
      x.widgets = { teethPlan: withItems([['crown', ['16']]]) };
    });
    choose(withItems([['rct', ['26']]], plan())); // another treatment changes
    expect(rowValues().some((v) => v.startsWith('Crown'))).toBe(false);
    expect(steps().map((x) => x[0])).toEqual(['Root canal: 26']);
  });

  it('a ticked step stays when the treatment is taken off, and a tooth planned later gets an open step of its own', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    const at = deriveJourney(c(), getSpecialty('prostho')).stages.find((s) => s.steps.length)!.id;
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, at, 'Crown: 16', 1)));
    choose(withItems([['crown', ['16', '17']]], plan()));
    expect(steps().filter((x) => x[0].startsWith('Crown')).sort()).toEqual([['Crown: 16', 'done'], ['Crown: 17', 'planned']]);
    choose({ ...plan(), teeth: {} });
    expect(steps()).toEqual([['Crown: 16', 'done']]); // history stays; the open step went with its tooth
  });

  it('with the connected flow off, nothing is written by itself: the chart keeps its strip and writes only what is tapped (the earlier ten steps)', () => {
    start();
    choose(withItems([['crown', ['16']]]), false);
    expect(rowValues()).not.toContain('Crown: 16');
    expect(steps()).toEqual([]);
    const sp = getSpecialty('prostho');
    const chip = planSuggestions(plan(), 'FDI', 'en', 'prostho', tree, 'permanent')[0]!;
    expect(applyPlanChip(chip, sp, { lang: 'en', system: 'FDI', tree })).toBe(true);
    expect(rowValues()).toContain('Crown: 16');
    expect(steps()).toEqual([]); // the steps strip is the dentist's tap, as before
  });

  it('a line asked for by hand (the strip) is the app\'s again: its "his own" mark goes', () => {
    start();
    const sp = getSpecialty('prostho');
    const p = { ...withItems([['crown', ['16']]]), _lineOff: ['crown'] } as ToothPlanData;
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teethPlan: p } } }));
    const chip = planSuggestions(plan(), 'FDI', 'en', 'prostho', tree, 'permanent')[0]!;
    applyPlanChip(chip, sp, { lang: 'en', system: 'FDI', tree });
    expect(plan()._lineOff).toBeUndefined();
    expect(plan()._applied).toEqual({ crown: 'Crown: 16' });
  });

  it('moves the reason of a line with it when its teeth change', () => {
    start();
    choose(withItems([['crown', ['16']]]));
    useEditor.getState().update((d) => {
      d.justify[justifyKey(ROW, 'Crown: 16')] = 'Open margin';
    });
    choose(withItems([['crown', ['26']]], plan()));
    expect(c().justify[justifyKey(ROW, 'Crown: 16, 26')]).toBe('Open margin');
  });

  it('writeNewLines alone writes nothing for an option that gained no tooth', () => {
    start();
    const p = withItems([['crown', ['16']]]);
    let out: ToothPlanData | undefined;
    useEditor.getState().update((d) => {
      out = writeNewLines(d, getSpecialty('prostho'), p, p, ctx);
    });
    expect(out).toBe(p);
    expect(rowValues()).not.toContain('Crown: 16');
  });
});
