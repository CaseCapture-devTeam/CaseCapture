import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import type { CaseJourney, CaseRecord } from '@/domain/types';
import { addStepPhoto, cycleMark, deriveJourney, markKey, setStepTeeth, stepWhen } from './journey';
import { toothJourney, toothState } from './toothJourney';
import { setToothOverride, parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';

const sp = BUILT_IN_SPECIALTIES.ortho!;
/** A step an OLDER version of the app left as skipped: a tap can no longer make one, so the saved data is built by hand. */
const skippedMark = (j: CaseJourney | undefined, stageId: string, text: string): CaseJourney => ({ ...(j ?? { v: 1 }), marks: { ...(j?.marks ?? {}), [markKey(stageId, text)]: { s: 'skipped' } } });
const tag = (text: string) => ({ text, hl: false });
const steps = { '0': [tag('Extractions'), tag('Bond upper')], '1': [tag('Space closure')], '2': [tag('Debond')] };
const plan = (teeth: Record<string, string[]>) => ({ teethPlan: { formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) } });
const findings = (teeth: Record<string, string[]>, extra: object = {}) => ({ teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])), ...extra } });

function make(journey: CaseJourney | undefined, widgets: Record<string, unknown> = {}): { c: CaseRecord; view: ReturnType<typeof deriveJourney> } {
  const c = { specialty: 'ortho', steps, widgets, ...(journey ? { journey } : {}) } as unknown as CaseRecord;
  return { c, view: deriveJourney(c, sp) };
}
const tooth = (j: ReturnType<typeof toothJourney>, fdi: string) => j.teeth.find((t) => t.fdi === fdi);

describe('stepWhen', () => {
  it('is done, now (the first planned step of the current stage), next, and null for a step left skipped by an older version', () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 1);
    expect(stepWhen(deriveJourney(make(j).c, sp).stages[0]!)).toEqual(['done', 'now']);
    j = skippedMark(j, 'p:0', 'Bond upper'); // left skipped by an older version
    const v = deriveJourney(make(j).c, sp);
    expect(stepWhen(v.stages[0]!)).toEqual(['done', null]);
    expect(stepWhen(v.stages[1]!)).toEqual(['now']);
    expect(stepWhen(v.stages[2]!)).toEqual(['next']);
  });
});

describe('toothState', () => {
  it('done: every step is done; now: something is done but not all; planned: nothing done yet (also when its step is the next one to do)', () => {
    expect(toothState([{ status: 'done' }, { status: 'done' }], 1)).toBe('done');
    expect(toothState([{ status: 'now' }, { status: 'next' }], 0)).toBe('planned');
    expect(toothState([{ status: 'done' }, { status: 'next' }], 0)).toBe('now');
    expect(toothState([{ status: 'next' }], 0)).toBe('planned');
    expect(toothState([], 2)).toBe('planned');
    expect(toothState([], 0)).toBe('none');
  });
});

describe('toothJourney', () => {
  it('joins the findings, the plan and the steps of each tooth, in chart order', () => {
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['18', '28']);
    j = setStepTeeth(j, 'p:1', 'Space closure', ['28']);
    const { c, view } = make(j, { ...findings({ '28': ['caries.deep'], '36': ['missing'] }), ...plan({ '18': ['extraction.surgical'], '28': ['extraction.surgical'], '47': ['crown'] }) });
    const r = toothJourney(c, view);
    expect(r.system).toBe('FDI');
    expect(r.teeth.map((t) => t.fdi)).toEqual(['18', '28', '47', '36']);
    const t28 = tooth(r, '28')!;
    expect(t28.findings.map((f) => f.id)).toEqual(['caries.deep']);
    expect(t28.plan.map((f) => f.path.en)).toEqual(['Extraction · surgical']);
    expect(t28.steps.map((s) => [s.stageId, s.stageTitle, s.stepText, s.status])).toEqual([
      ['p:0', 'Initial', 'Extractions', 'now'],
      ['p:1', 'In progress', 'Space closure', 'next'],
    ]);
    expect(tooth(r, '36')!).toMatchObject({ steps: [], state: 'none' });
    expect(tooth(r, '47')!.state).toBe('planned');
  });

  it('states: done / now / planned', () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 1);
    j = setStepTeeth(j, 'p:0', 'Extractions', ['18', '16']);
    j = setStepTeeth(j, 'p:0', 'Bond upper', ['16', '26']);
    j = setStepTeeth(j, 'p:2', 'Debond', ['36']);
    const { c, view } = make(j);
    const r = toothJourney(c, view);
    expect(tooth(r, '18')!.state).toBe('done'); // its only step is done
    expect(tooth(r, '16')!.state).toBe('now'); // one done, one is the step now
    expect(tooth(r, '26')!.state).toBe('planned'); // the current step is about it, but nothing was done on it yet
    expect(tooth(r, '36')!.state).toBe('planned');
  });

  it('leaves a skipped step out of the story, and carries the photos of a step', () => {
    let j = skippedMark(undefined, 'p:0', 'Bond upper');
    j = setStepTeeth(j, 'p:0', 'Bond upper', ['16']);
    j = setStepTeeth(j, 'p:0', 'Extractions', ['16']);
    j = addStepPhoto(j, 'p:0', 'Extractions', 'ph1', 'before');
    const { c, view } = make(j);
    const t = tooth(toothJourney(c, view), '16')!;
    expect(t.steps.map((s) => s.stepText)).toEqual(['Extractions']);
    expect(t.steps[0]!.photos).toEqual([{ id: 'ph1', role: 'before' }]);
  });

  it('the dentition grows so no tooth is hidden, and a case with no chart and no steps has no teeth', () => {
    const { c, view } = make(setStepTeeth(undefined, 'p:0', 'Extractions', ['16', '55']));
    expect(toothJourney(c, view).dentition).toBe('mixed');
    const none = make(undefined);
    expect(toothJourney(none.c, none.view)).toMatchObject({ teeth: [], dentition: 'permanent' });
  });

  it('keeps the numbering system of the findings chart', () => {
    const { c, view } = make(setStepTeeth(undefined, 'p:0', 'Extractions', ['16']), findings({}, { system: 'Palmer' }));
    expect(toothJourney(c, view).system).toBe('Palmer');
  });
});

describe('the dentist correction of a tooth', () => {
  const corrected = (fdi: string, value: 'done' | 'open', teeth: Record<string, string[]> = {}) => ({ teethPlan: setToothOverride(parseToothPlan(plan(teeth).teethPlan), fdi, value) });

  it('toothState: done finishes whatever the steps say; open is never done (now when something was done, else planned)', () => {
    expect(toothState([{ status: 'next' }], 1, 'done')).toBe('done');
    expect(toothState([], 0, 'done')).toBe('done');
    expect(toothState([{ status: 'done' }, { status: 'done' }], 1, 'open')).toBe('now');
    expect(toothState([{ status: 'now' }], 1, 'open')).toBe('planned');
    expect(toothState([{ status: 'next' }], 1, 'open')).toBe('planned');
    expect(toothState([], 1, 'open')).toBe('planned');
    expect(toothState([], 0, 'open')).toBe('planned');
    expect(toothState([{ status: 'done' }], 1, undefined)).toBe('done');
    expect(toothState([{ status: 'next' }], 1, undefined)).toBe('planned');
  });

  it('a hand-finished tooth is done; `auto` keeps what the steps say, `override` says why', () => {
    let j = setStepTeeth(undefined, 'p:0', 'Bond upper', ['16']);
    j = setStepTeeth(j, 'p:0', 'Extractions', ['16']);
    const { c, view } = make(j, corrected('16', 'done', { '16': ['crown'] }));
    const t = tooth(toothJourney(c, view), '16')!;
    expect(t.state).toBe('done');
    expect(t.auto).toBe('planned');
    expect(t.override).toBe('done');
  });

  it('a hand-reopened tooth whose steps are all done is not done', () => {
    let j = cycleMark(undefined, 'p:0', 'Extractions', 1);
    j = setStepTeeth(j, 'p:0', 'Extractions', ['18']);
    const base = make(j);
    expect(tooth(toothJourney(base.c, base.view), '18')).toMatchObject({ state: 'done', auto: 'done' });
    expect('override' in tooth(toothJourney(base.c, base.view), '18')!).toBe(false);
    const { c, view } = make(j, corrected('18', 'open'));
    expect(tooth(toothJourney(c, view), '18')).toMatchObject({ state: 'now', auto: 'done', override: 'open' });
  });

  it('no correction: the state is exactly what it was, and `auto` equals it', () => {
    const { c, view } = make(setStepTeeth(undefined, 'p:0', 'Extractions', ['18']), plan({ '47': ['crown'] }));
    for (const t of toothJourney(c, view).teeth) expect(t.auto).toBe(t.state);
  });

  it('a tooth with only a correction (no plan item, no step) is listed with that state', () => {
    const { c, view } = make(undefined, corrected('36', 'done'));
    expect(toothJourney(c, view).teeth.map((t) => [t.fdi, t.state, t.auto, t.override])).toEqual([['36', 'done', 'none', 'done']]);
    const open = make(undefined, corrected('36', 'open'));
    expect(tooth(toothJourney(open.c, open.view), '36')).toMatchObject({ state: 'planned', auto: 'none', override: 'open' });
  });
});
