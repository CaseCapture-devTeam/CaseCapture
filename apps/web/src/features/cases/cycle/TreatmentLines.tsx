import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/ui/primitives';
import type { StageView } from '../journey';
import type { TreatmentStep } from '../planDecide';
import type { Treatment } from '../planTreatments';
import { StagePicker } from './StagePicker';

export interface TreatmentLinesProps {
  treatments: readonly Treatment[];
  stages: readonly StageView[];
  onStage: (step: TreatmentStep, stageId: string) => void;
  onAddStep: (treatment: Treatment) => void;
}

/**
 * The rest of a problem's line once it has a treatment: for each planned treatment "Step <name> in [stage]" (the same stage menu as the pop-up, "check stage" when the app only
 * guessed), "Why: …" when the dentist gave a reason, and for a treatment with no step (an older case, or a step he took out by hand) "No step yet" with one button that adds it.
 * Several treatments on one problem make one line each. "Other" never has a step, so it says nothing here.
 */
export function TreatmentLines({ treatments, stages, onStage, onAddStep }: TreatmentLinesProps) {
  const { t } = useTranslation();
  const shown = treatments.filter((x) => x.steps.length > 0 || x.needsStep || x.reasons.length > 0);
  if (!shown.length) return null;
  return (
    <div data-treatment-lines className="flex flex-col gap-2 border-t border-line pt-2">
      {shown.map((x) => (
        <div key={x.item} data-treatment={x.item} className="flex flex-col gap-1">
          {x.steps.map((step) => (
            <div key={`${step.stageId}|${step.text}`} data-row-step className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-2">
              <span className="shrink-0 text-ink-3">{t('cycle.decide.rowStep')}</span>
              <bdi className="min-w-0 break-words font-bold text-ink">{step.text}</bdi>
              <span className="shrink-0 text-ink-3">{t('cycle.decide.rowIn')}</span>
              <StagePicker step={step} stages={stages} onPick={(id) => onStage(step, id)} />
            </div>
          ))}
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
          {x.reasons.length > 0 && (
            <p data-row-why className="text-end text-[12.5px] text-ink-3">
              {t('cycle.decide.rowWhy', { reason: x.reasons.join('; ') })}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
