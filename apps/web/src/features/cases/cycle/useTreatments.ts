import { useMemo } from 'react';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { deriveJourney, type StageView } from '../journey';
import type { DecideOptions } from '../planDecide';
import { planTreatments, type Treatment } from '../planTreatments';
import { useDecideCtx } from './useDecideCtx';

export interface TreatmentsView {
  treatments: Treatment[];
  /** The stages of the case in the order of the journey (what the stage menus list). */
  stages: StageView[];
  ctx: DecideOptions;
}

/** What each planned treatment of the open case has become (its line, steps and reason), worked out once per version of the case. */
export function useTreatments(): TreatmentsView | null {
  const c = useEditor((s) => s.c);
  useSpecialties((s) => s.custom); // the dentist's own templates change the stages
  const tree = useToothTree(c?.specialty);
  const ctx = useDecideCtx();
  return useMemo(() => {
    if (!c) return null;
    const sp = getSpecialty(c.specialty);
    return { treatments: planTreatments(c, sp, tree, ctx), stages: deriveJourney(c, sp, ctx.untitled ? { untitled: ctx.untitled } : {}).stages, ctx };
  }, [c, tree, ctx]);
}
