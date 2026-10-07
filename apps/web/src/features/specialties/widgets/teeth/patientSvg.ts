/**
 * The tooth chart of the patient page: the two arches as ONE inline SVG, built as plain text (no DOM, no script) for the standalone page of
 * `features/patientPage/template.ts`. It reuses the tooth outlines of `art.ts`, draws no findings, and is coloured by the CSS variables of the page
 * (light and dark), through the classes in `PATIENT_CHART_CSS`.
 *
 * Every tooth the caller lists is a real link (`<a href="#t16" aria-label="Tooth 16, upper right first molar: done">`) whose target is the tooth's
 * panel on the page; a tooth that is not listed is plain and not a link. The state of a tooth is never colour alone:
 *   done     filled green with a tick,        now      filled blue with a dot,        planned  an accent outline with a dashed edge.
 * The chart is drawn as the dentist's chart is, left to right whatever the page language: the patient's right side is on the viewer's left ("R").
 * Tooth numbers are the dentist's numbering system.
 */
import { esc } from '@/lib/text';
import { TOOTH_H, TOOTH_W, shapeOf } from './art';
import { ARCH_ORDER, quadrantOf, toothGlyph, type Dentition, type NumberingSystem, type Quadrant } from './numbering';

export type PatientToothState = 'done' | 'now' | 'planned';

/** One tooth the chart makes tappable. `aria` is the whole accessible name ("Tooth 16, upper right first molar: done"). */
export interface PatientChartTooth {
  state: PatientToothState;
  aria: string;
}

export interface PatientChartOptions {
  system: NumberingSystem;
  dentition: Dentition;
  /** The listed teeth by FDI number. Any other tooth is drawn plain. */
  listed: ReadonlyMap<string, PatientChartTooth>;
  /** The accessible name of the whole chart ("Your teeth"). */
  chartLabel: string;
  /** The letters printed at the two ends of the chart (the page's own words for right and left; the chart itself never mirrors). */
  r: string;
  l: string;
}

export interface PatientChart {
  /** The `<svg>` markup. */
  svg: string;
  /** Its natural size, in SVG units. */
  w: number;
  h: number;
}

/** The width of one tooth's place in a row, in SVG units. The page shows it at least this wide on a phone (44 px per tooth) and lets the chart scroll sideways. */
export const SLOT = 44;
const SIDE = 26;
const MID_GAP = 22;
const LABEL_H = 22;
const ROW_GAP = 8;
const ARCH_GAP = 36;
const PAD = 6;
/** The middle of a crown in the tooth box (an upper tooth, root at the top). */
const CROWN_CY = 46;

/** The rows of one arch, top to bottom: the permanent row on the outside, the primary row nearer the bite in a mixed dentition. */
function archRows(dentition: Dentition, arch: 'upper' | 'lower'): readonly (readonly string[])[] {
  const perm = ARCH_ORDER.permanent[arch];
  const prim = ARCH_ORDER.primary[arch];
  if (dentition === 'permanent') return [perm];
  if (dentition === 'primary') return [prim];
  return arch === 'upper' ? [perm, prim] : [prim, perm];
}

/** The Palmer bracket around a number whose baseline is at `y`: the same shapes as the printed chart, drawn with the page's colours. */
function bracket(q: Quadrant, cx: number, y: number): string {
  const l = cx - 8;
  const r = cx + 8;
  const top = y - 12;
  const bot = y + 3;
  const d = q === 'UR' ? `M${l} ${bot} L${r} ${bot} L${r} ${top}` : q === 'UL' ? `M${r} ${bot} L${l} ${bot} L${l} ${top}` : q === 'LR' ? `M${l} ${top} L${r} ${top} L${r} ${bot}` : `M${r} ${top} L${l} ${top} L${l} ${bot}`;
  return `<path class="br" d="${d}"/>`;
}

const STATE_CLASS: Record<PatientToothState | 'none', string> = { done: 's-done', now: 's-now', planned: 's-plan', none: 's-none' };

/** The mark that says the state without colour, in the tooth box (an upper tooth); `dy` moves it onto the crown of a lower tooth. */
function cue(state: PatientToothState | 'none', dy: number): string {
  if (state === 'done') return `<path class="cue-done" transform="translate(0 ${dy})" d="M12.5 ${CROWN_CY} L18 ${CROWN_CY + 5.5} L28 ${CROWN_CY - 6}"/>`;
  if (state === 'now') return `<circle class="cue-now" cx="20" cy="${CROWN_CY + dy}" r="5.5"/>`;
  return '';
}

/**
 * The CSS the chart needs (the page appends it to its own style sheet). Only the page's variables are used: `--card --ink --ink2 --line --track
 * --accent --accent-fill --ok`. Nothing here moves with the text direction: the chart is always left to right.
 */
export const PATIENT_CHART_CSS = `
.tchart{overflow-x:auto;direction:ltr;margin-block:4px 8px;-webkit-overflow-scrolling:touch}
.tchart:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:12px}
.arches{display:block;width:100%;height:auto}
.arches .rt{fill:var(--track);stroke:var(--ink2);stroke-width:1.3;stroke-linejoin:round}
.arches .cr{fill:var(--card);stroke:var(--ink2);stroke-width:1.3;stroke-linejoin:round}
.arches .s-none{opacity:.6}
.arches .s-done .cr{fill:var(--ok);stroke:var(--ok)}
.arches .s-done .rt{stroke:var(--ok)}
.arches .s-now .cr{fill:var(--accent-fill);stroke:var(--accent)}
.arches .s-now .rt{stroke:var(--accent)}
.arches .s-plan .cr{fill:var(--card);stroke:var(--accent);stroke-width:3;stroke-dasharray:5 3}
.arches .s-plan .rt{stroke:var(--accent);stroke-width:2}
.arches .cue-done{fill:none;stroke:var(--card);stroke-width:3.6;stroke-linecap:round;stroke-linejoin:round}
.arches .cue-now{fill:var(--card)}
.arches .n{font-size:13px;font-weight:700;fill:var(--ink2);text-anchor:middle}
.arches a .n{fill:var(--ink)}
.arches .br{fill:none;stroke:var(--ink2);stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.arches .mid{stroke:var(--line);stroke-width:1.2;stroke-dasharray:4 4}
.arches .rl{font-size:16px;font-weight:700;fill:var(--ink2);text-anchor:middle}
.arches .hit{fill:transparent;stroke:none}
.arches a{cursor:pointer;outline:none}
.arches a:hover .hit{fill:var(--now-soft)}
.arches a:focus-visible .hit{fill:var(--now-soft);stroke:var(--accent);stroke-width:3}
@media (min-width:700px){.arches{min-width:0!important}}
`;

/** The two arches as one SVG. Every tooth in `listed` is a link to `#t<fdi>`; the others are plain. */
export function patientTeethSvg(o: PatientChartOptions): PatientChart {
  const slots = o.dentition === 'primary' ? 10 : 16;
  const w = SIDE * 2 + slots * SLOT + MID_GAP;
  const rowH = LABEL_H + TOOTH_H;
  const upperRows = archRows(o.dentition, 'upper');
  const lowerRows = archRows(o.dentition, 'lower');
  const parts: string[] = [];

  const drawRow = (row: readonly string[], y: number, upper: boolean) => {
    const n = row.length;
    const offset = ((slots - n) / 2) * SLOT;
    row.forEach((fdi, i) => {
      const x = SIDE + offset + i * SLOT + (i >= n / 2 ? MID_GAP : 0);
      const cx = x + SLOT / 2;
      const ty = upper ? y + LABEL_H : y;
      const base = upper ? y + 14 : y + TOOTH_H + 16;
      const info = o.listed.get(fdi);
      const state = info?.state ?? 'none';
      const shape = shapeOf(fdi);
      const flip = upper ? '' : ` transform="translate(0 ${TOOTH_H}) scale(1 -1)"`;
      const drawing =
        `<g transform="translate(${x + (SLOT - TOOTH_W) / 2} ${ty})"><g${flip}>${shape.roots.map((d) => `<path class="rt" d="${d}"/>`).join('')}<path class="cr" d="${shape.crown}"/></g>` +
        // The mark sits on the crown, which is at the bottom of an upper tooth and at the top of a lower one; it is never mirrored.
        `${cue(state, upper ? 0 : TOOTH_H - 2 * CROWN_CY)}</g>`;
      const number = `${o.system === 'Palmer' ? bracket(quadrantOf(fdi), cx, base) : ''}<text class="n" x="${cx}" y="${base}">${esc(toothGlyph(fdi, o.system))}</text>`;
      const cell = `<g class="th ${STATE_CLASS[state]}">${drawing}${number}</g>`;
      if (!info) {
        parts.push(`<g aria-hidden="true">${cell}</g>`);
        return;
      }
      parts.push(`<a href="#t${fdi}" aria-label="${esc(info.aria)}"><rect class="hit" rx="8" x="${x}" y="${y}" width="${SLOT}" height="${rowH}"/>${cell}</a>`);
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
  const h = y + PAD;
  const midX = SIDE + (slots / 2) * SLOT + MID_GAP / 2;
  const frame =
    `<line class="mid" aria-hidden="true" x1="${midX}" y1="${upperTop}" x2="${midX}" y2="${y}"/>` +
    `<text class="rl" aria-hidden="true" x="${SIDE / 2}" y="${midY + 5}">${esc(o.r)}</text>` +
    `<text class="rl" aria-hidden="true" x="${w - SIDE / 2}" y="${midY + 5}">${esc(o.l)}</text>`;
  const svg = `<svg class="arches" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" style="min-width:${w}px" role="group" aria-label="${esc(o.chartLabel)}">${frame}${parts.join('')}</svg>`;
  return { svg, w, h };
}
