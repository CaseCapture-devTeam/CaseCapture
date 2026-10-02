/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS, type WidgetTable } from './defs';
import { pick } from './schema';

/** The widget data of a case. Old cases were saved before `widgets` existed, so it may be missing. */
export const caseWidgets = (ctx: Pick<DeckContext, 'c'>): Record<string, unknown> => ctx.c.widgets ?? {};

/** The table of one widget for this case, or null when the widget is unknown or has nothing to show. */
export function widgetTable(ctx: DeckContext, id: string): WidgetTable | null {
  const w = WIDGET_DEFS[id];
  if (!w?.toTable) return null;
  const t = w.toTable(caseWidgets(ctx)[id], ctx);
  return t.rows.length ? t : null;
}

/** Widgets in this case that have data worth a slide. */
export function widgetSlides(ctx: DeckContext): { id: string; title: string }[] {
  const lang = ctx.c.output?.lang === 'ar' ? 'ar' : 'en';
  return (ctx.sp.widgets ?? [])
    .filter((id) => WIDGET_DEFS[id] && widgetTable(ctx, id))
    .map((id) => ({ id, title: pick(WIDGET_DEFS[id].slideTitle, lang) }));
}

const cellText = (cell: unknown): string => (typeof cell === 'object' && cell !== null ? String((cell as { text?: string }).text ?? '') : String(cell ?? ''));
const cellFlag = (cell: unknown): boolean => typeof cell === 'object' && cell !== null && !!(cell as { flag?: boolean }).flag;

function bodyCell(ctx: DeckContext, cell: unknown, ci: number, i: number, fontSize: number) {
  const C = ctx.C;
  const flag = cellFlag(cell);
  return {
    text: cellText(cell),
    options: {
      fontSize,
      bold: ci === 0,
      color: flag ? 'C81E1E' : ci === 0 ? C.ink : '334155',
      fill: { color: flag ? 'FFE7E7' : i % 2 ? 'FFFFFF' : C.soft },
      valign: 'middle',
      align: ci === 0 ? 'left' : 'center',
    },
  };
}

/** Draw a widget's table under the slide header (full width). */
function drawTable(ctx: DeckContext, s: any, t: WidgetTable) {
  const { head, rows, colW } = t;
  const C = ctx.C;
  const total = 11.95;
  const widths = colW ?? Array(head.length).fill(total / head.length);
  const scale = total / widths.reduce((a, b) => a + b, 0);
  const headRow = head.map((x) => ({ text: x, options: { bold: true, fontSize: 13, color: 'FFFFFF', fill: { color: C.accentD }, align: 'center', valign: 'middle' } }));
  const body = rows.map((r, i) => r.map((cell, ci) => bodyCell(ctx, cell, ci, i, rows.length > 14 ? 10.5 : 12.5)));
  const y = 1.25;
  const h = 7.5 - y - 0.72;
  s.addTable([headRow, ...body], {
    x: 0.4, y, w: total, colW: widths.map((x) => x * scale),
    border: { type: 'solid', color: C.line, pt: 1 },
    rowH: Math.min(0.5, h / (rows.length + 1)), valign: 'middle', margin: 5,
  });
}

/**
 * A picture on top and its summary under it. The two-column summary (finding | teeth) is laid out as up to three
 * pairs side by side so a long list still fits under the picture.
 */
function drawPictureAndSummary(ctx: DeckContext, s: any, t: WidgetTable, img: { dataUrl: string; w: number; h: number }) {
  const C = ctx.C;
  // The summary: up to three (finding | teeth) pairs side by side, at most five rows each, so it never grows tall.
  const per = 5;
  const pairs = Math.max(1, Math.min(3, Math.ceil(t.rows.length / per)));
  const rowsPerPair = Math.min(per, Math.ceil(t.rows.length / pairs));
  const rowH = 0.27;
  const tableH = (rowsPerPair + 1) * rowH;
  const total = Math.min(12.2, pairs * 6.2);
  const tableX = (13.333 - total) / 2;
  const tableY = 7.5 - 0.72 - 0.1 - tableH;

  // The picture takes the room that is left under the header and above the summary, never stretched.
  const boxX = 0.4, boxY = 1.2, boxW = 12.53, boxH = tableY - 0.15 - boxY;
  const k = Math.min(boxW / img.w, boxH / img.h);
  const w = img.w * k, h = img.h * k;
  s.addImage({ data: img.dataUrl, x: boxX + (boxW - w) / 2, y: boxY + (boxH - h) / 2, w, h });

  const pairW = total / pairs;
  const [wa, wb] = t.colW ?? [1, 1];
  const a = (pairW * wa) / (wa + wb);
  const headCells = Array.from({ length: pairs }).flatMap(() => t.head.slice(0, 2).map((x) => ({ text: x, options: { bold: true, fontSize: 11, color: 'FFFFFF', fill: { color: C.accentD }, align: 'center', valign: 'middle' } })));
  const rowsOut: any[][] = [];
  for (let r = 0; r < rowsPerPair; r++) {
    const row: any[] = [];
    for (let p = 0; p < pairs; p++) {
      const src = t.rows[p * rowsPerPair + r];
      row.push(bodyCell(ctx, src ? src[0] : '', 0, r, 10.5), bodyCell(ctx, src ? src[1] : '', 1, r, 10.5));
    }
    rowsOut.push(row);
  }
  s.addTable([headCells, ...rowsOut], {
    x: tableX, y: tableY, w: total, colW: Array.from({ length: pairs }).flatMap(() => [a, pairW - a]),
    border: { type: 'solid', color: C.line, pt: 1 },
    rowH, valign: 'middle', margin: 4,
  });
}

/** Draw a widget under the slide header: its table, with its picture on top when it has one (and the picture could be made). */
export function renderWidgetSlide(ctx: DeckContext, s: any, id: string) {
  const t = widgetTable(ctx, id);
  if (!t) return;
  const img = ctx.widgetImages?.[id];
  if (img?.dataUrl && img.w > 0 && img.h > 0) drawPictureAndSummary(ctx, s, t, img);
  else drawTable(ctx, s, t);
}
