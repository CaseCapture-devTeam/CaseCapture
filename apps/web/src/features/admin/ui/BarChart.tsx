import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { formatNumber } from '../format';

export interface BarItem {
  key: string;
  label: string;
  value: number;
  /** Small extra text after the value, e.g. "2 dentists". */
  hint?: string;
}

/** Share (0..100) of the longest bar; a bar with a value is never thinner than a hairline so it can still be seen. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.max(1.5, Math.min(100, (value / max) * 100));
}

/**
 * Ranked horizontal bars drawn with plain SVG: a label, a bar and the value on each row. The value is always written out
 * (colour is never the only signal), and a hidden table gives screen readers the same numbers.
 * In Arabic the bars grow from the right (the track is mirrored); numbers stay readable.
 */
export function BarChart({
  items,
  title,
  description,
  lang,
  format,
  color = 'var(--chart-1)',
  max: fixedMax,
  className,
}: {
  items: BarItem[];
  title: string;
  description?: string;
  lang: string;
  /** How a value is written (default: a localised number). */
  format?: (value: number) => string;
  /** A CSS colour token. */
  color?: string;
  /** What a full-length bar means (default: the biggest value). A percent chart passes 100 so 40 % is shown as 40 % of the width. */
  max?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const fmt = format ?? ((n: number) => formatNumber(n, lang));
  const biggest = Math.max(0, ...items.map((i) => i.value));
  const max = fixedMax ?? biggest;
  const empty = items.length === 0 || biggest === 0;

  if (empty) {
    return (
      <figure className={cx('m-0', className)}>
        <figcaption className="sr-only">{title}</figcaption>
        <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.insights.chart.noData')}</p>
      </figure>
    );
  }

  return (
    <figure className={cx('m-0', className)} aria-labelledby={`${uid}-t`}>
      <figcaption id={`${uid}-t`} className="sr-only">
        {title}
        {description ? `. ${description}` : ''}
      </figcaption>
      <ul aria-hidden="true" className="m-0 flex list-none flex-col gap-1 p-0">
        {items.map((item) => (
          <li key={item.key} className="grid min-h-9 grid-cols-[minmax(6.5rem,34%)_minmax(0,1fr)_auto] items-center gap-x-3">
            <span className="min-w-0 truncate text-[13.5px] font-medium text-ink-2" title={item.label}>
              {item.label}
            </span>
            <svg viewBox="0 0 100 10" preserveAspectRatio="none" className="h-2.5 w-full rtl:-scale-x-100" focusable="false">
              <rect x="0" y="0" width="100" height="10" fill="var(--surface-3)" />
              <rect x="0" y="0" width={barPercent(item.value, max)} height="10" fill={color} />
            </svg>
            <span className="min-w-[3.5rem] text-end text-[13.5px] font-bold text-ink tnum">
              {fmt(item.value)}
              {item.hint && <span className="ms-1.5 text-[12px] font-medium text-ink-3">{item.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
      {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
      <div className="sr-only">
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{t('console.insights.chart.labelColumn')}</th>
            <th scope="col">{t('console.insights.chart.valueColumn')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.key}>
              <th scope="row">{item.label}</th>
              <td>
                {fmt(item.value)}
                {item.hint ? ` (${item.hint})` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}
