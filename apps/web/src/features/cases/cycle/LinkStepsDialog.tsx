import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { Dialog, toast } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { deriveJourney, markKey } from '../journey';
import { itemsOf } from '../problemPlans';
import { useEditorWords } from '../editor/useEditorWords';
import { undoIfLast } from '../editor/decideActions';
import type { CoverageRow } from './coverage';
import { allPlanItems, findStep } from './otherPlan';
import { targetOf } from './otherPlanActions';
import { ForLine, namesOf } from './StepFor';
import { dotOrder, stepProblems } from './stepLinks';
import { useCycleView } from './useCycleView';
import { linkStepsNow, unlinkStepNow } from './unplannedActions';
import { useLinkSteps } from './UnplannedMenu';

/**
 * "Treated by steps already planned": the steps the case has now, by stage, each with the problems it is for (and their dots). A tap on a step makes it one of the steps that treat THIS problem too
 * (no new step is made, and the problem counts as planned); a tap on a step linked this way takes the link off again. A step that is this problem's own treatment stays ticked and cannot be taken off here.
 */
export function LinkStepsDialog() {
  const id = useLinkSteps((s) => s.id);
  const close = useLinkSteps((s) => s.close);
  const view = useCycleView();
  const row = id && view ? view.coverage.rows.find((r) => r.id === id) : undefined;
  // the window is about the problem it was opened for, even when its row changes while a step is tapped
  const frozen = useRef<CoverageRow | undefined>(undefined);
  if (row) frozen.current = row;
  if (!id) return null;
  const shown = row ?? frozen.current;
  return shown ? <Body key={id} row={shown} onClose={close} /> : null;
}

function Body({ row, onClose }: { row: CoverageRow; onClose: () => void }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const view = useCycleView();
  const { say, sayDerived } = useEditorWords();
  const journey = useMemo(() => deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }) }), [c, sp, t]);
  const rows = useMemo(() => view?.coverage.rows ?? [], [view]);
  const links = useMemo(() => stepProblems(c, journey, rows), [c, journey, rows]);
  const { nameOf } = useMemo(() => namesOf(rows, sayDerived), [rows, sayDerived]);
  const order = useMemo(() => dotOrder(rows, links), [rows, links]);
  const target = targetOf(row);
  const said = sayDerived(row.text);
  // the steps this problem has a LINK to (made here), which can be taken off again
  const mine = useMemo(() => {
    const all = allPlanItems(c.problemPlans);
    const out = new Set<string>();
    for (const key of [row.key, ...(row.alsoKeys ?? [])]) {
      for (const i of itemsOf(c.problemPlans, key)) {
        if (!i.link) continue;
        const at = findStep(journey.stages, i, all);
        if (at) out.add(markKey(at.stage.id, at.step.text));
      }
    }
    return out;
  }, [c.problemPlans, journey, row]);
  const keys = new Set([row.key, ...(row.alsoKeys ?? [])]);
  const stages = journey.stages.filter((s) => s.steps.length > 0);
  const none = stages.length === 0;

  const tap = (stageId: string, text: string, linked: boolean, removable: boolean) => {
    if (linked && !removable) return;
    const undo = undoIfLast();
    if (linked) {
      if (unlinkStepNow(target, { stageId, text })) toast(t('cycle.other.stepUnlinked', { step: say(text), text: said }), { action: { label: t('common.undo'), run: undo } });
    } else if (linkStepsNow(target, [{ stageId, text }])) toast(t('cycle.other.stepLinked', { step: say(text), text: said }), { action: { label: t('common.undo'), run: undo } });
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('cycle.other.stepsTitle')}
      description={<bdi>{said}</bdi>}
      size="md"
      footer={
        <Button variant="primary" data-link-steps-done onClick={onClose}>
          {t('cycle.other.done')}
        </Button>
      }
    >
      <div data-link-steps className="flex flex-col gap-4 pt-1">
        {none ? (
          <p className="text-[13.5px] text-ink-3">{t('cycle.other.stepsNone')}</p>
        ) : (
          <>
            <p className="text-[13px] text-ink-3">{t('cycle.other.stepsHint')}</p>
            {stages.map((stage) => (
              <section key={stage.id} data-link-stage={stage.id} aria-label={stage.title} className="flex flex-col gap-1.5">
                <h4 className="px-1 text-[12px] font-bold uppercase tracking-wide text-ink-3 rtl:normal-case rtl:tracking-normal">
                  <bdi>{stage.title}</bdi>
                </h4>
                <ul className="flex flex-col gap-1.5">
                  {stage.steps.map((step) => {
                    const key = `${stage.id}|${step.key}`;
                    const link = links.get(key);
                    const linked = !!link && link.keys.some((k) => keys.has(k));
                    const removable = mine.has(markKey(stage.id, step.text));
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          data-link-step={key}
                          aria-pressed={linked}
                          disabled={linked && !removable}
                          onClick={() => tap(stage.id, step.text, linked, removable)}
                          className={cx(
                            'flex min-h-11 w-full flex-col items-start gap-0.5 rounded-xl border px-3 py-2 text-start outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
                            linked ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2',
                          )}
                        >
                          <span className="flex w-full items-center gap-2 text-[14px] font-semibold text-ink">
                            <bdi className="min-w-0 flex-1 break-words">{say(step.text)}</bdi>
                            {linked && <Check className="size-4 shrink-0 text-accent-text" aria-hidden />}
                          </span>
                          <ForLine link={link} ctx={{ order, nameOf }} className="w-full" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </Dialog>
  );
}
