/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Draws one recorded slide as an SVG. It reads the SAME ops the PDF renderer replays (see pdf/render.ts) with the
 * same layout numbers, so the preview matches the PDF; where the PDF is cruder than PowerPoint (square corners, no
 * wrapping inside rich-text runs, stretched logos) the preview follows PowerPoint, which is the main output.
 *
 * Pure: ops in, JSX out, no canvas and no DOM access. Text is real SVG text, so the browser shapes Arabic and
 * handles right-to-left order itself. Anything it does not understand is skipped, never thrown.
 */
import { memo, useMemo, type ReactElement } from 'react';
import { wrapParagraphs, wrapRuns, type RunPiece } from '../layout/wrap';
import { PREVIEW_FONT_STACK, approxMeasure, getMeasure, useFontEpoch, type Measure } from './measure';
import { isSerifFace } from '../pdf/render';
import type { PreviewOp, PreviewSlide } from './types';

/** Slide size in inches (13.333 × 7.5). One SVG unit is one inch. */
export const SLIDE_W = 13.333;
export const SLIDE_H = 7.5;
/** The journal style's serif text (a slide names the PowerPoint face; the preview draws it with the closest serif it has). */
export const SERIF_STACK = "'Times New Roman', Tinos, 'Liberation Serif', Georgia, serif";
const familyOf = (face: unknown): string | undefined => (isSerifFace(face) ? SERIF_STACK : undefined);
const PT = 72;

/** Op kinds this renderer draws. A parity test fails if the deck starts emitting one that is not listed. */
export const HANDLED_OPS = ['shape', 'text', 'table', 'image'] as const;
/** Shape types it draws; any other type falls back to a rectangle, as the PDF does. */
export const HANDLED_SHAPES = ['rect', 'roundRect', 'ellipse', 'line'] as const;

/* ---------- small readers (never throw on odd input) ---------- */

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** Like `v || d` for numbers: zero and missing both give the default (the PDF renderer's rule). */
const numOr = (v: unknown, d: number): number => num(v) || d;
const isHex6 = (h: string) => /^[0-9a-fA-F]{6}$/.test(h);
function color(v: unknown, fallback = '000000'): string {
  const h = String(v || fallback).replace('#', '');
  return '#' + (isHex6(h) ? h : fallback);
}
/** PowerPoint-style transparency 0–100 → SVG opacity; undefined when fully opaque. */
function opacityOf(t: unknown): number | undefined {
  const n = num(t, 0);
  return n > 0 ? Math.max(0, Math.min(1, 1 - n / 100)) : undefined;
}
function safeHref(d: unknown): string | null {
  if (typeof d !== 'string' || !d) return null;
  if (/^data:image\//i.test(d) || /^blob:/i.test(d) || (d.startsWith('/') && !d.startsWith('//'))) return d;
  return null;
}
const fmt = (n: number) => Math.round(n * 10000) / 10000;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
function rotation(o: any, b: Box): string | undefined {
  const r = num(o?.rotate);
  return r ? `rotate(${r} ${fmt(b.x + b.w / 2)} ${fmt(b.y + b.h / 2)})` : undefined;
}
const widthsOf = (cs: number, measure: Measure, size: number, bold: boolean, italic: boolean) => (s: string) =>
  measure(s, size, bold, italic) + cs * Array.from(s).length;

/* ---------- text placement (the PDF renderer's formulas, in inches, y pointing down) ---------- */

/** Baselines of `n` lines of text in a box: first line sits one ascent (0.76 em) below the top for top alignment. */
export function lineBaselines(n: number, sizePt: number, lineSpacing: number, valign: string | undefined, top: number, h: number): number[] {
  const lh = (sizePt * lineSpacing) / PT;
  const total = n * lh;
  const asc = (sizePt * 0.76) / PT;
  const first = valign === 'top' ? top + asc : valign === 'bottom' ? top + h - total + asc : top + (h - total) / 2 + asc;
  return Array.from({ length: n }, (_, i) => first + i * lh);
}

/**
 * SVG `text-anchor` for a PHYSICAL alignment. In right-to-left text `start` means the right edge, so left and right swap.
 */
export function anchorFor(align: string | undefined, rtl: boolean): 'start' | 'middle' | 'end' {
  if (align === 'center') return 'middle';
  const physicalLeft = align !== 'right';
  return physicalLeft ? (rtl ? 'end' : 'start') : rtl ? 'start' : 'end';
}
const anchorX = (align: string | undefined, b: Box) => (align === 'center' ? b.x + b.w / 2 : align === 'right' ? b.x + b.w : b.x);

interface PlainSpec {
  text: string;
  box: Box;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align?: string;
  valign?: string;
  ls: number;
  rtl: boolean;
  cs: number;
  opacity?: number;
  transform?: string;
  family?: string;
}

function plainText(s: PlainSpec, measure: Measure, key: string): ReactElement {
  const lines = wrapParagraphs(s.text, s.box.w * PT, widthsOf(s.cs, measure, s.size, s.bold, s.italic));
  const ys = lineBaselines(lines.length, s.size, s.ls, s.valign, s.box.y, s.box.h);
  const x = fmt(anchorX(s.align, s.box));
  return (
    <text
      key={key}
      data-op="text"
      fontSize={fmt(s.size / PT)}
      fontWeight={s.bold ? 700 : 400}
      fontStyle={s.italic ? 'italic' : 'normal'}
      fill={s.color}
      fillOpacity={s.opacity}
      fontFamily={s.family}
      letterSpacing={s.cs ? fmt(s.cs / PT) : undefined}
      textAnchor={anchorFor(s.align, s.rtl)}
      direction={s.rtl ? 'rtl' : undefined}
      unicodeBidi={s.rtl ? 'embed' : undefined}
      xmlSpace="preserve"
      transform={s.transform}
    >
      {lines.map((ln, i) => (
        <tspan key={i} x={x} y={fmt(ys[i])}>
          {ln}
        </tspan>
      ))}
    </text>
  );
}

/* ---------- rich-text runs ---------- */

interface Run {
  text: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  highlight: string | null;
  breakLine: boolean;
  cs: number;
}

function normaliseRuns(raw: unknown[], defSize: number, defColor: string): Run[] {
  return raw.map((r: any) => {
    const fo = (r && typeof r === 'object' ? r.options : null) ?? {};
    const text = typeof r === 'string' ? r : String(r?.text || '');
    return {
      text,
      size: numOr(fo.fontSize, defSize),
      bold: !!fo.bold,
      italic: !!fo.italic,
      color: color(fo.color || defColor),
      highlight: fo.highlight ? color(fo.highlight) : null,
      breakLine: !!fo.breakLine,
      cs: num(fo.charSpacing),
    };
  });
}

const runWidth = (measure: Measure) => (r: Run, t: string) => measure(t, r.size, r.bold, r.italic) + r.cs * Array.from(t).length;

/** Lines as the PDF cuts them (a run with `breakLine` ends its line), then wrapped to the box width like PowerPoint. */
function layoutRuns(runs: Run[], maxWpt: number, measure: Measure): RunPiece<Run>[][] {
  const logical: Run[][] = [[]];
  runs.forEach((r) => {
    logical[logical.length - 1].push(r);
    if (r.breakLine) logical.push([]);
  });
  const out: RunPiece<Run>[][] = [];
  logical.filter((l) => l.length).forEach((line) => wrapRuns(line, (r) => r.text, maxWpt, runWidth(measure)).forEach((l) => out.push(l)));
  return out;
}

interface RunsSpec {
  runs: Run[];
  box: Box;
  size: number;
  align?: string;
  valign?: string;
  ls: number;
  opacity?: number;
  transform?: string;
  family?: string;
  /** A right-to-left paragraph: the pieces of a line run from the right (the first piece is the rightmost), like the PDF prints them. */
  rtl?: boolean;
}

function runsText(s: RunsSpec, measure: Measure, key: string): ReactElement | null {
  const lines = layoutRuns(s.runs, s.box.w * PT, measure);
  if (!lines.length) return null;
  const ys = lineBaselines(lines.length, s.size, s.ls, s.valign, s.box.y, s.box.h);
  const rects: ReactElement[] = [];
  const spans: ReactElement[] = [];
  lines.forEach((line, li) => {
    const widths = line.map((p) => runWidth(measure)(p.run, p.text) / PT);
    const lw = widths.reduce((a, b) => a + b, 0);
    let lx = s.box.x;
    if (s.align === 'center') lx = s.box.x + (s.box.w - lw) / 2;
    else if (s.align === 'right') lx = s.box.x + s.box.w - lw;
    // Right to left: the first piece of the line sits at its right end. (Each piece keeps its own letters in reading order.)
    const pieceX = (pi: number) => (s.rtl ? lx + lw - widths.slice(0, pi + 1).reduce((a, b) => a + b, 0) : lx + widths.slice(0, pi).reduce((a, b) => a + b, 0));
    line.forEach((p, pi) => {
      const r = p.run;
      const px = pieceX(pi);
      if (r.highlight) {
        rects.push(
          <rect key={`h${li}-${pi}`} data-part="highlight" x={fmt(px - 1 / PT)} y={fmt(ys[li] - (0.8 * r.size) / PT)} width={fmt(widths[pi] + 2 / PT)} height={fmt((1.02 * r.size) / PT)} fill={r.highlight} />,
        );
      }
      spans.push(
        <tspan key={`t${li}-${pi}`} x={fmt(px)} y={fmt(ys[li])} fontSize={fmt(r.size / PT)} fontWeight={r.bold ? 700 : 400} fontStyle={r.italic ? 'italic' : 'normal'} fill={r.color} letterSpacing={r.cs ? fmt(r.cs / PT) : undefined}>
          {p.text}
        </tspan>,
      );
    });
  });
  return (
    <g key={key} data-op="text" fillOpacity={s.opacity} transform={s.transform}>
      {rects}
      <text textAnchor="start" xmlSpace="preserve" fontFamily={s.family}>
        {spans}
      </text>
    </g>
  );
}

/* ---------- ops ---------- */

function renderText(op: PreviewOp, key: string, measure: Measure): ReactElement | null {
  const raw = op[1];
  const o = op[2] ?? {};
  const box: Box = { x: num(o.x), y: num(o.y), w: Array.isArray(raw) ? numOr(o.w, 4) : numOr(o.w, 2), h: numOr(o.h, 0.5) };
  const size = numOr(o.fontSize, 14);
  const opacity = opacityOf(o.transparency);
  const transform = rotation(o, box);
  if (Array.isArray(raw)) {
    return runsText({ runs: normaliseRuns(raw, size, o.color), box, size, align: o.align, valign: o.valign, ls: numOr(o.lineSpacingMultiple, 1.2), opacity, transform, family: familyOf(o.fontFace), rtl: o.rtlMode === true }, measure, key);
  }
  return plainText(
    { text: raw == null ? '' : String(raw), box, size, bold: !!o.bold, italic: !!o.italic, color: color(o.color), align: o.align, valign: o.valign, ls: numOr(o.lineSpacingMultiple, 1.15), rtl: o.rtlMode === true, cs: num(o.charSpacing), opacity, transform, family: familyOf(o.fontFace) },
    measure,
    key,
  );
}

function renderShape(op: PreviewOp, key: string): ReactElement | null {
  const type = String(op[1] ?? 'rect');
  const o = op[2] ?? {};
  const b: Box = { x: num(o.x, NaN), y: num(o.y, NaN), w: num(o.w, NaN), h: num(o.h, NaN) };
  if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) return null;
  const fillColor = typeof o.fill === 'string' ? o.fill : o.fill?.color;
  const lineColor = typeof o.line === 'string' ? o.line : o.line?.color;
  if (!fillColor && !lineColor) return null;
  const lw = lineColor ? numOr(o.line?.width, 1) / PT : 0;
  const dash = String(o.line?.dashType ?? '');
  const dashArray = !lineColor ? undefined : /^(dash|lgDash|sysDash)$/.test(dash) ? `${fmt(lw * 4)} ${fmt(lw * 3)}` : /dot/i.test(dash) ? `${fmt(lw)} ${fmt(lw * 2)}` : undefined;
  const common = {
    'data-op': 'shape',
    'data-shape': type,
    fill: fillColor ? color(fillColor) : 'none',
    fillOpacity: fillColor ? opacityOf(o.fill?.transparency) : undefined,
    stroke: lineColor ? color(lineColor) : undefined,
    strokeWidth: lineColor ? fmt(lw) : undefined,
    strokeOpacity: lineColor ? opacityOf(o.line?.transparency) : undefined,
    strokeDasharray: dashArray,
    transform: rotation(o, b),
  };
  if (type === 'line') {
    // `flipV` / `flipH` mirror the stroke inside its box (the PDF does the same)
    const [x1, x2] = o.flipH ? [b.x + b.w, b.x] : [b.x, b.x + b.w];
    const [y1, y2] = o.flipV ? [b.y + b.h, b.y] : [b.y, b.y + b.h];
    return <line key={key} {...common} fill={undefined} x1={fmt(x1)} y1={fmt(y1)} x2={fmt(x2)} y2={fmt(y2)} stroke={color(lineColor || fillColor)} strokeWidth={fmt(lw || 1 / PT)} />;
  }
  if (type === 'ellipse') {
    return <ellipse key={key} {...common} cx={fmt(b.x + b.w / 2)} cy={fmt(b.y + b.h / 2)} rx={fmt(b.w / 2)} ry={fmt(b.h / 2)} />;
  }
  const r = type === 'roundRect' ? Math.max(0, Math.min(num(o.rectRadius), b.w / 2, b.h / 2)) : 0;
  return <rect key={key} {...common} x={fmt(b.x)} y={fmt(b.y)} width={fmt(b.w)} height={fmt(b.h)} rx={r || undefined} />;
}

function renderImage(op: PreviewOp, key: string): ReactElement | null {
  const o = op[1] ?? {};
  const href = safeHref(o.data ?? o.path);
  if (!href) return null;
  const b: Box = { x: num(o.x, NaN), y: num(o.y, NaN), w: num(o.w, NaN), h: num(o.h, NaN) };
  if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) return null;
  const sizing = String(o.sizing?.type ?? '');
  // contain keeps the whole picture; cover and crop fill the box and cut the overflow (an <image> clips to its box).
  const par = sizing === 'contain' ? 'xMidYMid meet' : sizing === 'cover' || sizing === 'crop' ? 'xMidYMid slice' : 'none';
  return (
    <image key={key} data-op="image" href={href} x={fmt(b.x)} y={fmt(b.y)} width={fmt(b.w)} height={fmt(b.h)} preserveAspectRatio={par} opacity={opacityOf(o.transparency)} transform={rotation(o, b)} />
  );
}

/** Cell margin in inches. pptxgenjs reads a margin of 1 or more as points and anything smaller as inches; the PDF fixes 6 pt. */
function cellMarginIn(margin: unknown): number {
  const m = Array.isArray(margin) ? num(margin[3], num(margin[0], 6)) : num(margin, 6);
  return (m >= 1 ? m / PT : m) || 6 / PT;
}

function renderTable(op: PreviewOp, key: string, measure: Measure): ReactElement | null {
  const rows = op[1];
  const o = op[2] ?? {};
  if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0]) || !rows[0].length) return null;
  const x0 = num(o.x);
  const y0 = num(o.y);
  const totalW = numOr(o.w, 4);
  const nC = rows[0].length;
  const colW: number[] = Array.isArray(o.colW) && o.colW.length ? o.colW.map((c: unknown) => num(c)) : Array(nC).fill(totalW / nC);
  const mg = cellMarginIn(o.margin);
  const rowHArr: number[] | null = Array.isArray(o.rowH) ? o.rowH.map((v: unknown) => num(v)) : null;
  const minRow = rowHArr ? 0 : numOr(o.rowH, 0.4);
  const bordered = !!o.border?.color && o.border?.type !== 'none';
  // a right-to-left table runs from the right: its first column is the rightmost one (the PDF and PowerPoint do the same)
  const rtlTable = o.rtlMode === true;
  const sumW = colW.slice(0, nC).reduce((a: number, b: number) => a + b, 0) || totalW;

  const cellLines = (cell: any, cw: number): number => {
    const co = cell?.options ?? {};
    const t = cell?.text;
    const size = numOr(co.fontSize, 12);
    const availPt = (cw - 2 * mg) * PT;
    if (Array.isArray(t)) return Math.max(1, layoutRuns(normaliseRuns(t, size, co.color || '334155'), availPt, measure).length);
    return wrapParagraphs(t != null ? String(t) : '', availPt, widthsOf(num(co.charSpacing), measure, size, !!co.bold, !!co.italic)).length;
  };

  const parts: ReactElement[] = [];
  let cy = y0;
  rows.forEach((row: any, ri: number) => {
    if (!Array.isArray(row)) return;
    let rh: number;
    if (rowHArr) rh = rowHArr[ri] ?? minRow;
    else {
      rh = minRow;
      row.forEach((cell: any, ci: number) => {
        rh = Math.max(rh, (cellLines(cell, colW[ci] || totalW / nC) * numOr(cell?.options?.fontSize, 12) * 1.2) / PT + 2 * mg);
      });
    }
    let cx = x0;
    row.forEach((cell: any, ci: number) => {
      const cw = colW[ci] || totalW / nC;
      const co = cell?.options ?? {};
      const k = `${key}.${ri}.${ci}`;
      const left = rtlTable ? x0 + sumW - (cx - x0) - cw : cx;
      if (co.fill?.color) parts.push(<rect key={`${k}f`} data-part="cell-fill" x={fmt(left)} y={fmt(cy)} width={fmt(cw)} height={fmt(rh)} fill={color(co.fill.color)} fillOpacity={opacityOf(co.fill.transparency)} />);
      if (bordered) {
        parts.push(<rect key={`${k}b`} data-part="cell-border" x={fmt(left)} y={fmt(cy)} width={fmt(cw)} height={fmt(rh)} fill="none" stroke={color(o.border.color)} strokeWidth={fmt(numOr(o.border.pt, 1) / PT)} />);
      }
      const t = cell?.text;
      const size = numOr(co.fontSize, 12);
      const box: Box = { x: left + mg, y: cy + mg, w: cw - 2 * mg, h: rh - 2 * mg };
      const align = co.align || o.align || 'left';
      const valign = co.valign || o.valign || 'middle';
      const node = Array.isArray(t)
        ? runsText({ runs: normaliseRuns(t, size, co.color || '334155'), box, size, align, valign, ls: 1.12, family: familyOf(co.fontFace ?? o.fontFace), rtl: co.rtlMode === true }, measure, `${k}t`)
        : plainText(
            { text: t != null ? String(t) : '', box, size, bold: !!co.bold, italic: !!co.italic, color: color(co.color || '334155'), align, valign, ls: 1.12, rtl: co.rtlMode === true, cs: num(co.charSpacing), family: familyOf(co.fontFace ?? o.fontFace) },
            measure,
            `${k}t`,
          );
      if (node) parts.push(node);
      cx += cw;
    });
    cy += rh;
  });
  return (
    <g key={key} data-op="table">
      {parts}
    </g>
  );
}

function renderOp(op: PreviewOp, i: number, measure: Measure): ReactElement | null {
  if (!Array.isArray(op)) return null;
  const key = `o${i}`;
  try {
    switch (op[0]) {
      case 'shape':
        return renderShape(op, key);
      case 'text':
        return renderText(op, key, measure);
      case 'table':
        return renderTable(op, key, measure);
      case 'image':
        return renderImage(op, key);
      default:
        return null; // an op this preview does not know: skip it
    }
  } catch {
    return null; // one bad op never takes the whole slide down
  }
}

/** One slide as an `<svg viewBox="0 0 13.333 7.5">`. */
export function renderSlideSvg(
  slide: Pick<PreviewSlide, 'background' | 'ops'>,
  opts: {
    measure?: Measure;
    label?: string;
    /** Drawing area in inches when it is not a 16:9 slide (the vertical story pictures are 7.5 × 13.333). */
    size?: { w: number; h: number };
    /** Fixed pixel size (the picture of a story, 1080 × 1920): the SVG then carries width and height instead of filling its box. */
    pixels?: { w: number; h: number };
  } = {},
): ReactElement {
  const measure = opts.measure ?? approxMeasure;
  const w = opts.size?.w ?? SLIDE_W;
  const h = opts.size?.h ?? SLIDE_H;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${w} ${h}`}
      width={opts.pixels?.w}
      height={opts.pixels?.h}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={opts.label}
      data-slide-svg=""
      style={
        opts.pixels
          ? { fontFamily: PREVIEW_FONT_STACK, textRendering: 'geometricPrecision', direction: 'ltr' }
          : { display: 'block', width: '100%', height: 'auto', fontFamily: PREVIEW_FONT_STACK, textRendering: 'geometricPrecision', direction: 'ltr' }
      }
    >
      <rect data-part="background" x={0} y={0} width={w} height={h} fill={color(slide.background, 'FFFFFF')} />
      {(slide.ops ?? []).map((op, i) => renderOp(op, i, measure))}
    </svg>
  );
}

/* ---------- memoised component ---------- */

const svgCache = new Map<string, ReactElement>();
const CACHE_LIMIT = 160;

/** The drawn slide for these ops, shared by the thumbnail and the large view. Keyed by the ops' hash. */
function cachedSlideSvg(slide: PreviewSlide, label: string | undefined, epoch: number): ReactElement {
  const key = `${epoch}|${label ?? ''}|${slide.hash}`;
  let el = svgCache.get(key);
  if (!el) {
    el = renderSlideSvg(slide, { measure: getMeasure(), label });
    if (svgCache.size >= CACHE_LIMIT) svgCache.delete(svgCache.keys().next().value as string);
    svgCache.set(key, el);
  }
  return el;
}

/** Draws a slide; skips all work when the slide's ops hash is unchanged. */
export const SlideSvg = memo(
  function SlideSvg({ slide, label }: { slide: PreviewSlide; label?: string }) {
    const epoch = useFontEpoch();
    return useMemo(() => cachedSlideSvg(slide, label, epoch), [slide, label, epoch]);
  },
  (a, b) => a.slide.hash === b.slide.hash && a.label === b.label,
);
