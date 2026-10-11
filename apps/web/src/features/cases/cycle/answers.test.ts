// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { answersOf, findingIdOfRow, linkAnswer, unlinkOption } from './answers';
import { planOf } from './cycle.testkit';

const plan = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => parseToothPlan(planOf(teeth, extra), BUILTIN_TREE);
const calculus = { id: 'periodontal.calculus', option: 'periodontal.calculus' };
const stain = { id: 'discoloured.stain', option: 'discoloured.stain' };
const answers = (p: ReturnType<typeof plan>, item: typeof calculus | typeof stain, teeth: string[], others: Record<string, string[]> = {}) => answersOf(p, BUILTIN_TREE, { ...item, teeth }, new Map(Object.entries(others)));

describe('the link between a problem and its treatments', () => {
  it('linkAnswer adds the treatment to the problem, once, and gives back the same plan when it is there', () => {
    const p = plan({ '11': ['scaling'] });
    const linked = linkAnswer(p, 'periodontal.calculus', 'scaling');
    expect(linked._for).toEqual({ 'periodontal.calculus': ['scaling'] });
    expect(p._for).toBeUndefined(); // the input is not changed
    expect(linkAnswer(linked, 'periodontal.calculus', 'scaling')).toBe(linked);
    expect(linkAnswer(linked, 'periodontal.calculus', 'whitening')._for).toEqual({ 'periodontal.calculus': ['scaling', 'whitening'] });
    expect(linkAnswer(linked, 'discoloured.stain', 'scaling')._for).toEqual({ 'periodontal.calculus': ['scaling'], 'discoloured.stain': ['scaling'] });
  });

  it('unlinkOption takes a treatment out of every problem, branches of the same root included, and drops the empty lists', () => {
    const p = plan({ '11': ['crown.zirconia'] }, { _for: { a: ['crown.zirconia', 'whitening'], b: ['crown'], c: ['implant'] } });
    const out = unlinkOption(p, 'crown');
    expect(out._for).toEqual({ a: ['whitening'], c: ['implant'] });
    expect(unlinkOption(out, 'whitening')._for).toEqual({ c: ['implant'] });
    expect('_for' in unlinkOption(unlinkOption(out, 'whitening'), 'implant')).toBe(false);
    expect(unlinkOption(out, 'extraction')).toBe(out); // in none: the same plan
    expect(unlinkOption(plan({}), 'crown')).toEqual(plan({}));
  });

  it('findingIdOfRow reads the id of a tooth problem out of its row id', () => {
    expect(findingIdOfRow('teeth|periodontal.calculus')).toBe('periodontal.calculus');
    expect(findingIdOfRow('chip|0|Bruxism')).toBeNull();
    expect(findingIdOfRow('teeth|')).toBeNull();
    expect(findingIdOfRow(null)).toBeNull();
  });
});

describe('which treatments on a problem\'s teeth answer it', () => {
  it('a treatment linked to the problem answers it, even when it is not a usual choice', () => {
    const p = plan({ '11': ['whitening'], '21': ['whitening'] }, { _for: { 'periodontal.calculus': ['whitening'] } });
    expect(answers(p, calculus, ['11', '21'])).toEqual({ answering: ['whitening'], offers: [], planned: ['11', '21'] });
  });

  it('an unlinked treatment answers when it is a usual choice of the problem (chosen on the chart, or planned before links existed)', () => {
    const p = plan({ '11': ['scaling'], '21': ['scaling'] });
    expect(answers(p, calculus, ['11', '21'])).toEqual({ answering: ['scaling'], offers: [], planned: ['11', '21'] });
  });

  it('an unlinked treatment that is not a usual choice is only offered', () => {
    const p = plan({ '11': ['crown'], '21': ['crown'] });
    expect(answers(p, calculus, ['11', '21'])).toEqual({ answering: [], offers: ['crown'], planned: [] });
  });

  it('a treatment chosen for ANOTHER problem on the same teeth is only offered, even when it is the usual choice of this one', () => {
    const p = plan({ '11': ['scaling'], '21': ['scaling'] }, { _for: { 'discoloured.stain': ['scaling'] } });
    expect(answers(p, calculus, ['11', '21'], { 'discoloured.stain': ['11', '21'] })).toEqual({ answering: [], offers: ['scaling'], planned: [] });
    expect(answers(p, stain, ['11', '21'], { 'periodontal.calculus': ['11', '21'] })).toEqual({ answering: ['scaling'], offers: [], planned: ['11', '21'] });
  });

  it('a treatment chosen for another problem on OTHER teeth takes nothing away: a usual choice tapped straight onto a tooth stays its treatment', () => {
    const p = plan({ '11': ['scaling'], '36': ['scaling'] }, { _for: { 'discoloured.stain': ['scaling'] } });
    // the stain (linked to scaling) sits on 36 only: the calculus on 11 keeps its scaling, the calculus on 36 is asked
    expect(answers(p, calculus, ['11'], { 'discoloured.stain': ['36'] })).toEqual({ answering: ['scaling'], offers: [], planned: ['11'] });
    expect(answers(p, calculus, ['11', '36'], { 'discoloured.stain': ['36'] })).toEqual({ answering: ['scaling'], offers: ['scaling'], planned: ['11'] });
  });

  it('a link that names a problem no longer in the diagnosis claims nothing', () => {
    const p = plan({ '11': ['scaling'] }, { _for: { 'caries.deep': ['scaling'] } });
    expect(answers(p, calculus, ['11'])).toEqual({ answering: ['scaling'], offers: [], planned: ['11'] });
  });

  it('a treatment of the same root counts as the linked one (a branch chosen later)', () => {
    const p = plan({ '11': ['crown.zirconia'] }, { _for: { 'periodontal.calculus': ['crown'] } });
    expect(answers(p, calculus, ['11']).answering).toEqual(['crown.zirconia']);
  });

  it('a link to a treatment that is on none of the problem\'s teeth is ignored', () => {
    const p = plan({ '16': ['scaling'] }, { _for: { 'periodontal.calculus': ['scaling', 'implant'] } });
    expect(answers(p, calculus, ['11', '21'])).toEqual({ answering: [], offers: [], planned: [] });
    expect(answers(p, calculus, ['16', '11'])).toEqual({ answering: ['scaling'], offers: [], planned: ['16'] });
  });

  it('a treatment on only some of the problem\'s teeth is listed with the teeth it covers; several are listed in the plan\'s order', () => {
    const p = plan({ '11': ['scaling', 'whitening'], '12': ['crown'] }, { _for: { 'discoloured.stain': ['whitening'] } });
    expect(answers(p, stain, ['11', '21', '12'])).toEqual({ answering: ['whitening'], offers: ['crown', 'scaling'], planned: ['11'] }); // the tree's order: crown comes before scaling
  });
});
