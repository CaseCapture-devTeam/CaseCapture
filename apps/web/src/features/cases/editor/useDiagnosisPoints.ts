import { createContext, useContext, useMemo } from 'react';
import { getSpecialty, useEditor } from '@/app/stores';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { diagnosisLang } from '../cycle/autoDiagnosis';
import { useCycleView } from '../cycle/useCycleView';
import { diagnosisPoints, type DiagnosisPoint } from '../diagnosisPoints';
import { usablePhotoIds } from './StepPhotos';

/** The diagnosis points of the open case with the photos that still exist and may be shown (not deleted, not in "Don't use"). Empty while `enabled` is false. */
export function useDiagnosisPoints(enabled = true): DiagnosisPoint[] {
  const c = useEditor((s) => s.c);
  const photos = useEditor((s) => s.photos);
  const tree = useToothTree(c?.specialty);
  const view = useCycleView();
  const items = view?.items;
  return useMemo(
    () => (enabled && c ? diagnosisPoints(c, getSpecialty(c.specialty), tree, diagnosisLang(c), { photoIds: usablePhotoIds(photos, c.specialty), ...(items ? { items } : {}) }) : []),
    [enabled, c, photos, tree, items],
  );
}

/**
 * The Photos step works the points out ONCE and hands them to every photo card through this, so a card that only shows "Link to a finding…" never derives the diagnosis
 * itself. `null` = no diagnosis photos here (the owner's connected-flow switch is off): the cards show no such button.
 */
export const DiagnosisPointsContext = createContext<readonly DiagnosisPoint[] | null>(null);
export const usePointsFromContext = (): readonly DiagnosisPoint[] | null => useContext(DiagnosisPointsContext);
