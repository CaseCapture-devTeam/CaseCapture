import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, TriangleAlert } from 'lucide-react';
import { Menu, type MenuItem } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { useEditorWords } from '../editor/useEditorWords';
import { isGrouped, type StageView } from '../journey';
import { readProtoCalm } from '@/app/diagnoseProto';
import type { TreatmentStep } from '../planDecide';

/** "3 · Definitive prosthetics": the stage's place in the journey, then its name. */
const stageText = (stage: Pick<StageView, 'title'>, index: number): string => `${index + 1} · ${stage.title}`;

/**
 * Where a treatment's step is, as one small menu: the stage's number and name, a caret, and "check stage" with a warning icon when the app only guessed it. A tap opens the
 * case's stages; choosing one moves the open step there (choosing the one it is in confirms it). A step that is ticked or skipped is history: its stage is only told.
 * The button keeps one size whatever it says (it never grows past its row), so nothing moves when the mark goes.
 */
export function StagePicker({ step, stages, onPick, className }: { step: TreatmentStep; stages: readonly StageView[]; onPick: (stageId: string) => void; className?: string }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  // PROTOTYPE (flat steps): no stages are shown until the dentist groups his steps
  if (readProtoCalm() && !isGrouped({ stages })) return null;
  const at = stages.findIndex((s) => s.id === step.stageId);
  const stage = at >= 0 ? stageText(stages[at]!, at) : step.stageTitle;
  const check = step.guess;
  if (step.closed) {
    return (
      <span data-stage-picker="closed" aria-label={t('cycle.decide.stageDone', { step: say(step.text), stage })} className={cx('inline-flex min-h-11 min-w-0 items-center rounded-lg bg-surface-2 px-2.5 text-[13px] font-semibold text-ink-2', className)}>
        <span className="truncate">{stage}</span>
      </span>
    );
  }
  const items: MenuItem[] = stages.map((s, i) => ({
    label: (
      <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
        <span className="min-w-0 break-words">{stageText(s, i)}</span>
        {s.id === step.stageId && <Check className="size-4 shrink-0 text-accent-text" aria-hidden />}
      </span>
    ),
    onSelect: () => onPick(s.id),
  }));
  return (
    <Menu
      align="start"
      header={<div className="text-[12px] font-semibold text-ink-3">{t('cycle.decide.stageMenu')}</div>}
      items={items}
      trigger={
        <button
          type="button"
          data-stage-picker={check ? 'check' : 'sure'}
          aria-label={t(check ? 'cycle.decide.stageCheck' : 'cycle.decide.stageNow', { step: say(step.text), stage })}
          className={cx(
            'inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-start text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
            check ? 'border-warn/60 bg-warn-soft text-warn hover:bg-warn-soft/70' : 'border-accent/30 bg-accent-soft text-accent-text hover:bg-accent-soft/70',
            className,
          )}
        >
          {check && <TriangleAlert className="size-4 shrink-0" aria-hidden />}
          <span className="min-w-0 truncate">
            {stage}
            {check && <span> · {t('cycle.decide.checkStage')}</span>}
          </span>
          <ChevronDown className="size-4 shrink-0" aria-hidden />
        </button>
      }
    />
  );
}
