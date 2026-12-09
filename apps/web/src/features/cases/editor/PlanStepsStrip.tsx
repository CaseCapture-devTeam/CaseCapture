/**
 * "From your plan": the planned-treatment chart's options offered as steps of the journey. One tap adds the step to the stage it belongs in (matched by
 * specialty and words), with the option's teeth already linked; the small caret picks another stage; the × dismisses. When no stage fits for sure, the chip
 * says "Choose a stage" and its tap opens the stage menu instead. A step that was added shows as added (with a Show link that scrolls to its stage; adding
 * itself never moves the page), and a tap on it takes it out again (Undo in the toast). Nothing is added unless the dentist taps. It looks like the
 * "Suggested for this case" strip on purpose.
 */
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { Menu, toast, type MenuItem } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import type { StageView } from '../journey';
import { planStepItems, type PlanStepItem } from '../planSteps';
import { addAllPlanSteps, addPlanStep, dismissPlanStepSuggestion, restorePlanStepSuggestion, undoPlanStep, type PlanStepsContext } from './journeyActions';
import { FoldToggle } from '@/ui/fold';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** Add all is offered from this many open suggestions on. */
const ADD_ALL_FROM = 3;

const focusRing = 'outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50';

export function PlanStepsStrip({ stages, onGo }: { stages: readonly StageView[]; onGo: (stageId: string) => void }) {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c);
  const titleId = useId();
  const [showDismissed, setShowDismissed] = useState(false);
  // The chip whose stage menu is open (an unsure chip opens it from its main tap).
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [pref] = useAccountPref('toothNumbering');
  const tree = useToothTree(c?.specialty);
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const ctx = useMemo<PlanStepsContext>(
    () => ({ lang, system: pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), untitled: (n) => t('journey.untitled', { n }), specialtyOf: getSpecialty }),
    [lang, pref, t],
  );
  const items = useMemo(() => (c ? planStepItems(c, getSpecialty(c.specialty), tree, lang, ctx) : []), [c, tree, lang, ctx]);

  const open = items.filter((x) => !x.added && !x.dismissed);
  const sureCount = open.filter((x) => x.sure).length;
  const hiddenCount = items.filter((x) => !x.added && x.dismissed).length;
  const shown = items.filter((x) => x.added || !x.dismissed || showDismissed);
  if (!shown.length && !hiddenCount) return null;

  const titleOf = (stageId: string) => stages.find((s) => s.id === stageId)?.title ?? '';

  /** Undo from a toast: only while the change is still the last one (a later edit would otherwise be undone instead). */
  const undoLast = () => {
    const store = useEditor.getState();
    const [caseId, depth] = [store.c?.id, store.past.length];
    return () => {
      const now = useEditor.getState();
      if (now.c?.id === caseId && now.past.length === depth) now.undo();
    };
  };

  const add = (x: PlanStepItem, stageId?: string) => {
    const to = addPlanStep(x.id, stageId, ctx);
    if (!to) return;
    toast(t('journey.planSteps.added', { stage: titleOf(to) }), { tone: 'ok', action: { label: t('common.undo'), run: undoLast() } });
  };
  const addAll = () => {
    const { count, left } = addAllPlanSteps(ctx);
    if (!count) return;
    const done = t('journey.planSteps.addedAll', { count });
    toast(left ? `${done} · ${t('journey.planSteps.needStage', { count: left })}` : done, { tone: 'ok', action: { label: t('common.undo'), run: undoLast() } });
  };
  const take = (x: PlanStepItem) => {
    const how = undoPlanStep(x.memoryKey ?? x.optionId);
    if (!how) return;
    toast(t(how === 'removed' ? 'journey.planSteps.removed' : 'journey.planSteps.kept'), { tone: 'ok', action: { label: t('common.undo'), run: undoLast() } });
  };

  const linkCls = 'min-h-6 text-[12.5px] font-semibold text-accent-text underline-offset-2 hover:underline pointer-coarse:min-h-11';

  return (
    <section aria-labelledby={titleId} data-plan-steps className="rounded-xl border border-accent/30 bg-accent-soft/40 p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={titleId} className="text-[14px] font-bold text-ink">
          {t('journey.planSteps.title')}
        </h3>
        <div className="flex flex-wrap items-baseline gap-x-4">
          {open.length >= ADD_ALL_FROM && sureCount > 0 && (
            <button type="button" data-plan-steps-all className={linkCls} onClick={addAll}>
              {t('journey.planSteps.addAll', { count: sureCount })}
            </button>
          )}
          {hiddenCount > 0 && (
            <FoldToggle open={showDismissed} controls={`${titleId}-list`} onClick={() => setShowDismissed((v) => !v)} word={showDismissed ? t('widgets.suggested.hideDismissed') : t('widgets.suggested.showDismissed', { count: hiddenCount })} className="border-transparent bg-transparent text-accent-text hover:bg-transparent hover:underline" />
          )}
        </div>
      </div>
      <p className="mt-0.5 text-[12.5px] text-ink-3">{t('journey.planSteps.hint')}</p>
      <ul id={`${titleId}-list`} className="mt-3 flex flex-wrap gap-2">
        {shown.map((x) => {
          const label = `${x.text} · ${x.teethText}`;
          const stageItems: MenuItem[] = stages.map((s) => ({ label: s.title, onSelect: () => add(x, s.id) }));
          // No stage fits for sure: the chip asks, and its main tap opens the stage menu instead of adding.
          const unsure = !x.added && !x.dismissed && !x.sure;
          const header = <div className="px-3 py-1.5 text-[12px] font-semibold text-ink-3">{t('journey.planSteps.otherHeader')}</div>;
          const main = (
            <button
              type="button"
              aria-pressed={unsure ? undefined : x.added}
              data-plan-step-main
              aria-label={
                x.added
                  ? t('journey.planSteps.remove', { step: x.text, teeth: x.teethText })
                  : x.dismissed
                    ? `${label}. ${t('widgets.suggested.restore')}`
                    : unsure
                      ? t('journey.planSteps.chooseFor', { step: x.text, teeth: x.teethText })
                      : t('journey.planSteps.add', { step: x.text, teeth: x.teethText, stage: x.stageTitle })
              }
              // A pointer press opens the menu by itself (Radix); a click without one (keyboard, assistive tech) opens it here.
              onClick={(e) => (unsure ? e.detail === 0 && setMenuFor(x.id) : x.added ? take(x) : x.dismissed ? restorePlanStepSuggestion(x.id) : add(x))}
              className={cx('flex min-h-11 flex-col items-start justify-center px-3 py-1 text-start transition-colors hover:bg-surface-2', focusRing)}
            >
              <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                {x.added ? (
                  <Check className="size-4 shrink-0 text-ok" aria-hidden />
                ) : unsure ? (
                  <ChevronDown className="size-4 shrink-0 text-ink-3" aria-hidden />
                ) : (
                  <Plus className="size-4 shrink-0 text-accent-text" aria-hidden />
                )}
                {label}
              </span>
              <span className="text-[11.5px] text-ink-3">
                {x.added
                  ? t('journey.planSteps.addedTo', { stage: x.stageTitle })
                  : x.dismissed
                    ? t('widgets.suggested.restore')
                    : unsure
                      ? t('journey.planSteps.toStage', { stage: t('journey.planSteps.chooseStage') })
                      : t('journey.planSteps.toStage', { stage: x.stageTitle })}
              </span>
            </button>
          );
          return (
            <li
              key={x.memoryKey ?? x.id}
              data-plan-step={x.optionId}
              data-plan-step-sure={x.sure ? 'true' : 'false'}
              className={cx('flex items-stretch overflow-hidden rounded-xl border', x.added ? 'border-ok/40 bg-ok-soft' : unsure ? 'border-dashed border-warn/70 bg-surface' : 'border-line bg-surface', x.dismissed && 'opacity-60')}
            >
              {unsure ? <Menu open={menuFor === x.id} onOpenChange={(o) => setMenuFor(o ? x.id : null)} trigger={main} header={header} items={stageItems} align="start" /> : main}
              {x.added && (
                <button
                  type="button"
                  data-plan-step-show
                  aria-label={t('journey.planSteps.showStage', { stage: x.stageTitle })}
                  onClick={() => onGo(x.stageId)}
                  className={cx('flex items-center border-s border-ok/40 px-3 text-[12.5px] font-semibold text-accent-text hover:bg-surface-2/60 hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11', focusRing)}
                >
                  {t('journey.planSteps.show')}
                </button>
              )}
              {!x.added && !x.dismissed && (
                <>
                  {!unsure && (
                    <Menu
                      trigger={
                        <button
                          type="button"
                          aria-label={t('journey.planSteps.other', { step: x.text })}
                          className={cx('grid w-9 place-items-center border-s border-line text-ink-3 hover:bg-surface-2 hover:text-ink pointer-coarse:w-11', focusRing)}
                        >
                          <ChevronDown className="size-4" aria-hidden />
                        </button>
                      }
                      header={header}
                      items={stageItems}
                      align="start"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={t('journey.planSteps.dismiss', { step: x.text })}
                    onClick={() => dismissPlanStepSuggestion(x.id)}
                    className={cx('grid w-9 place-items-center border-s border-line text-ink-3 hover:bg-surface-2 hover:text-ink pointer-coarse:w-11', focusRing)}
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
