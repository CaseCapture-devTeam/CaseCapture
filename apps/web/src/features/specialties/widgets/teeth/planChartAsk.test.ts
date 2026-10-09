import { afterEach, describe, expect, it } from 'vitest';
import { askPlanChart, askVerdict, dropPlanChartAsk, usePlanChartAsk } from './planChartAsk';

afterEach(() => usePlanChartAsk.setState({ pending: null }));

describe('a request for a planning chart is addressed', () => {
  it('goes to the editor unless it says otherwise, and keeps what it was asked with', () => {
    askPlanChart(['16', '26'], { rowId: 'r', keyboard: true });
    expect(usePlanChartAsk.getState().pending).toMatchObject({ teeth: ['16', '26'], rowId: 'r', keyboard: true, target: 'editor' });
    askPlanChart(['36'], { target: 'team' });
    expect(usePlanChartAsk.getState().pending).toMatchObject({ target: 'team', keyboard: false });
  });

  it('gets a new number every time, so asking twice for the same teeth opens twice', () => {
    askPlanChart(['16']);
    const first = usePlanChartAsk.getState().pending!.id;
    askPlanChart(['16']);
    expect(usePlanChartAsk.getState().pending!.id).not.toBe(first);
  });

  it('only a chart of its own kind takes it', () => {
    const editor = { id: 1, teeth: ['16'], keyboard: false, target: 'editor' as const };
    const team = { ...editor, target: 'team' as const };
    expect(askVerdict(null, { hosted: false })).toBe('none');
    expect(askVerdict(editor, { hosted: false })).toBe('mine');
    expect(askVerdict(editor, { hosted: true })).toBe('other');
    expect(askVerdict(team, { hosted: true })).toBe('mine');
    expect(askVerdict(team, { hosted: false })).toBe('other');
  });

  it('runs out, and belongs to one case', () => {
    const ask = { id: 1, teeth: ['16'], keyboard: false, target: 'editor' as const, caseId: 'a', expires: 1000 };
    expect(askVerdict(ask, { hosted: false, caseId: 'a' }, 999)).toBe('mine');
    expect(askVerdict(ask, { hosted: false, caseId: 'a' }, 1001)).toBe('stale');
    expect(askVerdict(ask, { hosted: false, caseId: 'b' }, 999)).toBe('stale');
    expect(askVerdict(ask, { hosted: true, caseId: 'a' }, 1001)).toBe('other');
  });

  it('a page takes back only the requests addressed to its own chart', () => {
    askPlanChart(['16'], { target: 'team' });
    dropPlanChartAsk('editor');
    expect(usePlanChartAsk.getState().pending).not.toBeNull();
    dropPlanChartAsk('team');
    expect(usePlanChartAsk.getState().pending).toBeNull();
  });

  it('a request with a time limit gets its end time', () => {
    askPlanChart(['16'], { caseId: 'a', ttl: 5000 });
    const p = usePlanChartAsk.getState().pending!;
    expect(p.caseId).toBe('a');
    expect(p.expires).toBeGreaterThan(Date.now());
  });
});
