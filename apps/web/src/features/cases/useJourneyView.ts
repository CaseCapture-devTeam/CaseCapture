import { useMemo } from 'react';
import { getSpecialty, useSpecialties } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { deriveJourney, type JourneyView } from './journey';

/**
 * The journey of a case as the library and Home show it: `null` when the owner switched the journey off for everyone, or when `startedOnly`
 * and the case has nothing to show (no `journey` field at all, so no mark and no added stage: it is not even worked out). Worked out once per
 * version of the case; the specialty comes from the resolver the cards already use (nothing new is loaded).
 */
export function useJourneyView(c: CaseRecord | null | undefined, startedOnly = false): JourneyView | null {
  const on = useGlobalFeatures().journey;
  // A template edit changes the phases, so the answer is worked out again then.
  const custom = useSpecialties((s) => s.custom);
  return useMemo(() => {
    if (!on || !c || (startedOnly && !c.journey)) return null;
    const view = deriveJourney(c, getSpecialty(c.specialty));
    return startedOnly && !view.started ? null : view;
    // `c` is a new object whenever the case changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, c, startedOnly, custom]);
}
