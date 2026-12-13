import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { FoldToggle } from '@/ui/fold';
import { isGrouped, type StageView } from '../journey';
import { readProtoCalm } from '@/app/diagnoseProto';
import type { TreatmentStep } from '../planDecide';
import type { Treatment, TreatmentGroup } from '../planTreatments';
import { useEditorWords } from '../editor/useEditorWords';
import { StagePicker } from './StagePicker';

export interface TreatmentLinesProps {
  treatments: readonly Treatment[];
  stages: readonly StageView[];
  onStage: (step: TreatmentStep, stageId: string) => void;
  onAddStep: (treatment: Treatment) => void;
  /** The "…" menu of a step (split, join); missing: none. */
  stepMenu?: (step: TreatmentStep) => ReactNode;
}

/** More groups than this fold to "N steps · Show" so a treatment on six teeth does not make a page of lines. */
const FOLD_AFTER = 3;

/**
 * The rest of a problem's line once it has a treatment: for each planned treatment, one block per GROUP of teeth the dentist chose (teeth chosen together are one block, teeth
 * chosen separately are separate blocks): "Step <name> in [stage]" (the same stage menu as the pop-up, "check stage" when the app only guessed) with its "…" menu, and "Why: …"
 * when that group's plan line has a reason. A treatment with more than three steps folds to its count and a Show button. A treatment with no step (an older case, or a step
 * he took out by hand) says "No step yet" with one button that adds it. "Other" never has a step, so it says nothing here.
 */
export function TreatmentLines({ treatments, stages, onStage, onAddStep, stepMenu }: TreatmentLinesProps) {
  const shown = treatments.filter((x) => x.steps.length > 0 || x.needsStep || x.groups.some((g) => g.reasons.length > 0));
  if (!shown.length) return null;
  return (
    <div data-treatment-lines className="flex flex-col gap-2 border-t border-line pt-2">
      {shown.map((x) => (
        <TreatmentBlock key={x.item} x={x} stages={stages} onStage={onStage} onAddStep={onAddStep} stepMenu={stepMenu} />
      ))}
    </div>
  );
}

function TreatmentBlock({ x, stages, onStage, onAddStep, stepMenu }: { x: Treatment } & Omit<TreatmentLinesProps, 'treatments'>) {
  const { t } = useTranslation();
  const withSteps = x.groups.filter((g) => g.steps.length > 0);
  const folds = withSteps.length > FOLD_AFTER;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const stepCount = withSteps.reduce((n, g) => n + g.steps.length, 0);
  const list = folds && !open ? [] : x.groups;
  return (
    <div data-treatment={x.item} className="flex flex-col gap-1.5">
      {folds && (
        <div data-row-fold className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
          <span className="min-w-0 break-words">
            <bdi className="font-bold text-ink">{x.name}</bdi> · {t('cycle.decide.manySteps', { count: stepCount })}
          </span>
          <FoldToggle
            data-row-fold-toggle=""
            open={open}
            controls={listId}
            word={open ? t('cycle.decide.hideSteps') : t('cycle.decide.showSteps')}
            label={open ? t('cycle.decide.hideStepsFor', { treatment: x.name }) : t('cycle.decide.showStepsFor', { count: stepCount, treatment: x.name })}
            onClick={() => setOpen((v) => !v)}
          />
        </div>
      )}
      <div id={listId} hidden={folds && !open} className="flex flex-col gap-1.5">
        {list.map((g) => (
          <GroupLines key={g.key} g={g} stages={stages} onStage={onStage} stepMenu={stepMenu} />
        ))}
      </div>
      {x.needsStep && (
        <div data-row-nostep className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
          <span className="min-w-0 break-words">
            <bdi className="font-bold text-ink">{x.label}</bdi> · <span className="font-semibold text-warn">{t('cycle.decide.noStep')}</span>
          </span>
          <Button variant="secondary" size="sm" icon={<Plus className="size-4" aria-hidden />} className="min-h-11" data-add-step={x.item} aria-label={t('cycle.decide.addStepFor', { treatment: x.label })} onClick={() => onAddStep(x)}>
            {t('cycle.decide.addStep')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** One group of teeth: its step(s) with the stage menu and the "…" menu, then its own reason. */
function GroupLines({ g, stages, onStage, stepMenu }: { g: TreatmentGroup } & Pick<TreatmentLinesProps, 'stages' | 'onStage' | 'stepMenu'>) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  if (!g.steps.length && !g.reasons.length) return null;
  // PROTOTYPE (simple Plan): a planned problem is one quiet line (its treatment); its steps are in Track and its reason is in "Why this plan"
  if (readProtoCalm()) return null;
  return (
    <div data-row-group={g.key} className="flex flex-col gap-1">
      {g.steps.map((step) => (
        <div key={`${step.stageId}|${step.text}`} data-row-step className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
          <span className="shrink-0 text-ink-3">{t('cycle.decide.rowStep')}</span>
          <bdi className="min-w-0 break-words font-bold text-ink">{say(step.text)}</bdi>
          {!(readProtoCalm() && !isGrouped({ stages })) && <span className="shrink-0 text-ink-3">{t('cycle.decide.rowIn')}</span>}
          <StagePicker step={step} stages={stages} onPick={(id) => onStage(step, id)} />
          {stepMenu?.(step)}
        </div>
      ))}
      {g.reasons.length > 0 && (
        <p data-row-why className="text-end text-[12.5px] text-ink-3">
          {t('cycle.decide.rowWhy', { reason: g.reasons.join('; ') })}
        </p>
      )}
    </div>
  );
}
