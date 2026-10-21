import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { niceMax } from '../ui/TrendChart';
import { formatNumber } from '../format';

export interface ColumnSegment {
  id: string;
  label: string;
  value: number;
  color: string;
}
export interface ColumnPoint {
  key: string;
  /** The short label under the column. */
  label: string;
  segments: ColumnSegment[];
  /** The newest week is still running: its column is drawn lighter and its caption says so. */
  running?: boolean;
}

const H = 180;
const TOP = 24;
const BOTTOM = 26;

/**
 * Columns drawn with plain SVG: one column per week or month, stacked by channel, with an optional dashed target line.
 * The numbers are always available as a table for screen readers; the legend and the table never rely on colour alone. In Arabic the time runs right to left.
 */
export function Columns({
  points,
  title,
  description,
  lang,
  target,
  targetLabel,
  runningLabel,
  empty,
}: {
  points: ColumnPoint[];
  title: string;
  description: string;
  lang: string;
  /** A horizontal dashed line at this value (the weekly target). */
  target?: number | null;
  targetLabel?: string;
  runningLabel?: string;
  empty?: string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const rtl = lang === 'ar';
  const totals = points.map((p) => p.segments.reduce((s, x) => s + x.value, 0));
  const max = niceMax(Math.max(1, ...totals, target ?? 0));
  const n = Math.max(1, points.length);
  const W = 640;
  const left = 34;
  const slot = (W - left - 6) / n;
  const bar = Math.min(34, slot * 0.64);
  const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / max);
  const fmt = (v: number) => formatNumber(v, lang);
  const none = totals.every((x) => x === 0) && !target;
  const order = rtl ? [...points.keys()].reverse() : [...points.keys()];

  return (
    <figure className="m-0" data-marketing="columns">
      <figcaption className="sr-only">{`${title}. ${description}`}</figcaption>
      {none ? (
        <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">
          {empty ?? t('console.marketing.chartEmpty')}
        </p>
      ) : (
        <div className="overflow-x-auto" data-marketing="columns-scroll">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-labelledby={`${uid}-t`}
            className="block h-auto w-full min-w-[460px]"
            preserveAspectRatio="xMidYMid meet"
          >
            <title id={`${uid}-t`}>{`${title}. ${description}`}</title>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={left} x2={W - 4} y1={y(max * f)} y2={y(max * f)} stroke="var(--border)" strokeWidth={1} />
                <text x={left - 6} y={y(max * f) + 4} textAnchor="end" fontSize={11} fill="var(--text-3)">
                  {fmt(Math.round(max * f))}
                </text>
              </g>
            ))}
            {order.map((pi, col) => {
              const p = points[pi]!;
              const cx0 = left + slot * col + slot / 2;
              let acc = 0;
              return (
                <g key={p.key} opacity={p.running ? 0.55 : 1}>
                  {p.segments
                    .filter((s) => s.value > 0)
                    .map((s) => {
                      const y1 = y(acc + s.value);
                      const y0 = y(acc);
                      acc += s.value;
                      return (
                        <rect
                          key={s.id}
                          x={cx0 - bar / 2}
                          y={y1}
                          width={bar}
                          height={Math.max(1, y0 - y1)}
                          fill={s.color}
                          rx={2}
                          stroke="var(--surface)"
                          strokeWidth={1}
                        />
                      );
                    })}
                  <text x={cx0} y={H - 8} textAnchor="middle" fontSize={10.5} fill="var(--text-3)">
                    {p.label}
                  </text>
                </g>
              );
            })}
            {target ? (
              <g>
                <line x1={left} x2={W - 4} y1={y(target)} y2={y(target)} stroke="var(--text)" strokeWidth={1.5} strokeDasharray="6 4" />
                <text
                  x={rtl ? left + 2 : W - 6}
                  y={y(target) - 4}
                  textAnchor={rtl ? 'start' : 'end'}
                  fontSize={11}
                  fontWeight={700}
                  fill="var(--text)"
                >
                  {targetLabel}
                </text>
              </g>
            ) : null}
          </svg>
        </div>
      )}
      {runningLabel && points.some((p) => p.running) && <p className="m-0 mt-1 text-[12px] text-ink-3">{runningLabel}</p>}
      {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
      <div className="sr-only">
        <table className="sr-only">
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{t('console.marketing.period')}</th>
              {(points[0]?.segments ?? []).map((s) => (
                <th key={s.id} scope="col">
                  {s.label}
                </th>
              ))}
              <th scope="col">{t('console.marketing.total')}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={p.key} className={cx(p.running && 'running')}>
                <th scope="row">{p.label}</th>
                {p.segments.map((s) => (
                  <td key={s.id}>{fmt(s.value)}</td>
                ))}
                <td>{fmt(totals[i]!)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
