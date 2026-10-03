/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext } from '@/features/export/context';
import { tokens } from '@/features/export/looks/tokens';
import { WIDGET_DEFS, type WidgetPage, type WidgetTable } from './defs';
import { readContextFor } from './registry';
import { pick } from './schema';

/** The widget data of a case. Old cases were saved before `widgets` existed, so it may be missing. */
export const caseWidgets = (ctx: Pick<DeckContext, 'c'>): Record<string, unknown> => ctx.c.widgets ?? {};

/** What a tool needs to tabulate this case: the case itself and the context of its patient (sex, age) and its other tools. */
const exportCtx = (ctx: Pick<DeckContext, 'c'>) => ({ c: ctx.c, rc: readContextFor(ctx.c) });

/** The table of one widget for this case, or null when the widget is unknown or has nothing to show. */
export function widgetTable(ctx: DeckContext, id: string): WidgetTable | null {
  const w = WIDGET_DEFS[id];
  if (!w?.toTable) return null;
  const t = w.toTable(caseWidgets(ctx)[id], exportCtx(ctx));
  return t.rows.length ? t : null;
}

/**
 * The slides (and web cards) of one widget: its own pages (a slide per tooth, per site, per arch) or, by default, one page with
 * its table and picture. Pages that are only worth showing with their picture are dropped when the pictures were made and this
 * one could not be drawn.
 */
export function widgetPages(ctx: DeckContext, id: string): WidgetPage[] {
  const w = WIDGET_DEFS[id];
  if (!w) return [];
  const data = caseWidgets(ctx)[id];
  let pages: WidgetPage[];
  if (w.pages) pages = w.pages(data, exportCtx(ctx));
  else {
    const t = widgetTable(ctx, id);
    pages = t ? [{ table: t, images: w.image ? [id] : undefined }] : [];
  }
  return pages.filter((p) => p.table.rows.length > 0 && !(p.needsImage && ctx.widgetImages && !p.images?.some((k) => ctx.widgetImages?.[k])));
}

/** Widgets in this case that have data worth a slide, with the number of slides each makes. */
export function widgetSlides(ctx: DeckContext): { id: string; title: string; pages: number }[] {
  const lang = ctx.c.output?.lang === 'ar' ? 'ar' : 'en';
  return (ctx.sp.widgets ?? [])
    .filter((id) => WIDGET_DEFS[id])
    .map((id) => ({ id, title: pick(WIDGET_DEFS[id].slideTitle, lang), pages: widgetPages(ctx, id).length }))
    .filter((w) => w.pages > 0);
}

const cellText = (cell: unknown): string => (typeof cell === 'object' && cell !== null ? String((cell as { text?: string }).text ?? '') : String(cell ?? ''));
const cellFlag = (cell: unknown): boolean => typeof cell === 'object' && cell !== null && !!(cell as { flag?: boolean }).flag;
const cellHead = (cell: unknown): boolean => typeof cell === 'object' && cell !== null && !!(cell as { head?: boolean }).head;

function bodyCell(ctx: DeckContext, cell: unknown, ci: number, i: number, fontSize: number) {
  const C = ctx.C;
  const flag = cellFlag(cell);
  // the heading row of a group block (a site, a canal) is a band across the table
  if (cellHead(cell)) return { text: cellText(cell), options: { fontSize, bold: true, color: C.ink, fill: { color: C.line }, valign: 'middle', align: 'left' } };
  return {
    text: cellText(cell),
    options: {
      fontSize,
      bold: ci === 0,
      color: flag ? 'C81E1E' : ci === 0 ? C.ink : tokens(C).body,
      fill: { color: flag ? 'FFE7E7' : i % 2 ? tokens(C).page : C.soft },
      valign: 'middle',
      align: ci === 0 ? 'left' : 'center',
    },
  };
}

/** Draw a widget's table under the slide header (full width), with an optional line of facts under it. */
function drawTable(ctx: DeckContext, s: any, t: WidgetTable, note?: string) {
  const { head, rows, colW } = t;
  const C = ctx.C;
  const total = 11.95;
  const widths = colW ?? Array(head.length).fill(total / head.length);
  const scale = total / widths.reduce((a, b) => a + b, 0);
  const headRow = head.map((x) => ({ text: x, options: { bold: true, fontSize: 13, color: tokens(C).onTh, fill: { color: tokens(C).th }, align: 'center', valign: 'middle' } }));
  const body = rows.map((r, i) => r.map((cell, ci) => bodyCell(ctx, cell, ci, i, rows.length > 14 ? 10.5 : 12.5)));
  const y = 1.25;
  const h = 7.5 - y - 0.72 - (note ? 0.8 : 0);
  s.addTable([headRow, ...body], {
    x: 0.4, y, w: total, colW: widths.map((x) => x * scale),
    border: { type: 'solid', color: C.line, pt: 1 },
    rowH: Math.min(0.5, h / (rows.length + 1)), valign: 'middle', margin: 5,
  });
  if (note) s.addText(note, { x: 0.4, y: 7.5 - 0.72 - 0.72, w: total, h: 0.62, fontSize: 12, color: C.ink, align: 'left', valign: 'middle' });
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
  const headCells = Array.from({ length: pairs }).flatMap(() => t.head.slice(0, 2).map((x) => ({ text: x, options: { bold: true, fontSize: 11, color: tokens(C).onTh, fill: { color: tokens(C).th }, align: 'center', valign: 'middle' } })));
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

/** Draw one page of a widget under the slide header: its table, with its picture on top when it has one (and the picture could be made). */
export function renderWidgetSlide(ctx: DeckContext, s: any, id: string, page = 0) {
  const p = widgetPages(ctx, id)[page];
  if (!p) return;
  const img = (p.images ?? []).map((k) => ctx.widgetImages?.[k]).find((i) => i?.dataUrl && i.w > 0 && i.h > 0);
  if (img) drawPictureAndSummary(ctx, s, p.table, img);
  else drawTable(ctx, s, p.table, p.note);
}

/** The slide title of a page: the entry's title, plus the page's own suffix ("Root canal treatment record — Tooth 36"). */
export const pageTitle = (title: string, p: WidgetPage): string => (p.suffix ? `${title} — ${p.suffix}` : title);
