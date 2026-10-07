/**
 * The tooth chart as one self-contained SVG string with a fixed, print-safe palette (white page, no theme tokens).
 * This is what goes into the PowerPoint / PDF (rasterised to PNG at export time), into the live slide preview (as a data URL)
 * and, inline, into the interactive web page. Pure: no DOM.
 */
import { esc } from '@/lib/text';
import { pick, type Lang } from '../schema';
import { PRINT_PALETTE, TOOTH_H, TOOTH_W, legendPrims, primsToSvg, toothPrims } from './art';
import type { ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { summarize, type ToothChartData } from './model';
import { ARCH_ORDER, quadrantOf, toothGlyph, type Dentition, type NumberingSystem, type Quadrant } from './numbering';

export const SLOT = 50;
const SIDE = 40;
const MID_GAP = 24;
const LABEL_H = 20;
const ROW_GAP = 8;
const ARCH_GAP = 34;
const PAD = 10;
const LEGEND_ROW = 34;
const FONT = "Inter, 'Segoe UI', Arial, Helvetica, sans-serif";
const INK = '#16191F';
const MUTED = '#5C6879';

export interface PrintedChart {
  svg: string;
  w: number;
  h: number;
}

/** The Palmer bracket around a glyph whose baseline is at `y` and centre at `cx`: ┘ UR, └ UL, ┐ LR, ┌ LL. */
export function palmerBracket(q: Quadrant, cx: number, y: number): string {
  const l = cx - 8;
  const r = cx + 8;
  const top = y - 12;
  const bot = y + 3;
  const d = q === 'UR' ? `M${l} ${bot} L${r} ${bot} L${r} ${top}` : q === 'UL' ? `M${r} ${bot} L${l} ${bot} L${l} ${top}` : q === 'LR' ? `M${l} ${top} L${r} ${top} L${r} ${bot}` : `M${r} ${top} L${l} ${top} L${l} ${bot}`;
  return `<path d="${d}" fill="none" stroke="${MUTED}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

interface RowSpec {
  teeth: readonly string[];
}

/** Rows top → bottom for one arch: the permanent row on the outside, the primary row nearer the bite in a mixed dentition. */
function archRows(dentition: Dentition, arch: 'upper' | 'lower'): RowSpec[] {
  const perm = { teeth: ARCH_ORDER.permanent[arch] };
  const prim = { teeth: ARCH_ORDER.primary[arch] };
  if (dentition === 'permanent') return [perm];
  if (dentition === 'primary') return [prim];
  return arch === 'upper' ? [perm, prim] : [prim, perm];
}

/** One tooth of a chart: its drawing in the 40 × 64 box (root at the top, not flipped) and whether its number is drawn dark (it carries a mark). */
export interface ChartTooth {
  markup: string;
  marked: boolean;
}

/** One line of a chart's legend: a swatch (already drawn, in the 40 × 64 box, shown at half size) and its name. */
export interface ChartLegendEntry {
  markup: string;
  label: string;
}

export interface ChartSpec {
  dentition: Dentition;
  system: NumberingSystem;
  tooth: (fdi: string) => ChartTooth;
  legend: readonly ChartLegendEntry[];
}

/**
 * The shared geometry of every exported tooth chart (the findings chart and the planned-treatment chart): the two arches in viewer
 * order, the midline and R / L, the tooth numbers (with Palmer's brackets) and the wrapped legend. What is drawn ON a tooth, and
 * what the legend lists, comes from the caller.
 */
export function renderChartSvg(spec: ChartSpec): PrintedChart {
  const { dentition, system } = spec;
  const slots = 16;
  const w = SIDE * 2 + slots * SLOT + MID_GAP;
  const rowH = LABEL_H + TOOTH_H;
  const upperRows = archRows(dentition, 'upper');
  const lowerRows = archRows(dentition, 'lower');
  const parts: string[] = [];

  const drawRow = (row: RowSpec, y: number, upper: boolean) => {
    const n = row.teeth.length;
    const offset = ((slots - n) / 2) * SLOT;
    row.teeth.forEach((fdi, i) => {
      const x = SIDE + offset + i * SLOT + (i >= n / 2 ? MID_GAP : 0) + (SLOT - TOOTH_W) / 2;
      const cx = x + TOOTH_W / 2;
      const ty = upper ? y + LABEL_H : y;
      const { markup, marked } = spec.tooth(fdi);
      const flip = upper ? '' : ` transform="translate(0 ${TOOTH_H}) scale(1 -1)"`;
      parts.push(`<g transform="translate(${x} ${ty})"><g${flip}>${markup}</g></g>`);
      const base = upper ? y + 14 : y + TOOTH_H + 16;
      if (system === 'Palmer') parts.push(palmerBracket(quadrantOf(fdi), cx, base));
      parts.push(`<text x="${cx}" y="${base}" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="700" fill="${marked ? INK : MUTED}">${esc(toothGlyph(fdi, system))}</text>`);
    });
  };

  let y = PAD;
  const upperTop = y;
  upperRows.forEach((r, i) => {
    drawRow(r, y, true);
    y += rowH + (i < upperRows.length - 1 ? ROW_GAP : 0);
  });
  const midY = y + ARCH_GAP / 2;
  y += ARCH_GAP;
  lowerRows.forEach((r, i) => {
    drawRow(r, y, false);
    y += rowH + (i < lowerRows.length - 1 ? ROW_GAP : 0);
  });
  const archesBottom = y;
  const midX = SIDE + (slots / 2) * SLOT + MID_GAP / 2;
  parts.unshift(`<line x1="${midX}" y1="${upperTop}" x2="${midX}" y2="${archesBottom}" stroke="#CDD3DC" stroke-width="1.2" stroke-dasharray="4 4"/>`);
  parts.push(`<text x="${SIDE / 2}" y="${midY + 5}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="700" fill="${MUTED}">R</text>`);
  parts.push(`<text x="${w - SIDE / 2}" y="${midY + 5}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="700" fill="${MUTED}">L</text>`);

  // Legend: only what this chart uses, wrapped onto as many lines as needed. It runs left to right in both languages
  // (swatch, then its name): an Arabic name still shapes and orders itself, and no name can run into the next swatch.
  const used = spec.legend;
  let ly = archesBottom + 18;
  if (used.length) {
    let lx = SIDE;
    const maxX = w - SIDE;
    used.forEach((s) => {
      const text = s.label;
      const itemW = 30 + text.length * 7.2 + 22;
      if (lx + itemW > maxX && lx > SIDE) {
        lx = SIDE;
        ly += LEGEND_ROW;
      }
      parts.push(`<g transform="translate(${lx} ${ly}) scale(0.5)">${s.markup}</g>`);
      parts.push(`<text x="${lx + 26}" y="${ly + 18}" font-family="${FONT}" font-size="13" fill="${INK}">${esc(text)}</text>`);
      lx += itemW;
    });
    ly += LEGEND_ROW;
  }
  const h = Math.ceil(used.length ? ly : archesBottom + PAD);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img"><rect width="${w}" height="${h}" fill="#FFFFFF"/>${parts.join('')}</svg>`;
  return { svg, w, h };
}

export function toothChartSvg(data: ToothChartData, lang: Lang, tree: ToothOptionTree = BUILTIN_TREE): PrintedChart {
  const ctx = { tree, labels: data.labels };
  return renderChartSvg({
    dentition: data.dentition,
    system: data.system,
    tooth: (fdi) => {
      const statuses = data.teeth[fdi]?.status ?? [];
      return { markup: primsToSvg(toothPrims(fdi, statuses, PRINT_PALETTE, ctx)), marked: statuses.length > 0 };
    },
    legend: summarize(data, tree).map((s) => ({ markup: primsToSvg(legendPrims(s.status, PRINT_PALETTE, ctx)), label: pick(s.label, lang) })),
  });
}
