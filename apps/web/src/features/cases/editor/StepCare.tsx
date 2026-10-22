import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { aftercareKindOf } from '@/features/patientPage/retention/stepKinds';
import { Button, cx } from '@/ui/primitives';
import { Dialog, type MenuItem } from '@/ui/overlays';
import { CARE_CHOICES, markKey, stepCareOf, type CareChoice } from '../journey';
import { changeStepCare } from './journeyActions';
import { useEditorWords } from './useEditorWords';

/**
 * "Care after this step…" in a step's menu (Track): the dentist says what care his patient reads on their page after this step is ticked: Automatic (the app reads the step's name),
 * a tooth removal, an implant, a root canal, or none. It is the dentist's word for ONE step of ONE case, kept in the case's journey (it follows the step when it is renamed or moved),
 * and it wins over the app's reading of the name. The step menu is the same in every place a step is listed, so the line is built here once (`line`) and the dialog is mounted once (`dialog`).
 */

interface Target {
  stageId: string;
  text: string;
}

export function useStepCare(): { line: (stageId: string, text: string) => MenuItem[]; dialog: ReactNode } {
  const { t } = useTranslation();
  const [target, setTarget] = useState<Target | null>(null);
  return {
    line: (stageId, text) => [{ label: t('cycle.careMenu'), onSelect: () => setTarget({ stageId, text }) }],
    dialog: target ? <StepCareDialog target={target} onClose={() => setTarget(null)} /> : null,
  };
}

function StepCareDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const journey = useEditor((s) => s.c?.journey);
  const chosen = stepCareOf(journey, markKey(target.stageId, target.text)) ?? null;
  // what "Automatic" gives for this step right now, so the dentist sees what he would be leaving to the app
  const auto = aftercareKindOf(target.text);
  const autoLabel = auto ? t('cycle.care.autoIs', { kind: t(`cycle.care.${auto}`) }) : t('cycle.care.autoNone');
  const options: ReadonlyArray<{ value: CareChoice | null; label: string }> = [
    { value: null, label: autoLabel },
    ...CARE_CHOICES.map((value) => ({ value, label: t(`cycle.care.${value}`) })),
  ];
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('cycle.care.title')}
      description={t('cycle.care.hint')}
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose} data-care-done>
          {t('cycle.care.done')}
        </Button>
      }
    >
      <div data-step-care className="flex flex-col gap-2 pt-1">
        <p className="break-words text-[14px] font-semibold text-ink">{say(target.text)}</p>
        <div role="radiogroup" aria-label={t('cycle.care.title')} className="flex flex-col gap-1">
          {options.map((o) => {
            const on = chosen === o.value;
            return (
              <button
                key={o.value ?? 'auto'}
                type="button"
                role="radio"
                aria-checked={on}
                data-care-choice={o.value ?? 'auto'}
                onClick={() => changeStepCare(target.stageId, target.text, o.value)}
                className={cx('flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-start transition-colors duration-150 hover:bg-surface-2', on && 'bg-accent-soft/60')}
              >
                <span aria-hidden className={cx('grid size-5 shrink-0 place-items-center rounded-full border-2', on ? 'border-accent' : 'border-line-strong')}>
                  {on && <span className="size-2.5 rounded-full bg-accent" />}
                </span>
                <span className="min-w-0 break-words text-[14px] font-semibold text-ink">{o.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
