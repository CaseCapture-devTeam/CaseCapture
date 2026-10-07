/**
 * The tooth buttons of the chart: two arches as the VIEWER sees them (the patient's right is on the viewer's left), in the
 * chosen numbering system. Shared by the full tooth chart and by the small "choose teeth" picker of the schema widgets.
 *
 * The chart keeps its physical layout (left is left) in Arabic too: `dir="ltr"` is set here on purpose, because the tooth
 * numbers and the clinical orientation do not mirror. Every tooth is a real <button> (focusable; 44 px wide at least below `lg`, where the chart scrolls sideways instead of shrinking);
 * arrow keys move between teeth (left/right along the arch, up/down to the other arch), Enter/Space activates.
 */
import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BADGE_FONT, BADGE_H, BADGE_W, SCREEN_PALETTE, TOOTH_H, TOOTH_W, legendPrims, toothPrims, type Prim } from './art';
import type { MarkContext } from './marks';
import { ARCH_ORDER, isUpper, quadrantOf, toothGlyph, type Dentition, type NumberingSystem, type Quadrant } from './numbering';
import { FADED_OPACITY, FADED_SCREEN } from './planArt';

function drawPrim(p: Prim, i: number): ReactElement {
  if (p.t === 'badge') {
    return (
      <g key={i} transform={`translate(${p.cx} ${p.cy})${p.flip ? ' scale(1 -1)' : ''}`}>
        <rect x={-BADGE_W / 2} y={-BADGE_H / 2} width={BADGE_W} height={BADGE_H} rx={BADGE_H / 2} style={{ fill: p.fill }} />
        <text x={0} y={2.7} textAnchor="middle" fontFamily={BADGE_FONT} fontSize={7.5} fontWeight={700} style={{ fill: p.ink }}>
          {p.text}
        </text>
      </g>
    );
  }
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

/** A second layer drawn over the statuses (the planned-treatment marks): the ids it holds on this tooth and how to draw them. */
export interface ToothOverlay {
  ids: readonly string[];
  /** Must be a stable function (a module-level one), so a tooth only redraws when its own marks change. */
  prims: (fdi: string, ids: readonly string[], marks?: MarkContext) => Prim[];
  /** The option tree and label snapshot the marks are read from (default: the built-in tree). */
  marks?: MarkContext;
}

/** A cheap signature of a mark context, so a tooth only redraws when the tree or the snapshot it reads really changed. */
const marksKey = (m?: MarkContext): string => (m?.labels ? JSON.stringify(m.labels) : '');
const sameMarks = (a?: MarkContext, b?: MarkContext): boolean => a?.tree === b?.tree && marksKey(a) === marksKey(b);

/**
 * One tooth drawn with its statuses. Colours follow the theme tokens, so light and dark both work. With `faded` the statuses are
 * drawn in neutral grey at a third of their strength (today's findings under a plan); an `overlay` is drawn on top at full strength.
 */
type ToothSvgProps = { fdi: string; statuses: readonly string[]; className?: string; faded?: boolean; overlay?: ToothOverlay; marks?: MarkContext };
const sameTooth = (a: ToothSvgProps, b: ToothSvgProps) =>
  a.fdi === b.fdi &&
  a.className === b.className &&
  !!a.faded === !!b.faded &&
  a.statuses.join(',') === b.statuses.join(',') &&
  (a.overlay?.ids.join(',') ?? '') === (b.overlay?.ids.join(',') ?? '') &&
  a.overlay?.prims === b.overlay?.prims &&
  sameMarks(a.marks, b.marks) &&
  sameMarks(a.overlay?.marks, b.overlay?.marks);

export const ToothSvg = memo(function ToothSvg({
  fdi,
  statuses,
  className,
  faded,
  overlay,
  marks,
}: ToothSvgProps) {
  const key = statuses.join(',');
  const overlayKey = overlay?.ids.join(',') ?? '';
  const baseKey = marksKey(marks);
  const overKey = marksKey(overlay?.marks);
  const base = useMemo(() => toothPrims(fdi, statuses, faded ? FADED_SCREEN : SCREEN_PALETTE, marks), [fdi, key, faded, marks?.tree, baseKey]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` stands for the statuses list, `baseKey` for the label snapshot
  const over = useMemo(() => (overlay && overlay.ids.length ? overlay.prims(fdi, overlay.ids, overlay.marks) : []), [fdi, overlayKey, overlay?.prims, overlay?.marks?.tree, overKey]); // eslint-disable-line react-hooks/exhaustive-deps -- `overlayKey` stands for the ids
  return (
    <svg viewBox={`0 0 ${TOOTH_W} ${TOOTH_H}`} className={className} aria-hidden focusable="false">
      <g transform={isUpper(fdi) ? undefined : `translate(0 ${TOOTH_H}) scale(1 -1)`}>
        {faded && statuses.length ? <g opacity={FADED_OPACITY}>{base.map(drawPrim)}</g> : base.map(drawPrim)}
        {over.map(drawPrim)}
      </g>
    </svg>
  );
}, sameTooth);

/** The mark of one status on a plain tooth, for legends and pickers. */
export function StatusSwatch({ status, className, marks }: { status: string; className?: string; marks?: MarkContext }) {
  const baseKey = marksKey(marks);
  const prims = useMemo(() => legendPrims(status, SCREEN_PALETTE, marks), [status, marks?.tree, baseKey]); // eslint-disable-line react-hooks/exhaustive-deps -- `baseKey` stands for the label snapshot
  return (
    <svg viewBox={`0 0 ${TOOTH_W} ${TOOTH_H}`} className={className} aria-hidden focusable="false">
      {prims.map(drawPrim)}
    </svg>
  );
}

/** Any list of marks in the 40 × 64 tooth box, as a small picture (the planned items' swatches). */
export function PrimsSvg({ prims, className }: { prims: readonly Prim[]; className?: string }) {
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

/**
 * The box every tooth grid sits in. Phones and tablets keep the chart 736 px wide and let it scroll sideways, so every tooth stays 44 px;
 * from `lg` (mouse screens) the chart fits its container and the teeth shrink evenly (the buttons drop their minimum width, the drawings keep
 * their shape). `dir="ltr"` on the scroller too: in Arabic the box would otherwise start scrolled to its right end (tooth 28).
 */
export function ToothGridFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div dir="ltr" className={cx('scroll-thin overflow-x-auto rounded-xl border border-line bg-surface-2 p-2 sm:p-3', className)} data-tooth-chart>
      <div className="mx-auto min-w-[736px] max-w-[1000px] lg:min-w-0">{children}</div>
    </div>
  );
}

export interface ToothGridProps {
  dentition: Dentition;
  system: NumberingSystem;
  /** Statuses to draw on a tooth (the picker draws none). */
  statusOf?: (fdi: string) => readonly string[];
  /** The option tree and label snapshot the statuses are drawn from (default: the built-in tree). */
  marks?: MarkContext;
  /** Draw the statuses faded (grey, a third of their strength): a second layer sits on top. */
  faded?: boolean;
  /** A second layer on top of the statuses (the planned marks), by tooth. */
  overlayOf?: (fdi: string) => ToothOverlay | undefined;
  /** Where the tooth stands in the treatment, as a small corner mark beside its crown: a tick when it is finished, a dot while it is in progress. */
  badgeOf?: (fdi: string) => 'done' | 'now' | undefined;
  selected?: ReadonlySet<string>;
  /** Selection mode: buttons report `aria-pressed`. */
  pressable?: boolean;
  /** The accessible name of a tooth button. */
  label: (fdi: string) => string;
  /** A tooth was tapped (`mods.shift`: with Shift held, to extend a range). */
  onPick: (fdi: string, el: HTMLButtonElement, mods?: { shift: boolean }) => void;
  /** Shift + Left / Right / Home / End moved the focus from one tooth to another: the caller extends its selection along the row. */
  onExtend?: (from: string, to: string) => void;
  /** Used to name the groups ("Upper teeth", "Lower teeth"). */
  groupLabels?: { upper: string; lower: string };
  className?: string;
}

export function ToothGrid({ dentition, system, statusOf, marks, faded, overlayOf, badgeOf, selected, pressable, label, onPick, onExtend, groupLabels, className }: ToothGridProps) {
  const { t } = useTranslation();
  const rows = useMemo(() => chartRows(dentition), [dentition]);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const [focusFdi, setFocusFdi] = useState<string>(() => rows[0][0]);
  const tabbable = rows.some((r) => r.includes(focusFdi)) ? focusFdi : rows[0][0];

  const move = useCallback(
    (fdi: string, key: string, extend?: boolean): boolean => {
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
        if (extend && key !== 'ArrowUp' && key !== 'ArrowDown') onExtend?.(fdi, target);
      }
      return true;
    },
    [rows, onExtend],
  );

  const onKeyDown = (fdi: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (move(fdi, e.key, e.shiftKey)) e.preventDefault();
  };

  const widest = Math.max(...rows.map((r) => r.length));
  return (
    <div dir="ltr" className={cx('flex flex-col', className)}>
      <p className="sr-only">{t('widgets.teeth.rightIsLeft')}</p>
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
                    const overlay = overlayOf?.(fdi);
                    const badge = badgeOf?.(fdi);
                    const on = selected?.has(fdi) ?? false;
                    const glyph = (
                      <span
                        className={cx(
                          'inline-flex min-w-5 items-center justify-center px-0.5 text-[12px] font-bold leading-none tabular-nums',
                          statuses.length || overlay?.ids.length ? 'text-ink' : 'text-ink-3',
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
                        onClick={(e) => onPick(fdi, e.currentTarget, { shift: e.shiftKey })}
                        className={cx(
                          'relative flex min-h-[88px] flex-1 basis-0 select-none max-lg:min-w-11 lg:min-w-0 flex-col items-center gap-1 rounded-lg px-px py-1 outline-none',
                          'transition-colors duration-150 hover:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/50',
                          upper ? 'justify-start' : 'flex-col-reverse justify-start',
                          on && 'bg-accent-soft ring-2 ring-accent',
                        )}
                      >
                        {glyph}
                        {badge && (
                          <span
                            aria-hidden
                            data-tooth-badge={badge}
                            className={cx(
                              'pointer-events-none absolute end-0 grid size-4 place-items-center rounded-full ring-2 ring-surface-2',
                              upper ? 'bottom-1' : 'top-1',
                              badge === 'done' ? 'bg-ok-fill text-on-accent' : 'bg-accent text-on-accent',
                            )}
                          >
                            {badge === 'done' ? <Check className="size-3" strokeWidth={3.5} /> : <span className="size-1.5 rounded-full bg-on-accent" />}
                          </span>
                        )}
                        <ToothSvg fdi={fdi} statuses={statuses} marks={marks} faded={faded} overlay={overlay} className="w-full max-w-[46px]" />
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
