import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { ProgressRing } from './ProgressRing';
import type { WeeklyModel } from './heroModel';

/**
 * The weekly goal as a small ring and one line: "2 of 3 this week". When the goal is reached the ring is full, carries a tick (so it reads without
 * colour) and the line says so. The ring is named for assistive technology with the whole sentence; the line beside it is the same words, shown.
 */
export function WeeklyGoal({ weekly }: { weekly: WeeklyModel }) {
  const { t } = useTranslation();
  const done = weekly.cases >= weekly.goal;
  const cases = Math.min(weekly.cases, weekly.goal);
  const aria = t(done ? 'rewards.weekly.ariaDone' : 'rewards.weekly.aria', { cases, goal: weekly.goal });
  return (
    <div data-testid="weekly-goal" data-done={done ? '' : undefined} className="flex min-w-0 items-center gap-2">
      <ProgressRing value={weekly.cases} max={weekly.goal} size={36} stroke={4} label={aria} testId="weekly-ring" className="shrink-0">
        {done ? <Check className="size-4" aria-hidden /> : <span className="text-[12px] font-bold tnum">{weekly.cases}</span>}
      </ProgressRing>
      <div className="min-w-0">
        <p className="text-[12.5px] font-semibold leading-snug">{t('rewards.weekly.label')}</p>
        <p className="text-[12.5px] leading-snug">{done ? t('rewards.weekly.done') : t('rewards.weekly.progress', { cases, goal: weekly.goal })}</p>
      </div>
    </div>
  );
}
