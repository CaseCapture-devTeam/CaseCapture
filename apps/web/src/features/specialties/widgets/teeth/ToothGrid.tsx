/**
 * The tooth buttons of the chart: two arches as the VIEWER sees them (the patient's right is on the viewer's left), in the
 * chosen numbering system. Shared by the full tooth chart and by the small "choose teeth" picker of the schema widgets.
 *
 * The chart keeps its physical layout (left is left) in Arabic too: `dir="ltr"` is set here on purpose, because the tooth
 * numbers and the clinical orientation do not mirror. Every tooth is a real <button> (focusable, 44 px wide at least);
 * arrow keys move between teeth (left/right along the arch, up/down to the other arch), Enter/Space activates.
 */
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { cx } from '@/ui/primitives';
import { SCREEN_PALETTE, TOOTH_H, TOOTH_W, legendPrims, toothPrims, type Prim } from './art';
import { ARCH_ORDER, isUpper, quadrantOf, toothGlyph, type Dentition, type NumberingSystem, type Quadrant } from './numbering';
import type { ToothStatusId } from './model';

function drawPrim(p: Prim, i: number): ReactElement {
  const style = {
    fill: p.fill ?? 'none',
    stroke: p.stroke,
    strokeWidth: p.sw,
    opacity: p.op,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    ...(p.t === 'path' && p.dash ? { strokeDasharray: p.dash } : {}),
  };
  if (p.t === 'path') return <path key={i} d={p.d} style={style} />;
  if (p.t === 'circle') return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} style={style} />;
  return <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.rx} style={style} />;
}

/** One tooth drawn with its statuses. Colours follow the theme tokens, so light and dark both work. */
export const ToothSvg = memo(function ToothSvg({ fdi, statuses, className }: { fdi: string; statuses: readonly ToothStatusId[]; className?: string }) {
  const key = statuses.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the statuses list
  const prims = useMemo(() => toothPrims(fdi, statuses, SCREEN_PALETTE), [fdi, key]);
  return (
    <svg viewBox={`0 0 ${TOOTH_W} ${TOOTH_H}`} className={className} aria-hidden focusable="false">
      <g transform={isUpper(fdi) ? undefined : `translate(0 ${TOOTH_H}) scale(1 -1)`}>{prims.map(drawPrim)}</g>
    </svg>
  );
});

/** The mark of one status on a plain tooth, for legends and pickers. */
export function StatusSwatch({ status, className }: { status: ToothStatusId; className?: string }) {
  const prims = useMemo(() => legendPrims(status, SCREEN_PALETTE), [status]);
  return (
    <svg viewBox={`0 0 ${TOOTH_W} ${TOOTH_H}`} className={className} aria-hidden focusable="false">
      {prims.map(drawPrim)}
    </svg>
  );
}

const BRACKET: Record<Quadrant, string> = {
  UR: 'border-b-[1.5px] border-r-[1.5px]',
  UL: 'border-b-[1.5px] border-l-[1.5px]',
  LR: 'border-t-[1.5px] border-r-[1.5px]',
  LL: 'border-t-[1.5px] border-l-[1.5px]',
};

/** Rows of the chart from top to bottom, each in viewer order: the upper arch first, the lower arch below. */
export function chartRows(dentition: Dentition): string[][] {
  const perm = (a: 'upper' | 'lower') => [...ARCH_ORDER.permanent[a]];
  const prim = (a: 'upper' | 'lower') => [...ARCH_ORDER.primary[a]];
  if (dentition === 'permanent') return [perm('upper'), perm('lower')];
  if (dentition === 'primary') return [prim('upper'), prim('lower')];
  return [perm('upper'), prim('upper'), prim('lower'), perm('lower')];
}

export interface ToothGridProps {
  dentition: Dentition;
  system: NumberingSystem;
  /** Statuses to draw on a tooth (the picker draws none). */
  statusOf?: (fdi: string) => readonly ToothStatusId[];
  selected?: ReadonlySet<string>;
  /** Selection mode: buttons report `aria-pressed`. */
  pressable?: boolean;
  /** The accessible name of a tooth button. */
  label: (fdi: string) => string;
  onPick: (fdi: string, el: HTMLButtonElement) => void;
  /** Used to name the groups ("Upper teeth", "Lower teeth"). */
  groupLabels?: { upper: string; lower: string };
  className?: string;
}

export function ToothGrid({ dentition, system, statusOf, selected, pressable, label, onPick, groupLabels, className }: ToothGridProps) {
  const rows = useMemo(() => chartRows(dentition), [dentition]);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const [focusFdi, setFocusFdi] = useState<string>(() => rows[0][0]);
  const tabbable = rows.some((r) => r.includes(focusFdi)) ? focusFdi : rows[0][0];

  const move = useCallback(
    (fdi: string, key: string): boolean => {
      const r = rows.findIndex((row) => row.includes(fdi));
      if (r < 0) return false;
      const i = rows[r].indexOf(fdi);
      let target: string | undefined;
      if (key === 'ArrowLeft') target = rows[r][i - 1];
      else if (key === 'ArrowRight') target = rows[r][i + 1];
      else if (key === 'Home') target = rows[r][0];
      else if (key === 'End') target = rows[r][rows[r].length - 1];
      else if (key === 'ArrowUp' || key === 'ArrowDown') {
        const nr = r + (key === 'ArrowUp' ? -1 : 1);
        if (nr < 0 || nr >= rows.length) return true;
        // Rows are centred on the midline: shorter rows (primary teeth) sit in the middle of the longer ones.
        const j = Math.min(rows[nr].length - 1, Math.max(0, Math.round(i + (rows[nr].length - rows[r].length) / 2)));
        target = rows[nr][j];
      } else return false;
      if (target) {
        setFocusFdi(target);
        refs.current.get(target)?.focus();
      }
      return true;
    },
    [rows],
  );

  const onKeyDown = (fdi: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (move(fdi, e.key)) e.preventDefault();
  };

  const widest = Math.max(...rows.map((r) => r.length));
  return (
    <div dir="ltr" className={cx('flex flex-col', className)}>
      {rows.map((row, ri) => {
        const upper = isUpper(row[0]);
        const half = row.length / 2;
        const firstOfArch = ri === 0 || isUpper(rows[ri - 1][0]) !== upper;
        return (
          <div key={ri} className={cx(!firstOfArch && 'mt-1')}>
            {firstOfArch && ri > 0 && (
              <div aria-hidden className="my-2 flex justify-between px-1 text-[11px] font-bold tracking-wide text-ink-3">
                <span>R</span>
                <span>L</span>
              </div>
            )}
            <div
              role="group"
              aria-label={upper ? groupLabels?.upper : groupLabels?.lower}
              className="mx-auto flex"
              style={{ width: `${(row.length / widest) * 100}%` }}
            >
              {[row.slice(0, half), row.slice(half)].map((side, si) => (
                <div key={si} className={cx('flex min-w-0 flex-1', si === 1 && 'ms-3 border-s border-dashed border-line-strong ps-3')}>
                  {side.map((fdi) => {
                    const statuses = statusOf?.(fdi) ?? [];
                    const on = selected?.has(fdi) ?? false;
                    const glyph = (
                      <span
                        className={cx(
                          'inline-flex min-w-5 items-center justify-center px-0.5 text-[12px] font-bold leading-none tabular-nums',
                          statuses.length ? 'text-ink' : 'text-ink-3',
                          system === 'Palmer' && cx('border-ink-3', BRACKET[quadrantOf(fdi)], upper ? 'pb-1' : 'pt-1'),
                        )}
                      >
                        {toothGlyph(fdi, system)}
                      </span>
                    );
                    return (
                      <button
                        key={fdi}
                        ref={(el) => {
                          if (el) refs.current.set(fdi, el);
                          else refs.current.delete(fdi);
                        }}
                        type="button"
                        data-fdi={fdi}
                        aria-label={label(fdi)}
                        aria-pressed={pressable ? on : undefined}
                        tabIndex={fdi === tabbable ? 0 : -1}
                        onFocus={() => setFocusFdi(fdi)}
                        onKeyDown={onKeyDown(fdi)}
                        onClick={(e) => onPick(fdi, e.currentTarget)}
                        className={cx(
                          'flex min-h-[88px] min-w-11 flex-1 basis-0 select-none flex-col items-center gap-1 rounded-lg px-px py-1 outline-none',
                          'transition-colors duration-150 hover:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/50',
                          upper ? 'justify-start' : 'flex-col-reverse justify-start',
                          on && 'bg-accent-soft ring-2 ring-accent',
                        )}
                      >
                        {glyph}
                        <ToothSvg fdi={fdi} statuses={statuses} className="w-full max-w-[46px]" />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
