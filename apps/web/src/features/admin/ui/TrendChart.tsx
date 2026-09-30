import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNumber, formatShortDay } from '../format';

export interface TrendSeries {
  key: string;
  label: string;
  /** A CSS colour token, e.g. `var(--chart-1)`. */
  color: string;
  /** Draw dashed so the two lines differ by more than colour. */
  dashed?: boolean;
  /** Fill the area under the line. */
  area?: boolean;
}

export type TrendPoint = { date: string } & Record<string, number | string>;

/** A top for the y axis that is four equal, round steps high, so the gridlines read naturally. */
export function niceMax(max: number): number {
  if (max <= 0) return 4;
  // Four gridlines: pick a whole-number step (1, 2, 5 × 10^k) so the labels are 0, step, 2×step …
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  const step = Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow);
  return step * 4;
}

/** Index of the point closest to an x position inside the plot. */
export function nearestIndex(x: number, left: number, plotWidth: number, count: number): number {
  if (count <= 1) return 0;
  const ratio = (x - left) / plotWidth;
  return Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1))));
}

const M = { top: 14, right: 14, bottom: 28, left: 38 };

/**
 * A small line/area chart drawn with plain SVG (no chart library). Hover or use the arrow keys to read a day's values;
 * a hidden table gives screen readers the same numbers. Lines differ by dash pattern as well as colour.
 */
export function TrendChart({ data, series, height = 240, lang, title, description }: { data: TrendPoint[]; series: TrendSeries[]; height?: number; lang: string; title: string; description: string }) {
  const { t } = useTranslation();
  const uid = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(Math.max(280, el.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = data.length;
  const plotW = width - M.left - M.right;
  const plotH = height - M.top - M.bottom;
  const top = useMemo(() => niceMax(Math.max(0, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)))), [data, series]);

  // In Arabic the time axis still runs left to right (numbers and dates are read that way), so no mirroring of the plot.
  const x = (i: number) => M.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => M.top + plotH - (v / top) * plotH;
  const path = (key: string) => data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(Number(d[key]) || 0).toFixed(1)}`).join(' ');
  const areaPath = (key: string) => `${path(key)} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;

  const ticks = [0, 1, 2, 3, 4].map((i) => (top / 4) * i);
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 78))));

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setActive(nearestIndex(e.clientX - rect.left, M.left, plotW, n));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step !== 0) {
      e.preventDefault();
      const delta = rtl ? -step : step;
      setActive((cur) => Math.min(n - 1, Math.max(0, (cur ?? (delta > 0 ? -1 : n)) + delta)));
    } else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(n - 1);
    else if (e.key === 'Escape') setActive(null);
  };

  const point = active !== null ? data[active] : null;
  const tipLeft = active !== null ? Math.min(width - 168, Math.max(4, x(active) + 12 > width - 176 ? x(active) - 172 : x(active) + 12)) : 0;
  const totals = series.map((s) => ({ ...s, total: data.reduce((sum, d) => sum + (Number(d[s.key]) || 0), 0) }));

  return (
    <figure className="m-0">
      <figcaption className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        {totals.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-2 text-[13px] text-ink-2">
            <svg width="22" height="8" aria-hidden>
              <line x1="0" y1="4" x2="22" y2="4" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeDasharray={s.dashed ? '5 4' : undefined} />
            </svg>
            <span className="font-medium">{s.label}</span>
            <span className="font-bold text-ink tnum">{formatNumber(s.total, lang)}</span>
          </span>
        ))}
      </figcaption>

      <div
        ref={wrap}
        className="relative touch-pan-y select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent"
        tabIndex={0}
        role="group"
        aria-label={`${title}. ${t('console.chart.keyboardHint')}`}
        onPointerMove={onMove}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        style={{ height }}
      >
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={`${uid}-t ${uid}-d`} className="block overflow-visible">
          <title id={`${uid}-t`}>{title}</title>
          <desc id={`${uid}-d`}>{description}</desc>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth="1" strokeDasharray={v === 0 ? undefined : '2 4'} />
              <text x={M.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="var(--text-3)" className="tnum">
                {formatNumber(Math.round(v), lang)}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            i % labelEvery === 0 ? (
              <text key={d.date} x={x(i)} y={height - 8} textAnchor="middle" fontSize="11" fill="var(--text-3)">
                {formatShortDay(d.date, lang)}
              </text>
            ) : null,
          )}
          {series.map((s) =>
            s.area ? <path key={`${s.key}-a`} d={areaPath(s.key)} fill={s.color} opacity="0.1" /> : null,
          )}
          {series.map((s) => (
            <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '6 4' : undefined} />
          ))}
          {active !== null && (
            <g pointerEvents="none">
              <line x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + plotH} stroke="var(--border-strong)" strokeWidth="1" />
              {series.map((s) => (
                <circle key={s.key} cx={x(active)} cy={y(Number(data[active][s.key]) || 0)} r="4.5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />
              ))}
            </g>
          )}
        </svg>

        {point && active !== null && (
          <div
            className="pointer-events-none absolute z-[var(--z-popover)] w-40 rounded-xl border border-line bg-surface p-2.5 text-[12.5px] shadow-lg"
            style={{ left: tipLeft, top: 8 }}
          >
            <div className="mb-1 font-bold text-ink">{formatShortDay(point.date, lang)}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-2 text-ink-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                  {s.label}
                </span>
                <span className="font-bold text-ink tnum">{formatNumber(Number(point[s.key]) || 0, lang)}</span>
              </div>
            ))}
          </div>
        )}
        <span className="sr-only" role="status" aria-live="polite">
          {point ? `${formatShortDay(point.date, lang)}: ${series.map((s) => `${s.label} ${Number(point[s.key]) || 0}`).join(', ')}` : ''}
        </span>
      </div>

      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{t('console.chart.date')}</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.date}>
              <th scope="row">{formatShortDay(d.date, lang)}</th>
              {series.map((s) => (
                <td key={s.key}>{Number(d[s.key]) || 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
