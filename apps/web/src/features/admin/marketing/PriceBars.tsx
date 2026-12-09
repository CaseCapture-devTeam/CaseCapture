import type { ReactNode } from 'react';
import { cx } from '@/ui/primitives';
import { barPercent } from '../ui/BarChart';

export interface PriceBar {
  id: string;
  label: string;
  /** A small line under the name. */
  sub?: string;
  /** The first (or only) value, in the same unit as `max`. */
  low: number;
  /** A range: the bar is solid up to `low` and lighter up to `high`. */
  high?: number;
  /** What is written at the end of the row (always written out: colour is never the only signal). */
  text: string;
  /** Ours stand out (accent colour); the rest are the research. */
  ours?: boolean;
  /** Something at the end of the row, such as a source link. */
  aside?: ReactNode;
}

/**
 * Horizontal bars for prices: the name and the value on top, the bar under them (so a phone never needs a sideways scroll). A range shows its low end solid and
 * the rest lighter. Drawn with plain SVG like the other console charts; in Arabic the bars grow from the right. `max` is what a full bar means.
 */
export function PriceBars({ rows, max, title, className }: { rows: PriceBar[]; max: number; title: string; className?: string }) {
  return (
    <figure className={cx('m-0', className)} data-marketing="price-bars">
      <figcaption className="sr-only">{title}</figcaption>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((r) => (
          <li key={r.id} data-bar={r.id} data-ours={r.ours ? 'true' : undefined} className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className={cx('min-w-0 text-[13.5px]', r.ours ? 'font-bold text-accent-text' : 'font-medium text-ink-2')}>{r.label}</span>
              <span className="text-[13.5px] font-bold text-ink tnum">{r.text}</span>
            </div>
            <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="mt-1 h-2.5 w-full rtl:-scale-x-100" focusable="false" aria-hidden="true">
              <rect x="0" y="0" width="100" height="10" fill="var(--surface-3)" />
              {r.high !== undefined && r.high > r.low && <rect x="0" y="0" width={barPercent(r.high, max)} height="10" fill={r.ours ? 'var(--accent)' : 'var(--chart-1)'} opacity={0.35} />}
              <rect x="0" y="0" width={barPercent(r.low, max)} height="10" fill={r.ours ? 'var(--accent)' : 'var(--chart-1)'} />
            </svg>
            {(r.sub || r.aside) && (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[12.5px] text-ink-3">
                {r.sub && <span className="min-w-0">{r.sub}</span>}
                {r.aside}
              </div>
            )}
          </li>
        ))}
      </ul>
    </figure>
  );
}
