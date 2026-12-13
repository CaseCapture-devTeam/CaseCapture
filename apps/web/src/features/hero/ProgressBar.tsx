import { cx } from '@/ui/primitives';
import { useGrown } from './HeroAction';
import { useGoldSweep } from './useGoldSweep';

/**
 * A slim progress bar (about 6px) for the navy rewards box, with its count ("12/25") in small text at the end. The fill is the reward gold with a soft
 * glow, a brighter tip at its leading end and one sweep of light when it first appears and each time the value goes up (see `.gold-fill` in index.css;
 * no sweep and no growing with reduced motion, the glow stays). `tone="amber"` ("almost there") also breathes a few times. The fill starts at the inline
 * START (the left in English, the right in Arabic) and grows from empty on first paint (at its value at once when the device asks for reduced motion).
 * It is decoration: whatever carries it (the phone's closed rewards row) already says the same in words, so it is hidden from assistive technology.
 * Nothing is drawn when there is nothing to count (`max` of 0).
 */
export function ProgressBar({ value, max, tone = 'white', className, testId = 'reward-bar' }: { value: number; max: number; tone?: 'white' | 'amber'; className?: string; testId?: string }) {
  const grown = useGrown();
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const sweep = useGoldSweep(value, pct > 0);
  if (max <= 0) return null;
  const shown = grown ? pct : 0;
  return (
    <span data-testid={testId} data-pct={Math.round(pct * 100)} data-tone={tone} aria-hidden="true" className={cx('flex w-full items-center gap-2', className)}>
      <span className="relative h-1.5 min-w-0 flex-1 rounded-full bg-white/25">
        {pct > 0 && (
          <span
            data-testid={`${testId}-fill`}
            className={cx(
              'gold-fill absolute inset-y-0 start-0 rounded-full transition-[width] duration-[600ms] ease-out motion-reduce:transition-none',
              tone === 'amber' && 'gold-fill-breathe',
            )}
            style={{ width: `${shown * 100}%` }}
          >
            <span data-testid={`${testId}-tip`} className="gold-tip" />
            {sweep.play && <span key={sweep.key} data-testid={`${testId}-sweep`} className="gold-sweep" />}
          </span>
        )}
      </span>
      <span dir="ltr" data-testid={`${testId}-count`} className="shrink-0 text-[11px] font-semibold leading-none tnum opacity-90">
        {value}/{max}
      </span>
    </span>
  );
}
