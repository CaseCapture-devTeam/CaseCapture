/**
 * The small side-view tooth drawings: one tooth with its statuses (`ToothSvg`, used by the option previews), the mark of one status or one
 * planned item on a plain tooth (`StatusSwatch`, `PrimsSvg`: the key of the charts and the option pickers). The charts themselves are drawn by
 * MouthChart.tsx.
 */
import { memo, useMemo, type ReactElement } from 'react';
import { BADGE_FONT, BADGE_H, BADGE_W, SCREEN_PALETTE, TOOTH_H, TOOTH_W, legendPrims, toothPrims, type Prim } from './art';
import type { MarkContext } from './marks';
import { isUpper } from './numbering';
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
