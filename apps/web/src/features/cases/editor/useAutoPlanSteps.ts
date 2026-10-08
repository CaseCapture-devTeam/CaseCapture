import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getSpecialty, useEditor } from '@/app/stores';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { toast } from '@/ui/overlays';
import { planStepItems } from '../planSteps';
import { addPlanStepsById, type PlanStepsContext } from './journeyActions';

/**
 * The Plan chapter's "choose a treatment, and its steps follow": when a treatment is chosen on the planning chart while this chapter is open, the steps it brings (the
 * "From your plan" suggestions) are added by themselves, each to the stage where it surely belongs, with a line that says so and an Undo. A suggestion that does not fit one
 * stage for sure is left in the "From your plan" strip, which asks for its stage, exactly as before. Only what the dentist chooses while the chapter is open is added:
 * suggestions that were already waiting when it opened (and what a case is opened with) are never added behind his back, and a step he took out again stays out.
 */
export function useAutoPlanSteps(): void {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c);
  const tree = useToothTree(c?.specialty);
  const [pref] = useAccountPref('toothNumbering');
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const ctx = useMemo<PlanStepsContext>(
    () => ({ lang, system: pref && NUMBERING_SYSTEMS.includes(pref) ? pref : 'FDI', untitled: (n) => t('journey.untitled', { n }), specialtyOf: getSpecialty }),
    [lang, pref, t],
  );
  /** The suggestions the chapter has already seen (open ones): the baseline the chart's later changes are measured against. */
  const seen = useRef<Set<string> | null>(null);
  const open = (): string[] => {
    const now = useEditor.getState().c;
    return now ? planStepItems(now, getSpecialty(now.specialty), tree, lang, ctx).filter((x) => !x.added && !x.dismissed).map((x) => x.id) : [];
  };

  // a different case, or the tooth options finishing their loading, is not the dentist choosing anything: only the baseline moves
  const caseId = c?.id;
  useEffect(() => {
    seen.current = new Set(open());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, tree, lang]);

  const plan = c?.widgets?.teethPlan;
  useEffect(() => {
    const before = seen.current;
    if (!before) return;
    const now = useEditor.getState().c;
    if (!now) return;
    const items = planStepItems(now, getSpecialty(now.specialty), tree, lang, ctx).filter((x) => !x.added && !x.dismissed);
    const fresh = items.filter((x) => !before.has(x.id));
    for (const x of items) before.add(x.id);
    const sure = fresh.filter((x) => x.sure);
    if (!sure.length) return;
    const caseBefore = now.id;
    const depth = useEditor.getState().past.length;
    const { count, stageId } = addPlanStepsById(
      sure.map((x) => x.id),
      ctx,
    );
    if (!count) return;
    const stage = sure[0]!.stageTitle;
    toast(count > 1 ? t('journey.planSteps.addedAll', { count }) : t('journey.planSteps.added', { stage: stageId ? stage : '' }), {
      tone: 'ok',
      action: {
        label: t('common.undo'),
        // only while it is still the last change (a later edit would otherwise be undone instead)
        run: () => {
          const store = useEditor.getState();
          if (store.c?.id === caseBefore && store.past.length === depth + 1) store.undo();
        },
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);
}
