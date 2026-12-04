/**
 * The tooth chart of the editor, drawn as the mouth seen FROM ABOVE: the two arches of the patient page's map (`mouthMap.ts`), divided into
 * four quadrants. It replaces the two straight rows of side-view teeth the charts had, and it reports
 * taps, drag selections and keyboard moves the same way; it is purely presentational (the selection lives in the caller).
 *
 * - ONE inline SVG, never mirrored: the patient's right is on the viewer's left in Arabic too (`dir="ltr"` on the wrapper).
 * - Every tooth is a `role="button"` group with an invisible touch area (`editorHitArea`: the tooth's own slot along the arch, from inward of
 *   the crown to past its number across it). Only those areas catch the pointer, so a mark that reaches over a neighbour never steals a tap.
 * - Keyboard: one tooth is in the tab order (roving); Left / Right walk the arch in viewer order, Up / Down change between the arches (and the
 *   inner ring of a mixed dentition) to the nearest tooth, Home / End jump to the ends of the row, Enter / Space pick, Shift + Left / Right /
 *   Home / End also report a range (`onExtend`).
 * - Drag: with a mouse, pressing on a tooth and moving over others selects the ones passed over (`onRange`). On a touch screen a plain swipe
 *   still scrolls the page; pressing and holding for a moment without moving starts "slide select" (a short buzz), and sliding then selects.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { SCREEN_PALETTE } from './art';
import type { MarkContext } from './marks';
import {
  bracketPath,
  mouthGuides,
  mouthLayout,
  mouthNumberAt,
  mouthRows,
  editorHitArea,
  outlineOf,
  toothFootprint,
  type MouthMapPlace,
} from './mouthMap';
import { isUpper, quadrantOf, toothGlyph, type Dentition, type NumberingSystem, type Quadrant } from './numbering';
import { QUADRANTS, quadrantTeeth as teethOfQuadrant } from './toothGroups';
import { isGhost, occlusalPrims, type OccPrim } from './occlusalArt';
import { FADED_OPACITY, FADED_SCREEN, PLAN_SCREEN } from './planArt';

export interface MouthPickMods {
  shift: boolean;
  /** Ctrl (or Cmd on a Mac) was held. */
  ctrl: boolean;
  /** The tooth was picked with Enter / Space (not with a pointer). */
  keyboard?: boolean;
}

export interface MouthChartProps {
  dentition: Dentition;
  system: NumberingSystem;
  /** Findings to draw on a tooth. */
  statusOf?: (fdi: string) => readonly string[];
  /** The option tree and label snapshot the findings are drawn from (default: the built-in tree). */
  marks?: MarkContext;
  /** Draw the findings faded (grey, a third of their strength): the plan is drawn on top at full strength. */
  faded?: boolean;
  /** Planned items to draw on a tooth. */
  planOf?: (fdi: string) => readonly string[];
  planMarks?: MarkContext;
  /**
   * Where the tooth stands in the treatment: a tick when it is finished, a dot while it is in progress, on the outward side of the tooth. `waiting` (a clock) says
   * that something on this tooth waits for the lead's approval (the team page); it wins over the other two.
   */
  badgeOf?: (fdi: string) => 'done' | 'now' | 'waiting' | undefined;
  selected?: ReadonlySet<string>;
  /** The accessible name of a tooth (an editor chart needs it; a read-only one does not draw teeth as buttons). */
  label?: (fdi: string) => string;
  /** A tooth was tapped or picked with the keyboard (an editor chart needs it). */
  onPick?: (fdi: string, el: SVGGElement, mods: MouthPickMods) => void;
  /** Shift + Left / Right / Home / End moved the focus from one tooth to another: the caller extends its selection along the row. */
  onExtend?: (from: string, to: string) => void;
  /** Teeth were selected by dragging (mouse) or sliding (touch) over two or more of them, in the order they were passed. */
  onRange?: (fdis: string[]) => void;
  /** Touch: a tooth was held and let go without sliding (the caller starts ticking several teeth, like choosing photos on a phone). */
  onHold?: (fdi: string) => void;
  /** Shows the four quadrant buttons over the corners of the map; `onSelect([])` clears when the pressed one is tapped again. */
  quadrants?: { onSelect: (teeth: string[]) => void };
  /** Names the arches for screen readers ("Upper teeth", "Lower teeth"). */
  groupLabels?: { upper: string; lower: string };
  /**
   * A chart to LOOK at (the team page): the same drawing, but no tooth is a button, nothing can be selected, dragged or reached with the keyboard, and the
   * quadrant buttons are off. The whole map is one picture (`role="img"`) named by `summaryLabel`, which should say what the teeth hold.
   * Exception: with `onPick` AND `pickable`, the teeth `pickable` says yes to are buttons (tap, Enter, Space; the arrows walk between them) that report
   * through `onPick`; the other teeth stay part of the picture. There is still no selection, no dragging and no quadrant buttons.
   */
  readOnly?: boolean;
  /** Read-only chart only: which teeth are buttons (see `readOnly`). Without it, or without `onPick`, no tooth is. */
  pickable?: (fdi: string) => boolean;
  /** The accessible name of a read-only chart. */
  summaryLabel?: string;
  className?: string;
}

/** How long a finger must stay still before slide select starts, and how far it may wander meanwhile. */
const HOLD_MS = 350;
const HOLD_SLOP = 8;

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------------------------------------------------------------

const scaleDash = (dash: string, k: number): string =>
  dash
    .split(' ')
    .map((n) => Math.round((Number(n) / k) * 100) / 100)
    .join(' ');

interface Frame {
  place: MouthMapPlace;
  /** +1 on the lower arch, -1 on the upper (see `outlineOf`). */
  out: 1 | -1;
  d: string;
}

/** Where a point of the tooth-local frame (x along the arch, y outward) lies on the page. */
function toPage(f: Frame, x: number, y: number): { x: number; y: number } {
  const a = (f.place.angle * Math.PI) / 180;
  const sy = y * f.out;
  return { x: Math.round((f.place.x + x * Math.cos(a) - sy * Math.sin(a)) * 10) / 10, y: Math.round((f.place.y + x * Math.sin(a) + sy * Math.cos(a)) * 10) / 10 };
}

const baseTransform = (f: Frame): string => `translate(${f.place.x} ${f.place.y}) rotate(${f.place.angle})`;

function drawPrim(f: Frame, p: OccPrim, i: number): ReactElement {
  if (p.t === 'text' || p.t === 'badge') {
    const at = toPage(f, p.x, p.y);
    if (p.t === 'text') {
      return (
        <text key={i} x={at.x} y={at.y + p.size * 0.36} textAnchor="middle" fontSize={p.size} fontWeight={700} style={{ fill: p.fill }}>
          {p.text}
        </text>
      );
    }
    return (
      <g key={i} transform={`translate(${at.x} ${at.y})`}>
        <rect x={-p.w / 2} y={-p.h / 2} width={p.w} height={p.h} rx={p.h / 2} style={{ fill: p.fill }} />
        <text x={0} y={p.size * 0.36} textAnchor="middle" fontSize={p.size} fontWeight={700} style={{ fill: p.ink }}>
          {p.text}
        </text>
      </g>
    );
  }
  const k = p.t === 'outline' ? p.scale : 1;
  const style = {
    fill: p.fill ?? 'none',
    stroke: p.stroke,
    strokeWidth: p.sw !== undefined ? p.sw / k : undefined,
    strokeDasharray: p.dash ? scaleDash(p.dash, k) : undefined,
    opacity: p.op,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  if (p.t === 'outline') return <path key={i} d={f.d} transform={`${baseTransform(f)} scale(${p.scale})`} style={style} />;
  const t = `${baseTransform(f)} scale(1 ${f.out})`;
  if (p.t === 'path') return <path key={i} d={p.d} transform={t} style={style} />;
  if (p.t === 'circle') return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} transform={t} style={style} />;
  return <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.rx} transform={t} style={style} />;
}

/**
 * One option drawn on a plain lower molar seen from above, for pickers and legends: the same symbol and colour the tooth gets on the map.
 * A "missing" kind of mark (it replaces the outline) is drawn without the plain outline.
 */
export function OcclusalSwatch({ side, id, marks, className }: { side: 'findings' | 'plan'; id: string; marks?: MarkContext; className?: string }) {
  const fdi = '36';
  const size = useMemo(() => toothFootprint(fdi), []);
  const labelsKey = marks?.labels ? JSON.stringify(marks.labels) : '';
  const prims = useMemo(
    () => occlusalPrims(side, [id], marks, side === 'plan' ? PLAN_SCREEN : SCREEN_PALETTE, size),
    [side, id, marks?.tree, labelsKey, size], // eslint-disable-line react-hooks/exhaustive-deps -- `labelsKey` stands for the label snapshot
  );
  const frame: Frame = { place: { x: 0, y: 0, angle: 0 } as MouthMapPlace, out: 1, d: outlineOf(fdi, 1, false) };
  const w = size.w * 0.75 + 3;
  const h = size.h * 0.75 + 3;
  return (
    <svg viewBox={`${-w} ${-h} ${2 * w} ${2 * h}`} className={className} aria-hidden focusable="false" data-occlusal-swatch={id}>
      {!isGhost(prims) && <path d={frame.d} style={{ fill: 'var(--surface)', stroke: 'var(--line-strong)', strokeWidth: 1.3, strokeLinejoin: 'round' }} />}
      {side === 'plan' && <path d={frame.d} transform="scale(1.14)" style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 1.5 / 1.14, strokeDasharray: scaleDash('3.6 2.8', 1.14), strokeLinecap: 'round' }} />}
      {prims.map((q, i) => drawPrim(frame, q, i))}
    </svg>
  );
}

interface ToothProps {
  dentition: Dentition;
  fdi: string;
  system: NumberingSystem;
  ids: readonly string[];
  planIds: readonly string[];
  marks?: MarkContext;
  planMarks?: MarkContext;
  faded: boolean;
  badge?: 'done' | 'now' | 'waiting';
  /** In the selection, or inside the range being dragged right now (never colour alone: the outline gets thicker too). */
  on: boolean;
  /** `aria-pressed` of the tooth button (an editor chart; a read-only chart has no selection, so none). */
  pressed: boolean | undefined;
  /** Show the keyboard focus ring. */
  ring: boolean;
  tabbable: boolean;
  label: string;
  /** The tooth is a button: every tooth of an editor chart, only the pickable ones of a read-only chart. */
  button: boolean;
  setRef: (fdi: string, el: SVGGElement | null) => void;
  onPick: (fdi: string, e: { currentTarget: SVGGElement; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  onKey: (fdi: string, e: KeyboardEvent<SVGGElement>) => void;
  onFocusTooth: (fdi: string, el: Element) => void;
  onBlurTooth: (fdi: string) => void;
  onDown: (fdi: string, e: ReactPointerEvent<SVGGElement>) => void;
}

const sameMarks = (a?: MarkContext, b?: MarkContext): boolean => a?.tree === b?.tree && (a?.labels ? JSON.stringify(a.labels) : '') === (b?.labels ? JSON.stringify(b.labels) : '');
const sameTooth = (a: ToothProps, b: ToothProps): boolean =>
  a.dentition === b.dentition &&
  a.fdi === b.fdi &&
  a.system === b.system &&
  a.ids.join(',') === b.ids.join(',') &&
  a.planIds.join(',') === b.planIds.join(',') &&
  sameMarks(a.marks, b.marks) &&
  sameMarks(a.planMarks, b.planMarks) &&
  a.faded === b.faded &&
  a.badge === b.badge &&
  a.on === b.on &&
  a.pressed === b.pressed &&
  a.ring === b.ring &&
  a.tabbable === b.tabbable &&
  a.label === b.label &&
  a.button === b.button &&
  a.setRef === b.setRef &&
  a.onPick === b.onPick &&
  a.onKey === b.onKey &&
  a.onFocusTooth === b.onFocusTooth &&
  a.onBlurTooth === b.onBlurTooth &&
  a.onDown === b.onDown;

const Tooth = memo(function Tooth(p: ToothProps) {
  const { dentition, fdi, system } = p;
  const lay = mouthLayout(dentition).teeth[fdi]!;
  const out: 1 | -1 = lay.arch === 'lower' ? 1 : -1;
  const size = useMemo(() => toothFootprint(fdi), [fdi]);
  const marksKey = p.marks?.labels ? JSON.stringify(p.marks.labels) : '';
  const planKey = p.planMarks?.labels ? JSON.stringify(p.planMarks.labels) : '';
  const idsKey = p.ids.join(',');
  const planIdsKey = p.planIds.join(',');
  const found = useMemo(
    () => occlusalPrims('findings', p.ids, p.marks, p.faded ? FADED_SCREEN : SCREEN_PALETTE, size),
    [idsKey, p.marks?.tree, marksKey, p.faded, size], // eslint-disable-line react-hooks/exhaustive-deps -- the keys stand for the ids and the label snapshot
  );
  const planned = useMemo(
    () => occlusalPrims('plan', p.planIds, p.planMarks, PLAN_SCREEN, size),
    [planIdsKey, p.planMarks?.tree, planKey, size], // eslint-disable-line react-hooks/exhaustive-deps -- the keys stand for the ids and the label snapshot
  );
  const holds = found.length > 0 || planned.length > 0;
  const ghost = isGhost(found) || isGhost(planned);
  const hit = useMemo(() => editorHitArea(dentition, fdi).points, [dentition, fdi]);
  // no fissure lines in the editor: on an empty molar they read as a "+" button
  const d = outlineOf(fdi, out, false);
  const frame: Frame = { place: lay, out, d };
  const number = mouthNumberAt(dentition, fdi);
  const numSize = holds ? 11.5 : 10;
  const nameY = number.y + numSize * 0.35;
  const badgeAt = p.badge ? toPage(frame, size.w * 0.42, size.h * 0.42) : null;
  const t = baseTransform(frame);
  const stroke = p.on ? 'stroke-accent' : holds ? 'stroke-ink-3' : 'stroke-line-strong';
  const width = p.on ? 2.4 : holds ? 1.7 : 1.3;

  const body = (
    <>
      {p.button && <path d={`M${hit.map(([x, y]) => `${x} ${y}`).join('L')}Z`} fill="transparent" style={{ pointerEvents: 'all' }} data-hit />}
      <g aria-hidden style={{ pointerEvents: 'none' }}>
        {p.on && <path d={d} transform={`${t} scale(1.24)`} data-halo style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 3 / 1.24, opacity: 0.32 }} />}
        <path
          d={d}
          transform={t}
          strokeWidth={width}
          strokeLinejoin="round"
          className={cx(
            'transition-[fill,stroke] duration-150 motion-reduce:transition-none',
            stroke,
            p.on ? 'fill-accent-soft' : ghost ? 'fill-transparent group-hover/tooth:fill-surface-3' : 'fill-surface group-hover/tooth:fill-surface-3',
            ghost && !p.on && 'stroke-transparent',
          )}
        />
        {found.length > 0 && <g data-layer="findings" opacity={p.faded ? FADED_OPACITY : undefined}>{found.map((q, i) => drawPrim(frame, q, i))}</g>}
        {planned.length > 0 && (
          <g data-layer="plan">
            <path d={d} transform={`${t} scale(1.14)`} data-plan-halo style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 1.5 / 1.14, strokeDasharray: scaleDash('3.6 2.8', 1.14), opacity: 0.95, strokeLinecap: 'round' }} />
            {planned.map((q, i) => drawPrim(frame, q, i))}
          </g>
        )}
        {p.badge && badgeAt && (
          <g transform={`translate(${badgeAt.x} ${badgeAt.y}) scale(1.35)`} data-tooth-badge={p.badge}>
            <circle r={4.6} style={{ fill: p.badge === 'done' ? 'var(--ok-fill)' : p.badge === 'waiting' ? 'var(--warn)' : 'var(--accent)', stroke: 'var(--surface-2)', strokeWidth: 1.6 }} />
            {p.badge === 'done' ? (
              <path d="M-2.3 0.1l1.6 1.7 3-3.6" style={{ fill: 'none', stroke: 'var(--on-accent)', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }} />
            ) : p.badge === 'waiting' ? (
              // a clock: the hands at twelve and at three
              <path d="M0 -2.6V0.1H2.2" style={{ fill: 'none', stroke: 'var(--on-accent)', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }} />
            ) : (
              <circle r={1.6} style={{ fill: 'var(--on-accent)' }} />
            )}
          </g>
        )}
        {system === 'Palmer' && <path d={bracketPath(quadrantOf(fdi), number.x, nameY)} className="fill-none stroke-ink-3" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" />}
        <text
          x={number.x}
          y={nameY}
          textAnchor="middle"
          fontSize={numSize}
          fontWeight={p.on || holds ? 700 : 600}
          className={cx('tabular-nums', p.on ? 'fill-accent-text' : holds ? 'fill-ink' : 'fill-ink-3')}
        >
          {toothGlyph(fdi, system)}
        </text>
        {p.ring && (
          <g data-focus-ring>
            <path d={d} transform={`${t} scale(1.3)`} style={{ fill: 'none', stroke: 'var(--surface)', strokeWidth: 5 / 1.3 }} />
            <path d={d} transform={`${t} scale(1.3)`} style={{ fill: 'none', stroke: 'var(--accent)', strokeWidth: 2.6 / 1.3 }} />
          </g>
        )}
      </g>
    </>
  );
  // A tooth of a chart to look at: a plain group (the picture around it carries the words), nothing to press, focus or hover.
  if (!p.button) return <g data-fdi={fdi}>{body}</g>;
  return (
    <g
      ref={(el) => p.setRef(fdi, el)}
      role="button"
      tabIndex={p.tabbable ? 0 : -1}
      data-fdi={fdi}
      aria-label={p.label}
      aria-pressed={p.pressed}
      onFocus={(e) => p.onFocusTooth(fdi, e.currentTarget)}
      onBlur={() => p.onBlurTooth(fdi)}
      onKeyDown={(e) => p.onKey(fdi, e)}
      onClick={(e) => p.onPick(fdi, e)}
      onPointerDown={(e) => p.onDown(fdi, e)}
      className="group/tooth cursor-pointer outline-none"
    >
      {body}
    </g>
  );
}, sameTooth);

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The quadrant buttons
// ---------------------------------------------------------------------------------------------------------------------------------------------------

const QUADRANT_ORDER: readonly Quadrant[] = QUADRANTS;
/** The cell of the 2 × 2 icon each quadrant fills (the patient's right is on the viewer's left). */
const QUADRANT_CELL: Record<Quadrant, [number, number]> = { UR: [0, 0], UL: [1, 0], LR: [0, 1], LL: [1, 1] };

function QuadrantIcon({ q }: { q: Quadrant }) {
  const [cx, cy] = QUADRANT_CELL[q];
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden focusable="false">
      {[0, 1].flatMap((x) =>
        [0, 1].map((y) => (
          <rect
            key={`${x}${y}`}
            x={1.5 + x * 7}
            y={1.5 + y * 7}
            width={6}
            height={6}
            rx={1.6}
            fill={x === cx && y === cy ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth={1.2}
            opacity={x === cx && y === cy ? 1 : 0.55}
          />
        )),
      )}
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// The chart
// ---------------------------------------------------------------------------------------------------------------------------------------------------

const EMPTY_IDS: readonly string[] = [];
/** A read-only chart has no dragging: pressing a pickable tooth only starts the click. */
const ignoreDown = (): void => undefined;
const EMPTY_SET: ReadonlySet<string> = new Set();

interface Drag {
  type: 'mouse' | 'touch';
  list: string[];
  last: string;
  x: number;
  y: number;
  /** Touch only: the finger stayed still long enough and slide select is on. */
  slide: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

export function MouthChart({
  dentition,
  system,
  statusOf,
  marks,
  faded = false,
  planOf,
  planMarks,
  badgeOf,
  selected = EMPTY_SET,
  label,
  onPick,
  onExtend,
  onRange,
  onHold,
  quadrants,
  groupLabels,
  readOnly = false,
  pickable,
  summaryLabel,
  className,
}: MouthChartProps) {
  const { t } = useTranslation();
  const rows = useMemo(() => mouthRows(dentition), [dentition]);
  const lay = useMemo(() => mouthLayout(dentition), [dentition]);
  const guides = useMemo(() => mouthGuides(dentition), [dentition]);
  const wrap = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<string, SVGGElement>());
  // Which teeth are buttons: all of them in an editor chart; in a read-only chart only the ones `pickable` names, and only when someone listens (`onPick`).
  const isButton = useCallback((fdi: string): boolean => !readOnly || (!!onPick && !!pickable?.(fdi)), [readOnly, onPick, pickable]);
  const buttons = useMemo(() => rows.flat().filter(isButton), [rows, isButton]);
  const [focusFdi, setFocusFdi] = useState<string>(() => rows[0]![0]!);
  const [keyboard, setKeyboard] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [live, setLive] = useState<ReadonlySet<string> | null>(null);
  const tabbable = buttons.includes(focusFdi) ? focusFdi : (buttons[0] ?? rows[0]![0]!);
  const anyButton = readOnly && buttons.length > 0;

  // The latest props, so the handlers handed to the teeth never change and a tooth only redraws when its own data does.
  const latest = useRef({ onPick, onExtend, onRange, onHold, rows, lay, isButton });
  latest.current = { onPick, onExtend, onRange, onHold, rows, lay, isButton };

  const setRef = useCallback((fdi: string, el: SVGGElement | null) => {
    if (el) refs.current.set(fdi, el);
    else refs.current.delete(fdi);
  }, []);

  // ---- keyboard
  const move = useCallback((fdi: string, key: string, extend: boolean): boolean => {
    const { lay: l, isButton: ok } = latest.current;
    // Only the teeth that are buttons can be walked to (all of them in an editor chart).
    const rs = latest.current.rows.map((row) => row.filter(ok));
    const r = rs.findIndex((row) => row.includes(fdi));
    if (r < 0) return false;
    const row = rs[r]!;
    const i = row.indexOf(fdi);
    let target: string | undefined;
    if (key === 'ArrowLeft') target = row[i - 1];
    else if (key === 'ArrowRight') target = row[i + 1];
    else if (key === 'Home') target = row[0];
    else if (key === 'End') target = row[row.length - 1];
    else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const step = key === 'ArrowUp' ? -1 : 1;
      let n = r + step;
      while (rs[n] && rs[n]!.length === 0) n += step;
      const next = rs[n];
      if (!next) return true;
      const x = l.teeth[fdi]!.x;
      target = next.reduce((best, f) => (Math.abs(l.teeth[f]!.x - x) < Math.abs(l.teeth[best]!.x - x) - 0.01 ? f : best), next[0]!);
    } else return false;
    if (target && target !== fdi) {
      setFocusFdi(target);
      refs.current.get(target)?.focus();
      if (extend && key !== 'ArrowUp' && key !== 'ArrowDown') latest.current.onExtend?.(fdi, target);
    }
    return true;
  }, []);

  const suppressClick = useRef(false);
  const pick = useCallback((fdi: string, e: { currentTarget: SVGGElement; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (suppressClick.current) return;
    latest.current.onPick?.(fdi, e.currentTarget, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
  }, []);

  const onKey = useCallback(
    (fdi: string, e: KeyboardEvent<SVGGElement>) => {
      if (e.altKey) return;
      setKeyboard(true);
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        latest.current.onPick?.(fdi, e.currentTarget, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, keyboard: true });
        return;
      }
      if (e.ctrlKey || e.metaKey) return;
      if (move(fdi, e.key, e.shiftKey)) e.preventDefault();
    },
    [move],
  );

  const onFocusTooth = useCallback((fdi: string, el: Element) => {
    setFocusFdi(fdi);
    setFocused(fdi);
    // Tab (or a key the chart did not see yet) brings the focus ring; a tap does not.
    try {
      if (el.matches(':focus-visible')) setKeyboard(true);
    } catch {
      /* a browser without :focus-visible: the ring then shows after the first key */
    }
  }, []);
  const onBlurTooth = useCallback((fdi: string) => setFocused((f) => (f === fdi ? null : f)), []);

  // ---- drag (mouse) and slide (touch)
  const drag = useRef<Drag | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  const toothAt = useCallback((e: { clientX: number; clientY: number; target: EventTarget | null }): string | null => {
    const under = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const el = (under ?? (e.target as Element | null))?.closest?.('[data-fdi]') ?? null;
    if (!el || !wrap.current?.contains(el)) return null;
    return el.getAttribute('data-fdi');
  }, []);

  const stopDrag = useCallback((finish: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (d?.timer) clearTimeout(d.timer);
    cleanup.current?.();
    cleanup.current = null;
    setLive(null);
    if (!d) return;
    const ranged = finish && d.list.length >= 2 && (d.type === 'mouse' || d.slide);
    if (ranged) {
      // the click that follows the release must not also pick the tooth under the pointer
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      latest.current.onRange?.(d.list);
    } else if (finish && d.slide && d.list.length === 1 && latest.current.onHold) {
      // held and let go on the same tooth: not a tap
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      latest.current.onHold(d.list[0]!);
    }
  }, []);

  const onDown = useCallback(
    (fdi: string, e: ReactPointerEvent<SVGGElement>) => {
      setKeyboard(false);
      if (e.button !== undefined && e.button !== 0) return;
      stopDrag(false);
      const type = e.pointerType === 'touch' ? 'touch' : 'mouse';
      const d: Drag = { type, list: [fdi], last: fdi, x: e.clientX, y: e.clientY, slide: false };
      drag.current = d;
      if (type === 'touch') {
        d.timer = setTimeout(() => {
          if (drag.current !== d) return;
          d.slide = true;
          navigator.vibrate?.(10);
          setLive(new Set(d.list));
        }, HOLD_MS);
      }
      const move = (ev: PointerEvent) => {
        if (drag.current !== d) return;
        if (d.type === 'touch' && !d.slide) {
          // a finger that wanders before the hold is a swipe: the page scrolls and this gesture is not ours
          if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > HOLD_SLOP) stopDrag(false);
          return;
        }
        const f = toothAt(ev);
        if (!f || f === d.last) return;
        const row = latest.current.rows.find((r) => r.includes(d.last) && r.includes(f));
        // a fast move can skip teeth: fill the gap along the row
        const path = row ? (() => { const a = row.indexOf(d.last); const b = row.indexOf(f); return a < b ? row.slice(a + 1, b + 1) : row.slice(b, a).reverse(); })() : [f];
        for (const x of path) if (!d.list.includes(x)) d.list.push(x);
        d.last = f;
        if (d.list.length >= 2) setLive(new Set(d.list));
      };
      const up = () => stopDrag(true);
      const cancel = () => stopDrag(false);
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', cancel);
      cleanup.current = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', cancel);
      };
    },
    [stopDrag, toothAt],
  );

  // A swipe on the chart must scroll the page, but once slide select has started the finger belongs to the chart: that needs a touchmove
  // listener that is allowed to cancel the scroll. The long press also opens the context menu on some phones.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const block = (e: Event) => {
      if (drag.current?.slide && e.cancelable) e.preventDefault();
    };
    const menu = (e: Event) => {
      if (drag.current?.type === 'touch') e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    el.addEventListener('contextmenu', menu);
    return () => {
      el.removeEventListener('touchmove', block);
      el.removeEventListener('contextmenu', menu);
    };
  }, []);
  useEffect(() => () => stopDrag(false), [stopDrag]);

  // ---- quadrants
  const quadrantTeeth = useMemo(() => {
    return Object.fromEntries(QUADRANT_ORDER.map((q) => [q, teethOfQuadrant(rows, q)])) as Record<Quadrant, string[]>;
  }, [rows]);
  const pressedQuadrant = (q: Quadrant): boolean => selected.size > 0 && quadrantTeeth[q].length === selected.size && quadrantTeeth[q].every((f) => selected.has(f));

  return (
    <div ref={wrap} dir="ltr" className={cx('relative mx-auto w-full max-w-[460px] select-none [-webkit-touch-callout:none]', className)} data-mouth-chart>
      <p className="sr-only">{t('widgets.teeth.rightIsLeft')}</p>
      <svg
        viewBox={`0 0 ${lay.w} ${lay.h}`}
        className="block h-auto w-full"
        focusable="false"
        data-dentition={dentition}
        {...(readOnly ? { role: anyButton ? 'group' : 'img', 'aria-label': summaryLabel ?? t('widgets.teeth.rightIsLeft'), 'data-read-only': '' } : {})}
      >
        <path
          d={`M${guides.x} ${guides.top}V${guides.bottom}M${guides.left} ${guides.y}H${guides.right}`}
          aria-hidden
          data-guides
          className="fill-none stroke-line-strong"
          strokeWidth={1}
          strokeDasharray="4 4"
          strokeLinecap="round"
          opacity={0.8}
        />
        {(['R', 'L'] as const).map((s) => (
          <text key={s} aria-hidden x={s === 'R' ? guides.left + 2 : guides.right - 2} y={guides.y - 5} textAnchor={s === 'R' ? 'start' : 'end'} fontSize={10} fontWeight={700} className="fill-ink-3">
            {s}
          </text>
        ))}
        {(['upper', 'lower'] as const).map((arch) => (
          <g key={arch} {...(readOnly ? {} : { role: 'group', 'aria-label': groupLabels?.[arch] })}>
            {rows
              .filter((r) => isUpper(r[0]!) === (arch === 'upper'))
              .flatMap((row) => row)
              .map((fdi) => {
                const on = selected.has(fdi);
                return (
                  <Tooth
                    key={fdi}
                    dentition={dentition}
                    fdi={fdi}
                    system={system}
                    ids={statusOf?.(fdi) ?? EMPTY_IDS}
                    planIds={planOf?.(fdi) ?? EMPTY_IDS}
                    marks={marks}
                    planMarks={planMarks}
                    faded={faded}
                    badge={badgeOf?.(fdi)}
                    on={!readOnly && (on || !!live?.has(fdi))}
                    pressed={readOnly ? undefined : on}
                    ring={isButton(fdi) && keyboard && focused === fdi}
                    tabbable={isButton(fdi) && fdi === tabbable}
                    label={label?.(fdi) ?? ''}
                    button={isButton(fdi)}
                    setRef={setRef}
                    onPick={pick}
                    onKey={onKey}
                    onFocusTooth={onFocusTooth}
                    onBlurTooth={onBlurTooth}
                    onDown={readOnly ? ignoreDown : onDown}
                  />
                );
              })}
          </g>
        ))}
      </svg>
      {quadrants && !readOnly && (
        <div role="group" aria-label={t('widgets.teeth.quadrant.group')} data-quadrants>
          {QUADRANT_ORDER.map((q) => {
            const pressed = pressedQuadrant(q);
            // Inside the mouth, next to the crossing of the two guides: the corners of the map are taken by the front teeth and their numbers.
            const right = q === 'UR' || q === 'LR';
            const upper = q === 'UR' || q === 'UL';
            const pos = {
              [right ? 'right' : 'left']: `${((right ? lay.w - (guides.x - 6) : guides.x + 6) / lay.w) * 100}%`,
              [upper ? 'bottom' : 'top']: `${((upper ? lay.h - (guides.y - 8) : guides.y + 8) / lay.h) * 100}%`,
            };
            return (
              <button
                key={q}
                type="button"
                data-quadrant={q}
                aria-pressed={pressed}
                onClick={() => quadrants.onSelect(pressed ? [] : quadrantTeeth[q])}
                style={pos}
                className={cx(
                  'absolute inline-flex min-h-11 max-w-[30%] items-center gap-1.5 rounded-lg border px-2 text-start text-[12px] font-semibold leading-tight outline-none',
                  'transition-[background-color,border-color,color] duration-150 motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
                  pressed ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface/90 text-ink-2 hover:bg-surface-3 hover:text-ink',
                )}
              >
                <QuadrantIcon q={q} />
                <span>{t(`widgets.teeth.quadrant.${q}`)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
