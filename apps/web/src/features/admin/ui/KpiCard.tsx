import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { Skeleton } from './States';

export type KpiTone = 'neutral' | 'accent' | 'warn' | 'ok';

/**
 * One headline number. It links to the page that explains it. `delta` shows change against a reference;
 * the arrow AND the sign are shown so colour is never the only signal.
 */
export function KpiCard({
  label,
  value,
  hint,
  icon,
  to,
  delta,
  deltaLabel,
  goodWhen = 'up',
  tone = 'neutral',
  loading,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  to?: string;
  /** Percent change (e.g. 12.5 or -3). `null` = "nothing to compare with". */
  delta?: number | null;
  deltaLabel?: (delta: number | null) => ReactNode;
  /** Which way is good news: money spent going up is not (the arrow still follows the sign; only the colour flips). */
  goodWhen?: 'up' | 'down';
  tone?: KpiTone;
  loading?: boolean;
}) {
  const toneCls = { neutral: 'bg-surface-2 text-ink-2', accent: 'bg-accent-soft text-accent-text', warn: 'bg-warn-soft text-warn', ok: 'bg-ok-soft text-ok' }[tone];
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[13px] font-semibold text-ink-3">{label}</span>
        {icon && <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl [&>svg]:size-[18px]', toneCls)}>{icon}</span>}
      </div>
      {loading ? <Skeleton className="mt-3 h-8 w-24" /> : <div className="mt-2 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</div>}
      {!loading && (delta !== undefined || hint) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
          {delta !== undefined && (
            <span
              className={cx(
                'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold tnum',
                delta === null || delta === 0 ? 'bg-surface-2 text-ink-2' : delta > 0 === (goodWhen === 'up') ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger',
              )}
            >
              {delta === null || delta === 0 ? <Minus className="size-3" aria-hidden /> : delta > 0 ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
              {deltaLabel ? deltaLabel(delta) : delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta}%`}
            </span>
          )}
          {hint && <span>{hint}</span>}
        </div>
      )}
    </>
  );
  const cls = 'block min-h-[124px] rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5';
  return to ? (
    <Link to={to} className={cx(cls, 'transition-[border-color,box-shadow] duration-150 hover:border-line-strong hover:shadow-md')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
