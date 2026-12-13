import { describe, expect, it } from 'vitest';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import type { ChartBatch } from './types';
import { chartWithWaiting } from './overlay';
import { rowChoice } from './planRows';

const sara = { userId: 'sara', name: 'Sara' };
const omar = { userId: 'omar', name: 'Omar' };
const batch = (id: string, by: typeof sara, ops: ChartBatch['ops']): ChartBatch =>
  ({ chartId: id, side: 'plan', at: 1, by, ops, state: 'waiting', applied: false, source: 'journal' }) as unknown as ChartBatch;
const overlay = (...batches: ChartBatch[]) => chartWithWaiting(parseToothPlan({}, BUILTIN_TREE), batches, BUILTIN_TREE, 'plan');
const row = (over: { unplannedTeeth: string[] }) => ({ status: 'none' as const, ...over });

describe('rowChoice: what colleagues have added on a row that the lead has not answered yet', () => {
  it('names who, what, which teeth, and the teeth nobody has chosen for', () => {
    const o = overlay(batch('a', sara, [{ fdi: '16', id: 'crown', on: true }]), batch('b', omar, [{ fdi: '16', id: 'rct', on: true }]));
    const c = rowChoice(row({ unplannedTeeth: ['16', '26'] }), o, BUILTIN_TREE, 'en')!;
    expect(c.teeth).toEqual(['16']);
    expect(c.remaining).toEqual(['26']);
    expect(c.who.map((a) => a.userId).sort()).toEqual(['omar', 'sara']);
    expect([...c.treatments].sort()).toEqual(['Crown', 'Root canal']);
  });

  it('is nothing when nothing waits on the open teeth, when the waiting choice is on other teeth, or when the row is planned', () => {
    expect(rowChoice(row({ unplannedTeeth: ['16'] }), overlay(), BUILTIN_TREE, 'en')).toBeUndefined();
    const onOther = overlay(batch('a', sara, [{ fdi: '46', id: 'crown', on: true }]));
    expect(rowChoice(row({ unplannedTeeth: ['16'] }), onOther, BUILTIN_TREE, 'en')).toBeUndefined();
    const planned = overlay(batch('a', sara, [{ fdi: '16', id: 'crown', on: true }]));
    expect(rowChoice({ status: 'planned', unplannedTeeth: [] }, planned, BUILTIN_TREE, 'en')).toBeUndefined();
  });

  it('says the names in Arabic when the page is in Arabic', () => {
    const o = overlay(batch('a', sara, [{ fdi: '16', id: 'crown', on: true }]));
    expect(rowChoice(row({ unplannedTeeth: ['16'] }), o, BUILTIN_TREE, 'ar')!.treatments).toHaveLength(1);
    expect(rowChoice(row({ unplannedTeeth: ['16'] }), o, BUILTIN_TREE, 'ar')!.treatments[0]).not.toBe('Crown');
  });
});
