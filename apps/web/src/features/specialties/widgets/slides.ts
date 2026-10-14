/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext } from '@/features/export/context';
import { tokens } from '@/features/export/looks/tokens';
import { WIDGET_DEFS, type WidgetPage, type WidgetTable } from './defs';
import { effectiveTool, readContextForSpecialty, toolIdsForExport } from './effective';
import { pick } from './schema';
import { TABLE_AREA, cellHead, cellText, minRowHeight, noteBlockHeight, rowTextHeight, splitPage, tableFont, tableRoom } from './tablePaging';
import { langOf } from './tool';

/** The widget data of a case. Old cases were saved before `widgets` existed, so it may be missing. */
export const caseWidgets = (ctx: Pick<DeckContext, 'c'>): Record<string, unknown> => ctx.c.widgets ?? {};

/** What a tool needs to tabulate this case: the case itself and the context of its patient (sex, age) and its other tools. */
/** The definition of a tool as this specialty uses it (the template's settings applied), else the shared one. */
const defOf = (ctx: Pick<DeckContext, 'sp'>, id: string) => effectiveTool(ctx.sp, id)?.def ?? WIDGET_DEFS[id];

const exportCtx = (ctx: Pick<DeckContext, 'c' | 'sp'>) => ({ c: ctx.c, rc: readContextForSpecialty(ctx.c, ctx.sp) });

/** The table of one widget for this case, or null when the widget is unknown or has nothing to show. */
export function widgetTable(ctx: DeckContext, id: string): WidgetTable | null {
  const w = defOf(ctx, id);
  if (!w?.toTable) return null;
  const t = w.toTable(caseWidgets(ctx)[id], exportCtx(ctx));
  return t.rows.length ? t : null;
}

/** The picture a page is drawn with: its first picture that was made (a page whose picture could not be made is a plain table). */
const pictureOf = (ctx: Pick<DeckContext, 'widgetImages'>, p: WidgetPage) => (p.images ?? []).map((k) => ctx.widgetImages?.[k]).find((i) => i?.dataUrl && i.w > 0 && i.h > 0);

/**
 * The slides (and web cards) of one widget: its own pages (a slide per tooth, per site, per arch) or, by default, one page with
 * its table and picture. Pages that are only worth showing with their picture are dropped when the pictures were made and this
 * one could not be drawn. A table taller than the slide continues on further pages ("(2 of 3)"), so no row ever runs off the slide
 * (see tablePaging.ts).
 */
export function widgetPages(ctx: DeckContext, id: string): WidgetPage[] {
  const w = defOf(ctx, id);
  if (!w) return [];
  const data = caseWidgets(ctx)[id];
  let pages: WidgetPage[];
  if (w.pages) pages = w.pages(data, exportCtx(ctx));
  else {
    const t = widgetTable(ctx, id);
    pages = t ? [{ table: t, images: w.image ? [id] : undefined }] : [];
  }
  const lang = langOf(ctx);
  return pages
    .filter((p) => p.table.rows.length > 0 && !(p.needsImage && ctx.widgetImages && !p.images?.some((k) => ctx.widgetImages?.[k])))
    .flatMap((p) => splitPage(p, lang, !!pictureOf(ctx, p)));
}

/** Widgets in this case that have data worth a slide, with the number of slides each makes. */
export function widgetSlides(ctx: DeckContext): { id: string; title: string; pages: number }[] {
  const lang = ctx.c.output?.lang === 'ar' ? 'ar' : 'en';
  return toolIdsForExport(ctx.sp, caseWidgets(ctx))
    .filter((id) => defOf(ctx, id))
    .map((id) => ({ id, title: pick(defOf(ctx, id)!.slideTitle, lang), pages: widgetPages(ctx, id).length }))
    .filter((w) => w.pages > 0);
}

const cellFlag = (cell: unknown): boolean => typeof cell === 'object' && cell !== null && !!(cell as { flag?: boolean }).flag;
/** A reading that is outside its norm but mild (amber); a flag or a marked reading stays red. */
const cellWarn = (cell: unknown): boolean => cellFlag(cell) && (cell as { tone?: string }).tone === 'warn';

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
      color: flag ? (cellWarn(cell) ? 'B45309' : 'C81E1E') : ci === 0 ? C.ink : tokens(C).body,
      fill: { color: flag ? (cellWarn(cell) ? 'FFF1D6' : 'FFE7E7') : i % 2 ? tokens(C).page : C.soft },
      valign: 'middle',
      align: ci === 0 ? 'left' : 'center',
    },
  };
}

/**
 * Draw a widget's table under the slide header (full width), with an optional line of facts under it. `widgetPages` already cut the
 * page to fit (see tablePaging.ts), so the rows end above the footer bar; the minimum row height is the one that estimate used.
 */
function drawTable(ctx: DeckContext, s: any, t: WidgetTable, note?: string) {
  const { head, rows, colW } = t;
  const C = ctx.C;
  const total = TABLE_AREA.width;
  const widths = colW ?? Array(head.length).fill(total / head.length);
  const scale = total / widths.reduce((a, b) => a + b, 0);
  const headRow = head.map((x) => ({ text: x, options: { bold: true, fontSize: TABLE_AREA.headFont, color: tokens(C).onTh, fill: { color: tokens(C).th }, align: 'center', valign: 'middle' } }));
  const room = tableRoom(note);
  const font = tableFont(t, room);
  const body = rows.map((r, i) => r.map((cell, ci) => bodyCell(ctx, cell, ci, i, font)));
  s.addTable([headRow, ...body], {
    x: 0.4, y: TABLE_AREA.top, w: total, colW: widths.map((x) => x * scale),
    border: { type: 'solid', color: C.line, pt: 1 },
    rowH: minRowHeight(rows.length, room), valign: 'middle', margin: 5,
  });
  if (note) {
    const boxH = noteBlockHeight(note) - TABLE_AREA.noteGap;
    s.addText(note, { x: 0.4, y: TABLE_AREA.bottom - 0.1 - boxH, w: total, h: boxH, fontSize: TABLE_AREA.noteFont, color: C.ink, align: 'left', valign: 'middle' });
  }
}

/**
 * A picture on top and its summary under it. The two-column summary (finding | teeth) is laid out as up to three
 * pairs side by side so a long list still fits under the picture.
 */
function drawPictureAndSummary(ctx: DeckContext, s: any, t: WidgetTable, img: { dataUrl: string; w: number; h: number }) {
  const C = ctx.C;
  // The summary: up to three (finding | teeth) pairs side by side, at most five rows each (`widgetPages` keeps a picture page to 15 rows).
  const per = 5;
  const pairs = Math.max(1, Math.min(3, Math.ceil(t.rows.length / per)));
  const rowsPerPair = Math.min(per, Math.ceil(t.rows.length / pairs));
  const rowH = 0.27;
  const total = Math.min(12.2, pairs * 6.2);
  const tableX = (13.333 - total) / 2;
  const pairW = total / pairs;
  const [wa, wb] = t.colW ?? [1, 1];
  const a = (pairW * wa) / (wa + wb);
  // A row grows with its wrapped text, so the table's height is estimated the way the renderers lay it out (see tablePaging.ts).
  const widths = Array.from({ length: pairs }).flatMap(() => [a, pairW - a]);
  let tableH = Math.max(rowH, rowTextHeight(Array.from({ length: pairs }).flatMap(() => t.head.slice(0, 2)), widths, 11, true));
  for (let r = 0; r < rowsPerPair; r++) {
    const cells = Array.from({ length: pairs }).flatMap((_, p) => [t.rows[p * rowsPerPair + r]?.[0] ?? '', t.rows[p * rowsPerPair + r]?.[1] ?? '']);
    tableH += Math.max(rowH, rowTextHeight(cells, widths, 10.5));
  }
  const tableY = TABLE_AREA.bottom - 0.1 - tableH;

  // The picture takes the room that is left under the header and above the summary, never stretched.
  const boxX = 0.4, boxY = 1.2, boxW = 12.53, boxH = tableY - 0.15 - boxY;
  const k = Math.min(boxW / img.w, boxH / img.h);
  const w = img.w * k, h = img.h * k;
  s.addImage({ data: img.dataUrl, x: boxX + (boxW - w) / 2, y: boxY + (boxH - h) / 2, w, h });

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

/**
 * Draw one page of a widget under the slide header: its table, with its picture on top when it has one (and the picture could be
 * made). Pass the page itself: the deck works a widget's pages out once and draws each one. An id and a page number still work.
 */
export function renderWidgetSlide(ctx: DeckContext, s: any, idOrPage: string | WidgetPage, page = 0) {
  const p = typeof idOrPage === 'string' ? widgetPages(ctx, idOrPage)[page] : idOrPage;
  if (!p) return;
  const img = pictureOf(ctx, p);
  if (img) drawPictureAndSummary(ctx, s, p.table, img);
  else drawTable(ctx, s, p.table, p.note);
}

/** Longest slide title: about what the header bar holds before the text wraps to a second line. */
export const MAX_TITLE_CHARS = 64;

/**
 * The slide title of a page: the entry's title, plus the page's own suffix ("Root canal treatment record — Tooth 36"). A long suffix
 * is cut with an ellipsis so the title stays on one line; the part number of a continuation page ("(2 of 3)") is always kept.
 */
export function pageTitle(title: string, p: WidgetPage): string {
  if (!p.suffix) return title;
  const m = /\s*(\([^()]*\))$/.exec(p.suffix);
  const part = m ? m[1] : '';
  let body = m ? p.suffix.slice(0, m.index) : p.suffix;
  const glue = body ? ' — ' : ' ';
  const room = MAX_TITLE_CHARS - title.length - glue.length - (part ? part.length + 1 : 0);
  if (body.length > Math.max(12, room)) body = `${body.slice(0, Math.max(11, room - 1)).trimEnd()}…`;
  return body ? `${title} — ${body}${part ? ` ${part}` : ''}` : `${title} ${part}`;
}
