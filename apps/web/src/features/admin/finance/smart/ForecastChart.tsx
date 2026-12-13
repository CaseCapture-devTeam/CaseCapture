import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaQuery } from '@/lib/hooks';
import { cx } from '@/ui/primitives';
import type { ForecastRow } from '../../financeSmart';
import { formatCompact, monthLabel } from '../../financeLogic';

/** A friendly step for the money axis (1, 2, 2.5, 5 times a power of ten) that gives at most about six gridlines. */
function niceStep(span: number): number {
  const raw = Math.max(1, span) / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= raw) return m * pow;
  return 10 * pow;
}

export interface ChartSeries {
  rows: ForecastRow[];
  /** The legend name of the dashed comparison line. */
  name: string;
}

/**
 * Profit a month for the next twelve months: the expected line, the range it could land in as a band, and (optionally) a second scenario as a dashed line, with the month the expected
 * profit turns positive marked. Drawn as SVG with the console's chart colours, so it follows light and dark; a screen reader gets the same facts as one sentence.
 */
export function ForecastChart({
  rows,
  compare,
  turns,
  lang,
  title,
}: {
  rows: ForecastRow[];
  compare: ChartSeries | null;
  turns: number | 'already' | null;
  lang: string;
  title: string;
}) {
  const { t } = useTranslation();
  const narrow = useMediaQuery('(max-width: 639px)');
  const W = narrow ? 400 : 860;
  const H = 300;
  const PAD = narrow ? { top: 34, right: 10, bottom: 30, left: 44 } : { top: 30, right: 16, bottom: 30, left: 56 };
  const id = useId();
  const all = [...rows.flatMap((r) => [r.low, r.high, r.profit]), ...(compare ? compare.rows.map((r) => r.profit) : [])];
  const step = niceStep(Math.max(...all, 0) - Math.min(...all, 0));
  const top = Math.ceil(Math.max(...all, 0) / step) * step || step;
  const bottom = Math.floor(Math.min(...all, 0) / step) * step;
  const n = rows.length;
  // A chart reads left to right in both languages (numbers and time axes do); the words around it follow the page.
  const x = (i: number) => PAD.left + ((W - PAD.left - PAD.right) * (i + 0.5)) / n;
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - bottom) / (top - bottom));
  const line = (r: ForecastRow[]) => r.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.profit).toFixed(1)}`).join(' ');
  const band =
    `${rows.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.high).toFixed(1)}`).join(' ')} ` + rows.map((_p, i) => `L${x(n - 1 - i).toFixed(1)},${y(rows[n - 1 - i]!.low).toFixed(1)}`).join(' ') + ' Z';
  const ticks: number[] = [];
  for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);
  // The marker is for a real crossing from loss to profit; a business already in profit says so in words instead.
  const turnIdx = typeof turns === 'number' ? turns : -1;
  const turnMonth = turnIdx >= 0 ? monthLabel(rows[turnIdx]!.month, lang, 'longYear') : null;
  const badge = turnMonth ? t('console.finance.smart.forecast.turns', { month: turnMonth }) : null;
  const summary = turnMonth ? t('console.finance.smart.forecast.chartLabelTurns', { title, month: turnMonth }) : turns === 'already' ? t('console.finance.smart.forecast.chartLabelAlready', { title }) : t('console.finance.smart.forecast.chartLabelNever', { title });

  return (
    <figure className="m-0" data-finance="forecast-chart">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-ink-2">
        <span className="inline-flex items-center gap-2">
          <svg width="24" height="12" aria-hidden>
            <line x1="0" y1="6" x2="24" y2="6" stroke="var(--chart-1)" strokeWidth="3" strokeLinecap="round" />
          </svg>
          <span className="font-medium">{t('console.finance.smart.forecast.legendExpected')}</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <svg width="14" height="12" aria-hidden>
            <rect width="14" height="12" rx="2" fill="var(--chart-1)" opacity="0.18" />
          </svg>
          <span className="font-medium">{t('console.finance.smart.forecast.legendRange')}</span>
        </span>
        {compare && (
          <span className="inline-flex items-center gap-2">
            <svg width="24" height="12" aria-hidden>
              <line x1="0" y1="6" x2="24" y2="6" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="4 3" />
            </svg>
            <span className="font-medium">{compare.name}</span>
          </span>
        )}
      </figcaption>
      <div className="overflow-x-auto" dir="ltr">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t`} className={cx('block h-auto w-full', !narrow && 'min-w-[520px]')}>
          <title id={`${id}-t`}>{summary}</title>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--border-strong)' : 'var(--border)'} strokeDasharray={v === 0 ? undefined : '2 4'} />
              <text x={PAD.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="var(--text-3)" className="tnum">
                {v === 0 ? '0' : `${v < 0 ? '-' : ''}${formatCompact(Math.abs(v), lang)}`}
              </text>
            </g>
          ))}
          <rect x={PAD.left} y={y(0)} width={W - PAD.left - PAD.right} height={Math.max(0, y(bottom) - y(0))} fill="var(--danger)" opacity="0.05" />
          {rows.map((r, i) => (
            <text key={r.month} x={x(i)} y={H - 9} textAnchor="middle" fontSize="11.5" fill="var(--text-3)" opacity={narrow && i % 2 ? 0 : 1}>
              {monthLabel(r.month, lang, 'short')}
            </text>
          ))}
          <path d={band} fill="var(--chart-1)" opacity="0.16" />
          {compare && <path d={line(compare.rows)} fill="none" stroke="var(--text-3)" strokeWidth="2" strokeDasharray="5 4" />}
          <path d={line(rows)} fill="none" stroke="var(--chart-1)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          {rows.map((r, i) => (
            <circle key={r.month} cx={x(i)} cy={y(r.profit)} r="3.5" fill={r.profit > 0 ? 'var(--ok-fill)' : 'var(--danger)'} stroke="var(--surface)" strokeWidth="1.5" />
          ))}
          {badge && turnIdx >= 0 && (
            <g>
              <line x1={x(turnIdx)} x2={x(turnIdx)} y1={PAD.top - 6} y2={y(0)} stroke="var(--ok-fill)" strokeWidth="1.5" strokeDasharray="3 3" />
              <rect x={Math.min(W - 232, Math.max(PAD.left, x(turnIdx) - 110))} y={2} width="220" height="24" rx="12" fill="var(--ok-fill)" />
              <text x={Math.min(W - 122, Math.max(PAD.left + 110, x(turnIdx)))} y="18" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--on-ok-fill)">
                {badge}
              </text>
            </g>
          )}
        </svg>
      </div>
    </figure>
  );
}
