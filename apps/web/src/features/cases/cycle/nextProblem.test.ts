// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CoverageRow } from './coverage';
import { firstOpenProblem, needsTreatment, nextProblem } from './nextProblem';

const row = (id: string, status: CoverageRow['status'], teeth: string[]): CoverageRow => ({ id, key: `c:${id}`, kind: 'problem', text: id, teeth, status, plannedTeeth: [], unplannedTeeth: [], treatments: [], answering: [], offers: [], steps: 0 });
// the order of the problems list: 22 is planned, 47 planned, full mouth planned, 48 and 46 are not
const list = [row('22', 'planned', ['22']), row('47', 'planned', ['47']), row('wear', 'planned', ['11', '12']), row('48', 'none', ['48']), row('46', 'partly', ['45', '46']), row('note', undefined, [])];

describe('"Next problem"', () => {
  it('is the next problem of the list that still has unplanned teeth, after the one the dentist is on', () => {
    expect(nextProblem(list, { rowId: '22', teeth: ['22'] })?.id).toBe('48');
    expect(nextProblem(list, { rowId: '48', teeth: ['48'] })?.id).toBe('46');
  });

  it('wraps round to a problem that was skipped, and is never the problem he is on', () => {
    expect(nextProblem(list, { rowId: '46', teeth: ['46'] })?.id).toBe('48');
    const onlyThis = [row('a', 'planned', ['11']), row('b', 'partly', ['21'])];
    expect(nextProblem(onlyThis, { rowId: 'b', teeth: ['21'] })).toBeUndefined(); // none left: the button is hidden
  });

  it('with no problem named, it starts from the first problem the selected teeth belong to; a tooth that belongs to none starts from the top', () => {
    expect(nextProblem(list, { teeth: ['47'] })?.id).toBe('48');
    expect(nextProblem(list, { teeth: ['36'] })?.id).toBe('48');
  });

  it('has nothing to offer when every problem on a tooth is planned (the pop-up of the chart skips problems without teeth; the strip opens their own pop-up)', () => {
    const done = [row('a', 'planned', ['11']), row('note', undefined, [])];
    expect(nextProblem(done, { rowId: 'a', teeth: ['11'] })).toBeUndefined();
    expect(firstOpenProblem(done)?.id).toBe('note');
    expect(firstOpenProblem(done.slice(0, 1))).toBeUndefined();
    expect(firstOpenProblem(list)?.id).toBe('48');
    expect(needsTreatment(list[4]!)).toBe(true);
    expect(needsTreatment(list[5]!)).toBe(false);
  });
});
