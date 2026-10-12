import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { FinanceCurrency, FinanceMonthDto } from '@casecapture/shared';
import { formatNumber } from '../format';
import { formatCompact, formatMoney, monthLabel } from '../financeLogic';
import { niceMax } from '../ui/TrendChart';

const M = { top: 24, right: 12, bottom: 30, left: 46 };
const HEIGHT = 280;
const INCOME = 'var(--chart-1)';
const EXPENSES = 'var(--chart-3)';
const PROFIT = 'var(--ok-fill)';

/** The y axis: round steps that cover every value, going below zero when a month made a loss. */
export function axisOf(months: readonly FinanceMonthDto[]): { bottom: number; top: number; step: number } {
  const usable = months.filter((m) => m.available);
  const high = Math.max(0, ...usable.flatMap((m) => [m.incomeTotal, m.expensesTotal, m.profit]));
  const low = Math.min(0, ...usable.map((m) => m.profit));
  const step = niceMax(Math.max(high, -low, 1)) / 4;
  return { bottom: -Math.ceil(-low / step) * step, top: Math.max(step, Math.ceil(high / step) * step), step };
}

/**
 * Six (or three or twelve) months at a glance: bars for income and expenses, a line for profit. Drawn with plain SVG like the other console
 * charts. The values are also written on the bars, shown on hover / arrow keys, and given to screen readers as a table. A month that cannot
 * be shown in dollars (no rate) is a dashed gap that says so.
 */
export function MonthChart({ months, currency, lang }: { months: FinanceMonthDto[]; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const uid = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setWidth(Math.max(300, el.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = months.length;
  const title = t('console.finance.chart.title', { count: n, n: formatNumber(n, lang) });
  const description = t('console.finance.chart.description');
  const axis = axisOf(months);
  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const band = plotW / Math.max(1, n);
  const barW = Math.max(6, Math.min(26, band * 0.3));
  const y = (v: number) => M.top + plotH - ((v - axis.bottom) / (axis.top - axis.bottom)) * plotH;
  const cx = (i: number) => M.left + band * (i + 0.5);
  const ticks: number[] = [];
  for (let v = axis.bottom; v <= axis.top + 1e-6; v += axis.step) ticks.push(Math.round(v));
  const showValues = band >= 58;

  // The profit line, broken where a month has no figure.
  const segments: { i: number; v: number }[][] = [];
  months.forEach((m, i) => {
    if (!m.available) {
      segments.push([]);
      return;
    }
    if (segments.length === 0) segments.push([]);
    segments[segments.length - 1]!.push({ i, v: m.profit });
  });
  const lineOf = (pts: { i: number; v: number }[]) => pts.map((p, k) => `${k === 0 ? 'M' : 'L'}${cx(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - rect.left - M.left) / band))));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step !== 0) {
      e.preventDefault();
      setActive((cur) => Math.min(n - 1, Math.max(0, (cur ?? (step > 0 ? -1 : n)) + step)));
    } else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(n - 1);
    else if (e.key === 'Escape') setActive(null);
  };

  const m = active !== null ? months[active] : null;
  const money = (v: number) => formatMoney(v, currency, lang);
  const tipLeft = active !== null ? Math.min(width - 184, Math.max(4, cx(active) + 14 > width - 192 ? cx(active) - 190 : cx(active) + 14)) : 0;

  return (
    <figure className="m-0" data-finance="chart">
      <figcaption className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-ink-2">
        <span className="sr-only">{title}</span>
        <span className="inline-flex items-center gap-2">
          <svg width="12" height="12" aria-hidden>
            <rect width="12" height="12" rx="2" fill={INCOME} />
          </svg>
          <span className="font-medium">{t('console.finance.chart.income')}</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="12" height="12" aria-hidden>
            <rect width="12" height="12" rx="2" fill={EXPENSES} />
          </svg>
          <span className="font-medium">{t('console.finance.chart.expenses')}</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="24" height="12" aria-hidden>
            <line x1="0" y1="6" x2="24" y2="6" stroke={PROFIT} strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="12" cy="6" r="4" fill={PROFIT} stroke="var(--surface)" strokeWidth="1.5" />
          </svg>
          <span className="font-medium">{t('console.finance.chart.profit')}</span>
        </span>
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
        style={{ height: HEIGHT }}
      >
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="img" aria-labelledby={`${uid}-t ${uid}-d`} className="block overflow-visible">
          <title id={`${uid}-t`}>{title}</title>
          <desc id={`${uid}-d`}>{description}</desc>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--border-strong)' : 'var(--border)'} strokeWidth="1" strokeDasharray={v === 0 ? undefined : '2 4'} />
              <text x={M.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="var(--text-3)" className="tnum">
                {formatCompact(v, lang)}
              </text>
            </g>
          ))}
          {months.map((mo, i) => (
            <g key={mo.month}>
              {active === i && <rect x={M.left + band * i} y={M.top} width={band} height={plotH} fill="var(--surface-2)" opacity="0.7" />}
              <text x={cx(i)} y={HEIGHT - 9} textAnchor="middle" fontSize="11.5" fill="var(--text-3)">
                {monthLabel(mo.month, lang, 'short')}
              </text>
              {mo.available ? (
                <>
                  <rect x={cx(i) - barW - 1} y={Math.min(y(0), y(mo.incomeTotal))} width={barW} height={Math.max(1, Math.abs(y(0) - y(mo.incomeTotal)))} rx="2" fill={INCOME} />
                  <rect x={cx(i) + 1} y={Math.min(y(0), y(mo.expensesTotal))} width={barW} height={Math.max(1, Math.abs(y(0) - y(mo.expensesTotal)))} rx="2" fill={EXPENSES} />
                  {showValues && mo.incomeTotal > 0 && (
                    <text x={cx(i) - barW / 2 - 1} y={y(mo.incomeTotal) - 5} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text)" className="tnum">
                      {formatCompact(mo.incomeTotal, lang)}
                    </text>
                  )}
                </>
              ) : (
                <g>
                  <rect x={M.left + band * i + 6} y={M.top + 6} width={Math.max(4, band - 12)} height={plotH - 12} rx="6" fill="none" stroke="var(--border-strong)" strokeDasharray="4 4" />
                  <text x={cx(i)} y={M.top + plotH / 2} textAnchor="middle" fontSize="11" fill="var(--text-3)">
                    {band >= 70 ? t('console.finance.chart.noRate') : '—'}
                  </text>
                </g>
              )}
            </g>
          ))}
          {segments.map((pts, k) =>
            pts.length > 0 ? (
              <g key={k}>
                {/* a halo in the card colour keeps the line readable where it crosses a bar */}
                <path d={lineOf(pts)} fill="none" stroke="var(--surface)" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />
                <path d={lineOf(pts)} fill="none" stroke={PROFIT} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                {pts.map((p) => (
                  <circle key={p.i} cx={cx(p.i)} cy={y(p.v)} r="4.5" fill={p.v < 0 ? 'var(--danger)' : PROFIT} stroke="var(--surface)" strokeWidth="2" />
                ))}
              </g>
            ) : null,
          )}
        </svg>

        {m && active !== null && (
          <div className="pointer-events-none absolute z-[var(--z-popover)] w-44 rounded-xl border border-line bg-surface p-2.5 text-[12.5px] shadow-lg" style={{ left: tipLeft, top: 8 }}>
            <div className="mb-1 font-bold text-ink">{monthLabel(m.month, lang, 'longYear')}</div>
            {m.available ? (
              (
                [
                  [t('console.finance.chart.income'), m.incomeTotal, INCOME],
                  [t('console.finance.chart.expenses'), m.expensesTotal, EXPENSES],
                  [t('console.finance.chart.profit'), m.profit, PROFIT],
                ] as const
              ).map(([label, value, color]) => (
                <div key={label} className="flex items-center justify-between gap-2 text-ink-2">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
                    {label}
                  </span>
                  <span className="font-bold text-ink tnum">{money(value)}</span>
                </div>
              ))
            ) : (
              <div className="text-ink-2">{t('console.finance.rate.noRate')}</div>
            )}
          </div>
        )}
        <span className="sr-only" role="status" aria-live="polite">
          {m
            ? m.available
              ? `${monthLabel(m.month, lang, 'longYear')}: ${t('console.finance.chart.income')} ${money(m.incomeTotal)}, ${t('console.finance.chart.expenses')} ${money(m.expensesTotal)}, ${t('console.finance.chart.profit')} ${money(m.profit)}`
              : `${monthLabel(m.month, lang, 'longYear')}: ${t('console.finance.rate.noRate')}`
            : ''}
        </span>
      </div>

      {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{t('console.finance.chart.month')}</th>
              <th scope="col">{t('console.finance.chart.income')}</th>
              <th scope="col">{t('console.finance.chart.expenses')}</th>
              <th scope="col">{t('console.finance.chart.profit')}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((mo) => (
              <tr key={mo.month}>
                <th scope="row">{monthLabel(mo.month, lang, 'longYear')}</th>
                {mo.available ? (
                  <>
                    <td>{money(mo.incomeTotal)}</td>
                    <td>{money(mo.expensesTotal)}</td>
                    <td>{mo.profit < 0 ? `${money(mo.profit)} (${t('console.finance.chart.loss')})` : money(mo.profit)}</td>
                  </>
                ) : (
                  <td colSpan={3}>{t('console.finance.rate.noRate')}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
