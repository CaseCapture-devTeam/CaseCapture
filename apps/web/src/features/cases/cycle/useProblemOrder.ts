import { useMemo } from 'react';
import { useCycleView } from './useCycleView';
import { problemOrder, type ProblemOrder } from './stepLinks';

/** The problem list's order of the open case (what the dot colours follow), or undefined while the case has no diagnosis view. */
export function useProblemOrder(): ProblemOrder | undefined {
  const view = useCycleView();
  const rows = view?.coverage.rows;
  return useMemo(() => (rows ? problemOrder(rows) : undefined), [rows]);
}
