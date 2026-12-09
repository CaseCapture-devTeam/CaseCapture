import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import type { JourneyView } from './journey';

/**
 * A thin bar with "3/7" (stages done of stages with steps). It says the same in words for a screen reader. Nothing is drawn for a journey that
 * is not started or has no stage with steps yet, so cases that never used the journey look exactly as before.
 */
export function JourneyProgress({ view, className, wide = true }: { view: JourneyView | null; className?: string; wide?: boolean }) {
  const { t } = useTranslation();
  if (!view || !view.started || view.total === 0) return null;
  const pct = view.done / view.total;
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={view.total}
        aria-valuenow={view.done}
        aria-label={t('journey.stagesLabel', { count: view.total, done: view.done })}
        className={cx('h-1 overflow-hidden rounded-full bg-surface-3', wide ? 'flex-1' : 'w-14')}
      >
        <div className="h-full origin-left rounded-full bg-ok-fill rtl:origin-right" style={{ transform: `scaleX(${pct})` }} />
      </div>
      <span aria-hidden className="shrink-0 text-[12px] font-semibold text-ink-2 tnum">
        {t('journey.progress', { done: view.done, total: view.total })}
      </span>
    </div>
  );
}
