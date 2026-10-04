import { cx } from '@/ui/primitives';
import { useGrown } from './HeroAction';

/**
 * A slim progress bar (about 6px) for the navy rewards box, with its count ("12/25") in small text at the end. The fill starts at the
 * inline START (the left in English, the right in Arabic) and grows from empty on first paint (at its value at once when the device asks for
 * reduced motion). It is decoration: whatever carries it (the phone's closed rewards row) already says the same in words, so it is hidden
 * from assistive technology. Nothing is drawn when there is nothing to count (`max` of 0).
 */
export function ProgressBar({ value, max, tone = 'white', className, testId = 'reward-bar' }: { value: number; max: number; tone?: 'white' | 'amber'; className?: string; testId?: string }) {
  const grown = useGrown();
  if (max <= 0) return null;
  const pct = Math.max(0, Math.min(1, value / max));
  const shown = grown ? pct : 0;
  return (
    <span data-testid={testId} data-pct={Math.round(pct * 100)} data-tone={tone} aria-hidden="true" className={cx('flex w-full items-center gap-2', className)}>
      <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/25">
        <span
          data-testid={`${testId}-fill`}
          className="absolute inset-y-0 start-0 rounded-full bg-reward transition-[width] duration-[600ms] ease-out motion-reduce:transition-none"
          style={{ width: `${shown * 100}%` }}
        />
      </span>
      <span dir="ltr" data-testid={`${testId}-count`} className="shrink-0 text-[11px] font-semibold leading-none tnum opacity-90">
        {value}/{max}
      </span>
    </span>
  );
}
