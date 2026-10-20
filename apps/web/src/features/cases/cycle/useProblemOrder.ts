import { useMemo } from 'react';
import { getSpecialty, useEditor } from '@/app/stores';
import { deriveJourney } from '../journey';
import { useCycleView } from './useCycleView';
import { dotOrder, stepProblems, type ProblemOrder } from './stepLinks';

/** The dot order of the open case (which problems wear a colour, and which one), or undefined while the case has no diagnosis view. A problem wears a colour once it has a treatment or a linked step. */
export function useProblemOrder(): ProblemOrder | undefined {
  const view = useCycleView();
  const c = useEditor((s) => s.c);
  const rows = view?.coverage.rows;
  return useMemo(() => {
    if (!rows || !c) return undefined;
    return dotOrder(rows, stepProblems(c, deriveJourney(c, getSpecialty(c.specialty)), rows));
  }, [rows, c]);
}
