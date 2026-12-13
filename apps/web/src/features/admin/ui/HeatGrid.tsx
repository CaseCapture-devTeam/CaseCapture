import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';

export interface HeatLine {
  key: string;
  label: string;
}

/** The heat step (0 = empty ... 4 = busiest) of a cell. Anything above zero is at least step 1, so a single event is still visible. */
export function heatLevel(intensity: number | null | undefined): 0 | 1 | 2 | 3 | 4 {
  if (intensity === null || intensity === undefined || !(intensity > 0)) return 0;
  return Math.max(1, Math.min(4, Math.ceil(intensity * 4))) as 1 | 2 | 3 | 4;
}

/** Next cell for an arrow key (clamped to the grid). `null` = the key does nothing. */
export function nextCell(key: string, at: { row: number; col: number } | null, rows: number, cols: number): { row: number; col: number } | null {
  if (rows === 0 || cols === 0) return null;
  const cur = at ?? { row: 0, col: 0 };
  const clamp = (v: number, max: number) => Math.min(max - 1, Math.max(0, v));
  switch (key) {
    case 'ArrowRight':
      return at ? { row: cur.row, col: clamp(cur.col + 1, cols) } : cur;
    case 'ArrowLeft':
      return at ? { row: cur.row, col: clamp(cur.col - 1, cols) } : cur;
    case 'ArrowDown':
      return at ? { row: clamp(cur.row + 1, rows), col: cur.col } : cur;
    case 'ArrowUp':
      return at ? { row: clamp(cur.row - 1, rows), col: cur.col } : cur;
    case 'Home':
      return { row: cur.row, col: 0 };
    case 'End':
      return { row: cur.row, col: cols - 1 };
    default:
      return null;
  }
}

/**
 * A grid of coloured cells drawn with plain SVG (the weekly retention table and the 7 x 24 busiest-hours grid).
 * - Colours come from the --heat-* tokens (light and dark); where the cell is big enough the number is written inside it too.
 * - The grid is one tab stop: arrow keys move over the cells, which shows the tooltip and announces the cell; hovering or tapping does the same.
 * - A hidden table repeats every number for screen readers.
 * - It always lays out left to right (the cells are numbers and dates), and scrolls inside its own box on a narrow screen.
 * `values` null = "not applicable" (a week that has not happened yet): drawn empty, read out as such.
 */
export function HeatGrid({
  rows,
  cols,
  values,
  intensity,
  cellText,
  describe,
  title,
  description,
  cellWidth = 34,
  cellHeight = 30,
  labelWidth = 80,
  className,
}: {
  rows: HeatLine[];
  cols: HeatLine[];
  values: (number | null)[][];
  /** 0..1 per cell (default: the value relative to the biggest value). */
  intensity?: (number | null)[][];
  /** Text drawn inside a cell (default: nothing - the tooltip and the table carry the numbers). */
  cellText?: (row: number, col: number) => string | null;
  /** One sentence for a cell, used by the tooltip and by screen readers. */
  describe: (row: number, col: number, value: number | null) => string;
  title: string;
  description?: string;
  cellWidth?: number;
  cellHeight?: number;
  labelWidth?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const [active, setActive] = useState<{ row: number; col: number } | null>(null);

  const HEADER = 22;
  const width = labelWidth + cols.length * cellWidth;
  const height = HEADER + rows.length * cellHeight;
  const flat = values.flat().filter((v): v is number => v !== null);
  const max = Math.max(0, ...flat);
  const level = (r: number, c: number) => heatLevel(intensity ? intensity[r]?.[c] : max > 0 ? (values[r]?.[c] ?? 0) / max : 0);

  if (rows.length === 0 || cols.length === 0 || max === 0) {
    return (
      <figure className={cx('m-0', className)}>
        <figcaption className="sr-only">{title}</figcaption>
        <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.insights.chart.noData')}</p>
      </figure>
    );
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') return setActive(null);
    const next = nextCell(e.key, active, rows.length, cols.length);
    if (next) {
      e.preventDefault();
      setActive(next);
    }
  };

  const activeValue = active ? (values[active.row]?.[active.col] ?? null) : null;
  const tip = active ? describe(active.row, active.col, activeValue) : '';
  // Keep the tooltip inside the box: anchored left at the left edge, right at the right edge, centred in between.
  const tipStyle = active
    ? {
        left: `${((labelWidth + active.col * cellWidth + (active.col < cols.length / 4 ? 0 : active.col > (cols.length * 3) / 4 ? cellWidth : cellWidth / 2)) / width) * 100}%`,
        top: `${((HEADER + (active.row < 2 ? (active.row + 1) * cellHeight + 6 : active.row * cellHeight - 6)) / height) * 100}%`,
        transform: `translate(${active.col < cols.length / 4 ? '0' : active.col > (cols.length * 3) / 4 ? '-100%' : '-50%'}, ${active.row < 2 ? '0' : '-100%'})`,
      }
    : undefined;

  return (
    <figure className={cx('m-0', className)} dir="ltr">
      <div className="scroll-thin overflow-x-auto pb-1">
        <div
          className="relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent"
          style={{ minWidth: width, maxWidth: width * 1.6 }}
          tabIndex={0}
          role="group"
          aria-label={`${title}. ${t('console.insights.chart.heatHint')}`}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
        >
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-labelledby={`${uid}-t ${uid}-d`} className="block" focusable="false">
            <title id={`${uid}-t`}>{title}</title>
            <desc id={`${uid}-d`}>{description ?? title}</desc>
            {cols.map((c, ci) =>
              c.label ? (
                <text key={c.key} x={labelWidth + ci * cellWidth + cellWidth / 2} y={HEADER - 7} textAnchor="middle" fontSize="11" fill="var(--text-3)" className="tnum">
                  {c.label}
                </text>
              ) : null,
            )}
            {rows.map((r, ri) => (
              <g key={r.key}>
                <text x={labelWidth - 8} y={HEADER + ri * cellHeight + cellHeight / 2} textAnchor="end" dominantBaseline="middle" fontSize="11.5" fill="var(--text-2)">
                  {r.label}
                </text>
                {cols.map((c, ci) => {
                  const value = values[ri]?.[ci] ?? null;
                  const x = labelWidth + ci * cellWidth;
                  const y = HEADER + ri * cellHeight;
                  const text = value === null ? null : (cellText?.(ri, ci) ?? null);
                  const on = active?.row === ri && active?.col === ci;
                  const lv = level(ri, ci);
                  return (
                    <g key={c.key} onPointerEnter={() => setActive({ row: ri, col: ci })} onClick={() => setActive({ row: ri, col: ci })}>
                      <rect
                        x={x + 1}
                        y={y + 1}
                        width={cellWidth - 2}
                        height={cellHeight - 2}
                        rx="3"
                        fill={value === null ? 'none' : `var(--heat-${lv})`}
                        stroke={on ? 'var(--text)' : value === null ? 'var(--border)' : 'none'}
                        strokeWidth={on ? 2 : 1}
                        strokeDasharray={value === null && !on ? '2 3' : undefined}
                      />
                      {text && (
                        <text x={x + cellWidth / 2} y={y + cellHeight / 2} textAnchor="middle" dominantBaseline="middle" fontSize="11" fontWeight="600" fill={`var(--heat-${lv}-ink)`} className="tnum" pointerEvents="none">
                          {text}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            ))}
          </svg>
          {active && (
            <div className="pointer-events-none absolute z-[var(--z-popover)] w-max max-w-[16rem] rounded-xl border border-line bg-surface px-2.5 py-1.5 text-[12.5px] font-medium text-ink shadow-lg" style={tipStyle} dir="auto">
              {tip}
            </div>
          )}
          <span className="sr-only" role="status" aria-live="polite">
            {tip}
          </span>
        </div>
      </div>

      <div className="mt-2 flex items-center gap-2 text-[12px] text-ink-3" aria-hidden="true">
        <span>{t('console.insights.chart.less')}</span>
        {[0, 1, 2, 3, 4].map((n) => (
          <span key={n} className="size-3.5 rounded-[3px]" style={{ background: `var(--heat-${n})` }} />
        ))}
        <span>{t('console.insights.chart.more')}</span>
      </div>

      {/* A table never shrinks below its content, so on its own a hidden one widens the page: the wrapper clips it. */}
      <div className="sr-only">
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <td />
            {cols.map((c) => (
              <th key={c.key} scope="col">
                {c.label || c.key}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {cols.map((c, ci) => {
                const value = values[ri]?.[ci] ?? null;
                return <td key={c.key}>{value === null ? t('console.insights.chart.notYet') : describe(ri, ci, value)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}
