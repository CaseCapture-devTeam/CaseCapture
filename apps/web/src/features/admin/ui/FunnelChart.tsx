import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { formatNumber, formatPercent } from '../format';
import { barPercent } from './BarChart';

export interface FunnelStep {
  key: string;
  label: string;
  count: number;
  /** Share of the step before, 0..1 (null for the first step or when that step is empty). */
  ofPrevious: number | null;
  /** Share of everyone at the top of the funnel, 0..1. */
  ofStart: number | null;
  /** Extra content on the step's last line (the share funnel puts its change against the previous period here). */
  note?: ReactNode;
}

/**
 * A funnel drawn with plain SVG: one centred bar per step, narrower as people drop out. Every step writes its count and its
 * percentages next to the bar (colour and width are never the only signal); a hidden table repeats the numbers.
 */
export function FunnelChart({
  steps,
  title,
  description,
  lang,
  className,
  showStart = true,
}: {
  steps: FunnelStep[];
  title: string;
  description?: string;
  lang: string;
  className?: string;
  /** Write each step as a share of the top step too (a funnel whose steps count different things leaves this out). */
  showStart?: boolean;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const top = steps[0]?.count ?? 0;
  const pct = (share: number | null) => (share === null ? '—' : formatPercent(share * 100, lang));

  if (steps.length === 0 || top === 0) {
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
      <ol aria-hidden="true" className="m-0 flex list-none flex-col gap-3.5 p-0">
        {steps.map((step, i) => (
          <li key={step.key}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-[13.5px] font-semibold text-ink-2">{step.label}</span>
              <span className="text-[18px] font-bold leading-none text-ink tnum">{formatNumber(step.count, lang)}</span>
            </div>
            <svg viewBox="0 0 100 14" preserveAspectRatio="none" className="mt-1.5 h-3.5 w-full" focusable="false">
              <rect x="0" y="0" width="100" height="14" fill="var(--surface-3)" />
              <rect x={(100 - barPercent(step.count, top)) / 2} y="0" width={barPercent(step.count, top)} height="14" fill="var(--chart-1)" />
            </svg>
            <div className="mt-1 flex flex-wrap gap-x-3 text-[12.5px] text-ink-3 tnum">
              {showStart && <span>{t('console.insights.chart.ofStart', { percent: pct(step.ofStart) })}</span>}
              {i > 0 && <span>{t('console.insights.chart.ofPrevious', { percent: pct(step.ofPrevious) })}</span>}
              {step.note}
            </div>
          </li>
        ))}
      </ol>
      {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
      <div className="sr-only">
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{t('console.insights.chart.stepColumn')}</th>
            <th scope="col">{t('console.insights.chart.valueColumn')}</th>
            {showStart && <th scope="col">{t('console.insights.chart.ofStartColumn')}</th>}
            <th scope="col">{t('console.insights.chart.ofPreviousColumn')}</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((step, i) => (
            <tr key={step.key}>
              <th scope="row">{step.label}</th>
              <td>{formatNumber(step.count, lang)}</td>
              {showStart && <td>{pct(step.ofStart)}</td>}
              <td>{i === 0 ? '—' : pct(step.ofPrevious)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}
