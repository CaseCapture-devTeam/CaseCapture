/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS } from './defs';

/** Widgets in this case that have data worth a slide. */
export function widgetSlides(ctx: DeckContext): { id: string; title: string }[] {
  return ctx.sp.widgets
    .map((id) => WIDGET_DEFS[id])
    .filter((w) => w && w.toTable && w.toTable(ctx.c.widgets[w.id], ctx).rows.length > 0)
    .map((w) => ({ id: w.id, title: w.slideTitle }));
}

/** Draw a widget's table under the slide header. */
export function renderWidgetSlide(ctx: DeckContext, s: any, id: string) {
  const w = WIDGET_DEFS[id];
  if (!w?.toTable) return;
  const { head, rows, colW } = w.toTable(ctx.c.widgets[id], ctx);
  const C = ctx.C;
  const total = 11.95;
  const widths = colW ?? Array(head.length).fill(total / head.length);
  const scale = total / widths.reduce((a, b) => a + b, 0);
  const headRow = head.map((t) => ({ text: t, options: { bold: true, fontSize: 13, color: 'FFFFFF', fill: { color: C.accentD }, align: 'center', valign: 'middle' } }));
  const body = rows.map((r, i) =>
    r.map((cell, ci) => {
      const flag = typeof cell === 'object' && cell !== null ? cell.flag : false;
      const text = typeof cell === 'object' && cell !== null ? cell.text : String(cell ?? '');
      return {
        text,
        options: {
          fontSize: rows.length > 14 ? 10.5 : 12.5,
          bold: ci === 0,
          color: flag ? 'C81E1E' : ci === 0 ? C.ink : '334155',
          fill: { color: flag ? 'FFE7E7' : i % 2 ? 'FFFFFF' : C.soft },
          valign: 'middle',
          align: ci === 0 ? 'left' : 'center',
        },
      };
    }),
  );
  const y = 1.25, h = 7.5 - y - 0.72;
  s.addTable([headRow, ...body], {
    x: 0.4, y, w: total, colW: widths.map((x) => x * scale),
    border: { type: 'solid', color: C.line, pt: 1 },
    rowH: Math.min(0.5, h / (rows.length + 1)), valign: 'middle', margin: 5,
  });
}
