import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { blankCase } from '@/features/cases/repo';
import { deriveJourney, markKey, setStepFor } from '../journey';
import { coverageOf } from './coverage';
import { DOT_COLOURS, groupByProblem, guessProblem, problemDot, problemOrder, stepProblems, wordsOf } from './stepLinks';
import { chartOf, chartPerTooth, planOf } from './cycle.testkit';

const tag = (text: string) => ({ text, hl: false });

/** A prostho case: a deep caries on 16 and 26 planned with a root canal (its step made by the chart), and a typed problem "Bruxism" with a night guard chosen for it. */
function caseWithPlan(patch: Partial<CaseRecord> = {}): CaseRecord {
  const sp = getSpecialty('prostho');
  const c: CaseRecord = {
    ...blankCase(sp),
    widgets: {
      teeth: chartOf({ '16': ['caries.deep'], '26': ['caries.deep'] }),
      teethPlan: planOf({ '16': ['rct'], '26': ['rct'] }, { _for: { 'caries.deep': ['rct'] }, _steps: { 'rct@16,26': { stage: 'p:0', text: 'Root canal 16, 26', teeth: ['16', '26'] } } }),
    },
    steps: { '0': [tag('Root canal 16, 26'), tag('Impression'), tag('Night guard')] },
    journey: { v: 1, teeth: { [markKey('p:0', 'Root canal 16, 26')]: ['16', '26'] } },
    problem: { '1': [tag('Bruxism')] },
    ...patch,
  };
  return c;
}
const run = (c: CaseRecord) => {
  const sp = getSpecialty(c.specialty);
  const view = deriveJourney(c, sp);
  const cov = coverageOf(c, sp, BUILTIN_TREE, 'en', { view });
  return { view, rows: cov.rows, links: stepProblems(c, view, cov.rows) };
};
const CARIES = 'i:teeth|caries.deep';
const BRUX = 'c:bruxism';
const ROOT = markKey('p:0', 'Root canal 16, 26');
const IMPRESSION = markKey('p:0', 'Impression');
const GUARD = markKey('p:0', 'Night guard');

describe('stepProblems: where a link comes from', () => {
  it('the chart made the step for a treatment that answers the problem on its teeth: source "chart"', () => {
    const { links, rows } = run(caseWithPlan());
    const caries = rows.find((r) => r.text.startsWith('Caries'))!;
    expect(caries.key).toBe(CARIES);
    expect(links.get(ROOT)).toEqual({ keys: [CARIES], source: 'chart' });
  });

  it('a treatment chosen for a problem named the step: source "plan", found again by its words in any stage', () => {
    const c = caseWithPlan({ problemPlans: { [BRUX]: { items: [{ row: 'Plan', value: 'Night guard', step: 'Night guard' }], at: 5 } } });
    expect(run(c).links.get(GUARD)).toEqual({ keys: [BRUX], source: 'plan' });
    // moved to another stage, the step is still found
    const moved = caseWithPlan({ steps: { '0': [tag('Impression')], '1': [tag('Night guard')] }, problemPlans: c.problemPlans });
    expect(run(moved).links.get(markKey('p:1', 'Night guard'))).toEqual({ keys: [BRUX], source: 'plan' });
  });

  it('what the dentist said wins over the plan and the chart, and the whole treatment stands alone', () => {
    const j = setStepFor(setStepFor(caseWithPlan().journey, 'p:0', 'Root canal 16, 26', [BRUX]), 'p:0', 'Impression', ['*']);
    const { links } = run(caseWithPlan({ journey: j }));
    expect(links.get(ROOT)).toEqual({ keys: [BRUX], source: 'stored' });
    expect(links.get(IMPRESSION)).toEqual({ keys: ['*'], source: 'stored' });
  });

  it('"Not now" is no link: the plan\'s own answer, if any, still shows', () => {
    const j = setStepFor(caseWithPlan().journey, 'p:0', 'Root canal 16, 26', []);
    const { links } = run(caseWithPlan({ journey: j }));
    expect(links.get(ROOT)?.source).toBe('chart');
    expect(links.get(IMPRESSION)).toBeUndefined();
  });

  it('nothing else is ever linked: a step the plan never made and nobody linked has no entry', () => {
    const { links } = run(caseWithPlan());
    expect(links.has(IMPRESSION)).toBe(false);
    expect(links.has(GUARD)).toBe(false);
  });

  it('a stored link to a problem that is no longer in the list is ignored (the step reads as unlinked)', () => {
    const j = setStepFor(caseWithPlan().journey, 'p:0', 'Impression', ['c:long gone']);
    const { links } = run(caseWithPlan({ journey: j }));
    expect(links.has(IMPRESSION)).toBe(false);
  });

  it('a link stored under the old, single row of an option is read as for the rows that hold its teeth', () => {
    const two = { teeth: chartPerTooth({ '16': ['caries.deep'], '26': ['caries.deep'] }) }; // an older chart: one row for each tooth
    const j = setStepFor(undefined, 'p:0', 'Impression', ['i:teeth|caries.deep']);
    const { links } = run(caseWithPlan({ widgets: two, journey: j }));
    expect(links.get(IMPRESSION)).toEqual({ keys: ['i:teeth|caries.deep@16', 'i:teeth|caries.deep@26'], source: 'stored' });
  });

  it('a step for two problems lists both, in the problem list\'s order', () => {
    const j = setStepFor(caseWithPlan().journey, 'p:0', 'Impression', [BRUX, CARIES]);
    const { links, rows } = run(caseWithPlan({ journey: j }));
    const order = problemOrder(rows);
    expect(order.get(CARIES)!).toBeLessThan(order.get(BRUX)!);
    expect(links.get(IMPRESSION)!.keys).toEqual([CARIES, BRUX]);
  });

  it('without any problem only "the whole treatment" can be said', () => {
    const c = caseWithPlan({ widgets: {}, problem: {}, journey: setStepFor(undefined, 'p:0', 'Impression', ['*']) });
    expect([...run(c).links]).toEqual([[IMPRESSION, { keys: ['*'], source: 'stored' }]]);
  });
});

describe('problem dots', () => {
  it('a problem keeps its colour when another is added after it, and a finding has no dot', () => {
    const before = problemOrder(run(caseWithPlan()).rows);
    const after = problemOrder(run(caseWithPlan({ problem: { '1': [tag('Bruxism'), tag('Open contact')] } })).rows);
    expect(problemDot(CARIES, before)).toBe(1);
    expect(problemDot(BRUX, before)).toBe(2);
    expect(problemDot(CARIES, after)).toBe(1);
    expect(problemDot(BRUX, after)).toBe(2);
    expect(problemDot('c:open contact', after)).toBe(3);
    expect(problemDot('c:unknown', after)).toBeNull();
  });
  it('a ninth problem starts the colours again', () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ key: `c:p${i}`, kind: 'problem' as const })) as never;
    const order = problemOrder(rows);
    expect(problemDot('c:p0', order)).toBe(1);
    expect(problemDot('c:p7', order)).toBe(DOT_COLOURS);
    expect(problemDot('c:p8', order)).toBe(1);
  });
  it('the older keys a problem was told by get the same colour', () => {
    const order = problemOrder([{ key: 'c:a', kind: 'problem', alsoKeys: ['r:ceph|overjet'] }, { key: 'c:b', kind: 'problem' }] as never);
    expect(problemDot('r:ceph|overjet', order)).toBe(1);
  });
});

describe('the app\'s guess for an unlinked step', () => {
  const rows = (...r: Array<{ key: string; text: string; treatments?: string[]; teeth?: string[]; otherPlans?: Array<{ row: string; value: string }> }>) =>
    r.map((x) => ({ kind: 'problem', treatments: [], teeth: [], ...x })) as never;

  it('is the problem whose words (or whose planned treatments\' words) the step shares', () => {
    const list = rows({ key: 'c:crowding', text: 'Upper crowding', treatments: ['IPR'] }, { key: 'c:overjet', text: 'Increased overjet', otherPlans: [{ row: 'Plan', value: 'Class II elastics' }] });
    expect(guessProblem({ text: 'Torque control on overjet' }, list)?.key).toBe('c:overjet');
    expect(guessProblem({ text: 'IPR 33 to 43' }, list)?.key).toBe('c:crowding');
    expect(guessProblem({ text: 'Class II elastics' }, list)?.key).toBe('c:overjet');
    expect(guessProblem({ text: 'Elastic wear' }, list)?.key).toBe('c:overjet'); // "elastics" and "elastic" are one word
  });
  it('is nothing when no word is shared, and a finding is never guessed', () => {
    const list = rows({ key: 'c:crowding', text: 'Upper crowding' });
    expect(guessProblem({ text: 'Impression' }, list)).toBeNull();
    expect(guessProblem({ text: 'Upper' }, [{ key: 'c:x', kind: 'finding', text: 'Upper crowding', treatments: [], teeth: [] }] as never)).toBeNull();
  });
  it('reads Arabic: the same word with another shape of alef, the Arabic "the", vowel signs', () => {
    const list = rows({ key: 'c:zahma', text: 'ازدحام الأسنان العلوية' }, { key: 'c:bruxism', text: 'صرير الأسنان' });
    expect(guessProblem({ text: 'تقويم الازدحام' }, list)?.key).toBe('c:zahma');
    expect(guessProblem({ text: 'حارس ليلي ضد الصَّرير' }, list)?.key).toBe('c:bruxism');
    expect(wordsOf('إزدحام', 'ازدحام').size).toBe(1);
  });
  it('compares the stored words and the words in the language in use', () => {
    const list = rows({ key: 'c:crowding', text: 'Upper crowding' });
    const say = (t: string) => (t === 'ازدحام' ? 'crowding' : t);
    expect(guessProblem({ text: 'ازدحام' }, list, say)?.key).toBe('c:crowding');
  });
  it('a tie goes to the problem on the step\'s own teeth, then to the earlier one', () => {
    const list = rows({ key: 'c:a', text: 'Rotated tooth', teeth: ['12'] }, { key: 'c:b', text: 'Rotated tooth', teeth: ['32'] });
    expect(guessProblem({ text: 'Rotated correction', teeth: ['32'] }, list)?.key).toBe('c:b');
    expect(guessProblem({ text: 'Rotated correction' }, list)?.key).toBe('c:a');
  });
});

describe('By problem', () => {
  it('a step for two problems is under both and says "also in"; steps no problem is known for are "Not linked yet"; the whole treatment has its own group', () => {
    const j = setStepFor(setStepFor(caseWithPlan().journey, 'p:0', 'Night guard', [BRUX, CARIES]), 'p:0', 'Impression', ['*']);
    const c = caseWithPlan({ journey: j, steps: { '0': [tag('Root canal 16, 26'), tag('Impression'), tag('Night guard'), tag('Whitening')] } });
    const { view, links, rows } = run(c);
    const groups = groupByProblem(view, links, rows);
    expect(groups.map((g) => g.key)).toEqual([CARIES, BRUX, '*', '']);
    const caries = groups[0]!;
    expect(caries.steps.map((s) => s.step.text)).toEqual(['Root canal 16, 26', 'Night guard']);
    expect(caries.steps[1]!.also).toEqual([BRUX]);
    expect(groups[1]!.steps.map((s) => [s.step.text, s.also])).toEqual([['Night guard', [CARIES]]]);
    expect(groups[2]!.steps.map((s) => s.step.text)).toEqual(['Impression']);
    expect(groups[3]!.steps.map((s) => s.step.text)).toEqual(['Whitening']);
  });
  it('counts what is done in each group (a step for two problems counts in both)', () => {
    const j = { ...setStepFor(caseWithPlan().journey, 'p:0', 'Night guard', [BRUX, CARIES]), marks: { [GUARD]: { s: 'done' as const, at: 5 } } };
    const { view, links, rows } = run(caseWithPlan({ journey: j }));
    const [caries, brux] = groupByProblem(view, links, rows);
    expect([caries!.done, caries!.total, brux!.done, brux!.total]).toEqual([1, 2, 1, 1]);
  });
  it('a problem with no step is not listed', () => {
    const { view, links, rows } = run(caseWithPlan());
    expect(groupByProblem(view, links, rows).map((g) => g.key)).toEqual([CARIES, '']);
  });
});
