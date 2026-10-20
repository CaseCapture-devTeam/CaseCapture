import type { ReactNode } from 'react';
import { Camera, Star } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { BadgeWords } from '../cycle/problemWords';

/**
 * The look of ONE row of the diagnosis list, shared by the case editor (`ProblemList.tsx`, where every part acts) and the team page (read only, where the parts only show): the frame (a key point
 * has a tinted edge), the dot (filled = a problem, hollow ring = a finding, so the shape says it, not only the colour), the teeth badge, the name, the camera with the number of its photos, and
 * the star. The editor and the team page both build their rows from these, so a row never drifts apart between the two.
 */

/** The teeth badge in front of a name ("Full mouth", "11, 21"). */
export const diagnosisBadgeClass = 'inline-flex shrink-0 items-center rounded-md bg-surface-2 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-ink-2';

/** The frame of a row: `children` are the cells of its line (dot, name, camera, star ...), `below` goes under the line (the small pictures). */
export function DiagnosisRowFrame({ pointKey, kind, isKey, below, children }: { pointKey: string; kind: string; isKey: boolean; below?: ReactNode; children: ReactNode }) {
  return (
    <li data-problem-point={pointKey} data-kind={kind} data-key={isKey ? 'true' : 'false'} className={cx('rounded-xl border', isKey ? 'border-accent/40 bg-accent-soft/30' : 'border-line bg-surface')}>
      <div className="flex items-center">{children}</div>
      {below}
    </li>
  );
}

/** The dot itself (the editor puts it inside the button that flips it). */
export function DiagnosisDot({ isProblem }: { isProblem: boolean }) {
  return <span aria-hidden className={cx('block size-[18px] rounded-full border-2 transition-colors duration-150 motion-reduce:transition-none', isProblem ? 'border-accent bg-accent' : 'border-ink-3 bg-transparent')} />;
}

/** The teeth badge and the plain name of a point (the badge already says the teeth: the caller hands in the name without them). */
export function DiagnosisMain({ badge, name, nameId, isProblem, srUrgent, lead }: { badge: BadgeWords | null; name: string; nameId?: string; isProblem: boolean; srUrgent?: string; lead?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-2">
      {badge && (
        <span data-problem-teeth dir={badge.group ? undefined : 'ltr'} title={badge.full} className={diagnosisBadgeClass}>
          {badge.full === badge.text ? (
            badge.text
          ) : (
            <>
              <span aria-hidden>{badge.text}</span>
              <span className="sr-only">{badge.full}</span>
            </>
          )}
        </span>
      )}
      <span id={nameId} data-problem-name className={cx('min-w-0 break-words text-[14px]', isProblem ? 'font-semibold text-ink' : 'font-normal text-ink-2')}>
        {lead}
        <bdi>{name}</bdi>
        {srUrgent && <span className="sr-only"> {srUrgent}</span>}
      </span>
    </span>
  );
}

const CAMERA = 'relative grid size-11 shrink-0 place-items-center rounded-xl border outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50';

/**
 * The camera of a row as the team page shows it (read only): with photos it is a button that opens them, with the number on it; without it is the quiet camera, nothing to press.
 * 44 px square either way, so a row never changes size.
 */
export function DiagnosisCamera({ count, label, onOpen, className }: { count: number; label: string; onOpen?: () => void; className?: string }) {
  const icon = <Camera className="size-[18px]" aria-hidden />;
  if (count === 0 || !onOpen)
    return (
      <span aria-hidden data-point-camera="" data-count={0} className={cx(CAMERA, 'border-transparent text-ink-3 opacity-70', className)}>
        {icon}
      </span>
    );
  return (
    <button type="button" data-point-camera="" data-count={count} aria-label={label} title={label} onClick={onOpen} className={cx(CAMERA, 'border-accent/50 bg-accent-soft text-accent-text hover:bg-accent-soft/70', className)}>
      {icon}
      <span aria-hidden className="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-bold leading-5 text-on-accent tnum">
        {count}
      </span>
    </button>
  );
}

/** The star of a row as the team page shows it (read only): lit for a key point, red for an urgent one, hollow for the rest. `word` is what a screen reader hears for a lit star. */
export function DiagnosisStar({ on, urgent, word }: { on: boolean; urgent: boolean; word?: string }) {
  return (
    <span data-key-star data-urgent={on && urgent ? 'true' : undefined} className={cx('grid size-11 shrink-0 place-items-center rounded-full', on ? (urgent ? 'text-danger' : 'text-accent-text') : 'text-ink-3 opacity-70')}>
      <Star className="size-[18px]" fill={on ? 'currentColor' : 'none'} aria-hidden />
      {on && word && <span className="sr-only">{word}</span>}
    </span>
  );
}
