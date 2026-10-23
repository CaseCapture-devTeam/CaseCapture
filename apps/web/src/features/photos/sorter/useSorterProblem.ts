import { useCallback, useState } from 'react';
import { reportSorterUnavailable } from '@/features/issues/reporting';
import { isSorterProblem, sorterAvailability } from './availability';

export type SorterProblem = 'canvas_protected' | 'engine_failed';

/**
 * Whether the photo sorter could not do its job in this browser, for the one calm line in the Photos step. `look(unsorted)` is called after photos were added (and when the step opens with photos
 * waiting): it asks `sorterAvailability()` and, only when there is a problem AND photos are waiting, remembers it and sends the session's single problem report. It never throws.
 */
export function useSorterProblem(): { problem: SorterProblem | null; look: (unsorted: number, photos: number) => Promise<void>; clear: () => void } {
  const [problem, setProblem] = useState<SorterProblem | null>(null);
  const look = useCallback(async (unsorted: number, photos: number) => {
    try {
      const a = await sorterAvailability();
      if (unsorted > 0 && isSorterProblem(a)) {
        setProblem(a);
        void reportSorterUnavailable({ problem: a, photos, unsorted });
      } else if (a === 'ok' || a === 'low_memory_light') {
        setProblem(null);
      }
    } catch {
      /* no line shown, nothing breaks */
    }
  }, []);
  const clear = useCallback(() => setProblem(null), []);
  return { problem, look, clear };
}
