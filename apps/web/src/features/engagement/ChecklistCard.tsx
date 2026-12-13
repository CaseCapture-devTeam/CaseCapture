import { useTranslation } from 'react-i18next';
import { Camera, Check, ChevronRight, CloudUpload, FileDown, Share2, UserRound, X, type LucideIcon } from 'lucide-react';
import { Card, IconButton, cx } from '@/ui/primitives';
import type { ChecklistState, ChecklistStep, ChecklistStepId } from './checklist';

const ICON: Record<ChecklistStepId, LucideIcon> = { photos: Camera, patient: UserRound, export: FileDown, share: Share2, backup: CloudUpload };

/**
 * The "Getting started" card on the Dashboard: four steps with a progress bar. Each open step is a button that takes the
 * dentist to the right place; done steps are ticked. The cross hides the card for good (remembered by the Dashboard).
 */
export function ChecklistCard({ state, onStep, onDismiss, className }: { state: ChecklistState; onStep: (step: ChecklistStep) => void; onDismiss: () => void; className?: string }) {
  const { t } = useTranslation();
  const pct = Math.round((state.done / state.total) * 100);
  return (
    <Card as="section" className={cx('p-4 sm:p-5', className)} aria-labelledby="checklist-title">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="checklist-title" className="text-[16px] font-bold text-ink">
            {t('checklist.title')}
          </h2>
          <p className="mt-0.5 text-[13px] font-medium text-ink-3">{t('checklist.progress', { done: state.done, total: state.total })}</p>
        </div>
        <IconButton label={t('checklist.hide')} onClick={onDismiss} className="-mt-1 -me-1 shrink-0">
          <X className="size-[18px]" aria-hidden />
        </IconButton>
      </div>
      <div
        role="progressbar"
        aria-label={t('checklist.title')}
        aria-valuemin={0}
        aria-valuemax={state.total}
        aria-valuenow={state.done}
        aria-valuetext={t('checklist.progress', { done: state.done, total: state.total })}
        className="mt-3 h-2 overflow-hidden rounded-full bg-surface-3"
      >
        <div className="h-full rounded-full bg-ok transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-3 grid gap-2 sm:grid-cols-2">
        {state.steps.map((step, i) => {
          const Icon = ICON[step.id];
          return (
            <li key={step.id}>
              <button
                type="button"
                disabled={step.done}
                onClick={() => onStep(step)}
                className={cx(
                  'flex min-h-14 w-full items-center gap-3 rounded-xl border p-3 text-start transition-colors duration-150',
                  step.done ? 'border-transparent bg-surface-2' : 'border-line bg-surface hover:border-accent/50',
                )}
              >
                <span className={cx('grid size-9 shrink-0 place-items-center rounded-full', step.done ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent-text')}>
                  {step.done ? <Check className="size-[18px]" aria-hidden /> : <Icon className="size-[18px]" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block text-[14.5px] font-semibold leading-snug', step.done ? 'text-ink-3' : 'text-ink')}>
                    {i + 1}. {t(`checklist.${step.id}`)}
                    {step.done && <span className="sr-only"> ({t('checklist.stepDone')})</span>}
                  </span>
                  {!step.done && <span className="block text-[13px] leading-snug text-ink-3">{t(`checklist.${step.id}Hint`)}</span>}
                </span>
                {!step.done && <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
