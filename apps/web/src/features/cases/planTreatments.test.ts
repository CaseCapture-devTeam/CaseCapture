import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import type { LearnedItem } from '@/storage/db';
import { blankCase } from './repo';
import { deriveJourney } from './journey';
import { ensureSteps } from './planDecide';
import { addMissingSteps, cleanReason, lineOfGroup, planTreatments, reasonChips, reasonCount, treatmentsOn, withReasons, withoutStep } from './planTreatments';

const tree = BUILTIN_TREE;
const sp = getSpecialty('prostho');
const opts = { lang: 'en' as const, system: 'FDI' as const };
const ROW = 'Prosthesis type';
const withItems = (items: Array<[string, string[]]>): ToothPlanData => items.reduce((p, [item, teeth]) => applyPlanItem(p, teeth, item, true, tree), { formatVersion: 1, teeth: {} } as ToothPlanData);

function caseWith(p: ToothPlanData, values: string[] = [], extra: Partial<ToothPlanData> = {}): CaseRecord {
  const c = blankCase(sp);
  c.widgets = { teethPlan: { ...p, ...extra } };
  c.plan = [{ id: 'r1', label: ROW, values }];
  return c;
}

describe('planTreatments: what each planned treatment became', () => {
  it('tells its name, teeth, step (made for it), line and reason', () => {
    let c = caseWith(withItems([['crown.zirconia', ['22']]]), ['Crown · zirconia: 22'], { _applied: { 'crown.zirconia@22': 'Crown · zirconia: 22' } });
    c.justify[justifyKey(ROW, 'Crown · zirconia: 22')] = 'Open margin; Aesthetics';
    c = ensureSteps(c, sp, tree, [{ item: 'crown.zirconia', teeth: ['22'] }], opts);
    const [t] = planTreatments(c, sp, tree, opts);
    expect(t).toMatchObject({ item: 'crown.zirconia', name: 'Crown · zirconia', label: 'Crown · zirconia: 22', teeth: ['22'], needsStep: false });
    expect(t!.steps.map((x) => x.text)).toEqual(['Crown · zirconia: 22']);
    expect(t!.groups).toHaveLength(1);
    expect(t!.groups[0]).toMatchObject({ key: 'crown.zirconia@22', teeth: ['22'], label: 'Crown · zirconia: 22', reasons: ['Open margin', 'Aesthetics'] });
    expect(t!.groups[0]!.line).toMatchObject({ row: ROW, text: 'Crown · zirconia: 22', key: justifyKey(ROW, 'Crown · zirconia: 22') });
  });

  it('says "no step yet" for a treatment planned before steps were made by themselves, and not for "Other"', () => {
    const c = caseWith(withItems([['crown', ['16']], ['other', ['11']]]));
    const all = planTreatments(c, sp, tree, opts);
    expect(all.map((x) => [x.item, x.needsStep])).toEqual([['crown', true], ['other', false]]);
    expect(withoutStep(all).map((x) => x.item)).toEqual(['crown']);
    expect(treatmentsOn(all, ['16']).map((x) => x.item)).toEqual(['crown']);
  });

  it('a row shows only the steps of ITS teeth: the same treatment planned later on another tooth has its own step, on the other row', () => {
    let c = caseWith(withItems([['rct', ['47']]]));
    c = ensureSteps(c, sp, tree, [{ item: 'rct', teeth: ['47'] }], opts);
    c = { ...c, widgets: { teethPlan: applyPlanItem(c.widgets!.teethPlan as ToothPlanData, ['22'], 'rct', true, tree) } };
    c = ensureSteps(c, sp, tree, [{ item: 'rct', teeth: ['22'] }], opts);
    const all = planTreatments(c, sp, tree, opts);
    expect(all[0]!.steps.map((s) => s.text).sort()).toEqual(['Root canal: 22', 'Root canal: 47']);
    expect(treatmentsOn(all, ['47'])[0]!.steps.map((s) => s.text)).toEqual(['Root canal: 47']);
    expect(treatmentsOn(all, ['22'])[0]!.steps.map((s) => s.text)).toEqual(['Root canal: 22']);
    expect(treatmentsOn(all, ['47', '22'])[0]!.steps).toHaveLength(2);
    expect(treatmentsOn(all, ['47'])[0]!.needsStep).toBe(false);
  });

  it('a line the dentist made his own has nowhere for a reason; a line he typed with the same words is found', () => {
    const line = (c: CaseRecord) => lineOfGroup(c, sp, tree, 'crown', 'crown@16');
    const own = caseWith({ ...withItems([['crown', ['16']]]), _lineOff: ['crown@16'] } as ToothPlanData, ['Crown: 16']);
    expect(line(own)).toBeNull();
    const ownJoined = caseWith({ ...withItems([['crown', ['16']]]), _lineOff: ['crown'] } as ToothPlanData, ['Crown: 16']);
    expect(line(ownJoined)).toBeNull(); // an older mark covers every group of the treatment
    const typed = caseWith(withItems([['crown', ['16']]]), ['Crown: 16']);
    expect(line(typed)?.key).toBe(justifyKey(ROW, 'Crown: 16'));
    const reworded = caseWith(withItems([['crown', ['16']]]), ['Crowns, all of them'], { _applied: { 'crown@16': 'Crown: 16' } });
    expect(line(reworded)).toBeNull();
  });
});

describe('addMissingSteps: "Add its step"', () => {
  it('gives the treatments with no step their step (all their teeth together), and nothing else', () => {
    const c = caseWith(withItems([['crown', ['16', '26']], ['implant', ['46']]]));
    const next = addMissingSteps(c, sp, tree, opts);
    const texts = deriveJourney(next, sp).stages.flatMap((s) => s.steps.map((x) => x.text)).sort();
    expect(texts).toEqual(['Crown: 16, 26', 'Implant: 46']);
    expect(withoutStep(planTreatments(next, sp, tree, opts))).toEqual([]);
    expect(addMissingSteps(next, sp, tree, opts)).toBe(next); // nothing left: nothing changes
    // only the one asked for
    const one = addMissingSteps(c, sp, tree, opts, ['implant']);
    expect(deriveJourney(one, sp).stages.flatMap((s) => s.steps.map((x) => x.text))).toEqual(['Implant: 46']);
  });

  it('never rewrites a step that is there: a treatment with a step is left alone', () => {
    let c = caseWith(withItems([['crown', ['16']]]));
    c = addMissingSteps(c, sp, tree, opts);
    const again = addMissingSteps(c, sp, tree, opts);
    expect(again).toBe(c);
  });
});

describe('reasons', () => {
  const line = { rowId: 'r1', row: ROW, text: 'Crown: 16', key: justifyKey(ROW, 'Crown: 16') };

  it('writes the reasons of a line, joined as "Why this plan" reads them, takes one back, and writes nothing for none', () => {
    const c = caseWith(withItems([['crown', ['16']]]), ['Crown: 16']);
    const one = withReasons(c, line, ['Open margin']);
    expect(one.justify[line.key]).toBe('Open margin');
    const two = withReasons(one, line, ['Open margin', 'Patient’s wish']);
    expect(two.justify[line.key]).toBe('Open margin; Patient’s wish');
    const back = withReasons(two, line, ['Patient’s wish']);
    expect(back.justify[line.key]).toBe('Patient’s wish');
    const none = withReasons(back, line, []);
    expect(line.key in none.justify).toBe(false); // skipping writes nothing
    expect(withReasons(c, line, [])).toBe(c);
    expect(c.justify[line.key]).toBeUndefined(); // the input is never changed
  });

  it('a typed reason is one reason (the separator of several cannot be in it) and short', () => {
    expect(cleanReason('  Open;  margin ؛ again  ')).toBe('Open, margin , again');
    expect(cleanReason('x'.repeat(200))).toHaveLength(80);
    expect(cleanReason('   ')).toBe('');
  });

  it('counts the lines of the plan and the ones with a reason', () => {
    const c = caseWith(withItems([]), ['A', 'B', '  ']);
    c.justify[justifyKey(ROW, 'B')] = 'because';
    expect(reasonCount(c)).toEqual({ written: 1, lines: 2 });
  });

  const item = (field: string, value: string, count: number, lastUsed = 1, hidden = false): [string, LearnedItem] => [`${field}::${value}`, { id: `${field}::${value}`, field, value, count, lastUsed, custom: true, pinned: false, hidden }];
  const learned = (list: Array<[string, LearnedItem]>) => new Map(list);
  const input = (map: Map<string, LearnedItem>) => ({ learned: map, specialty: 'prostho', rowLabel: ROW, specialtyPlan: sp.plan, name: 'Crown · zirconia' });

  it('offers his own reasons for that kind of treatment first, then the specialty\'s, then his reasons for other treatments of the row; each once, three at most', () => {
    const f = (value: string) => `prostho|why.prosthesis type.${value}`;
    const map = learned([
      item(f('crown: 11'), 'Open margin', 3),
      item(f('crown · zirconia: 12'), 'Aesthetics', 5),
      item(f('crown: 13'), 'open margin', 1), // the same reason again: once
      item(f('denture: 14'), 'Lost teeth', 9), // another kind of treatment: after the presets
      item(f('crown: 15'), 'Dismissed', 9, 1, true),
    ]);
    const chips = reasonChips(input(map));
    expect(chips).toHaveLength(3);
    expect(chips.slice(0, 2)).toEqual(['Aesthetics', 'Open margin']); // most used first
    expect(new Set(chips.map((x) => x.toLowerCase())).size).toBe(3);
    expect(chips).not.toContain('Dismissed');
  });

  it('with nothing learned it offers the specialty\'s own reasons for the row; with none, nothing', () => {
    const presets = reasonChips(input(new Map()));
    expect(presets.length).toBeGreaterThan(0);
    expect(presets.length).toBeLessThanOrEqual(3);
    expect(reasonChips({ ...input(new Map()), rowLabel: 'A row nobody knows', name: 'Crown' })).toEqual([]);
  });
});
