import type { PhotoPhase } from '@/domain/types';
import { cx } from '@/ui/primitives';
import { usePhaseWords } from './words';

/** The colour of the dot of a phase: start (accent), during (amber), final (green). Colours come from the app's tokens only. */
export const phaseDot = (p: PhotoPhase | 'u'): string => (p === 's' ? 'bg-accent' : p === 'd' ? 'bg-warn' : p === 'f' ? 'bg-ok' : 'bg-ink-3');

/** The word of a phase with its dot: "Start", "During" or "Final". `tile`: the small dark chip drawn on a thumbnail; otherwise the quiet chip of a box header. */
export function PhaseChip({ phase, tile = false, className }: { phase: PhotoPhase; tile?: boolean; className?: string }) {
  const { phaseWord } = usePhaseWords();
  return (
    <span
      data-phase-chip={phase}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full text-[11.5px] font-semibold leading-none',
        tile ? 'bg-rail/85 px-2 py-1 text-white backdrop-blur-sm' : cx('px-2.5 py-1.5', phase === 's' ? 'bg-accent-soft text-accent-text' : phase === 'd' ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'),
        className,
      )}
    >
      <span aria-hidden className={cx('size-1.5 rounded-full', phaseDot(phase))} />
      {phaseWord(phase)}
    </span>
  );
}
