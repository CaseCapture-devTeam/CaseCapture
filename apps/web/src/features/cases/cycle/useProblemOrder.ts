import { useMemo } from 'react';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { deriveJourney } from '../journey';
import type { CoverageRow } from './coverage';
import { useCycleView } from './useCycleView';
import { dotOrder, stepProblems, type ProblemOrder } from './stepLinks';

/** Every row of the Diagnose list asks for the order; it is worked out once per version of the case and its rows, not once per row. */
let last: { rows: readonly CoverageRow[]; c: CaseRecord; order: ProblemOrder } | null = null;

/** The dot order of the open case (which problems wear a colour, and which one), or undefined while the case has no diagnosis view. A problem wears a colour once it has a treatment or a linked step. */
export function useProblemOrder(): ProblemOrder | undefined {
  const view = useCycleView();
  const c = useEditor((s) => s.c);
  const rows = view?.coverage.rows;
  return useMemo(() => {
    if (!rows || !c) return undefined;
    if (last && last.rows === rows && last.c === c) return last.order;
    const order = dotOrder(rows, stepProblems(c, deriveJourney(c, getSpecialty(c.specialty)), rows));
    last = { rows, c, order };
    return order;
  }, [rows, c]);
}
