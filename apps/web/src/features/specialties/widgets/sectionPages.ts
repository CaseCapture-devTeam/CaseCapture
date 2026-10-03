/**
 * Slides for a tool that has many fields in several sections (the jaw joint exam, the sleep record): the sections are packed in
 * order onto as few pages as keep every page readable, so a long record is never squeezed into one tiny table. A short record stays
 * on one page. The prompts that belong to the whole record ("consistent with …") go under the last page.
 * Built from the same readings the form shows, so a flagged value is flagged the same way.
 */
import { interpret, pick, readingTable, type L10n, type Lang, type ReadContext, type WidgetSchema } from './schema';
import type { WidgetPage } from './tool';

/** Rows one page may hold before the next section starts a new page (the slide table is drawn at full size up to this many rows). */
export const PAGE_ROWS = 14;

export function sectionPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext, maxRows: number = PAGE_ROWS): WidgetPage[] {
  const reading = interpret(schema, data, rc);
  const units = schema.sections
    .map((s) => ({ title: s.title, fields: s.fields, rows: readingTable(s.fields, reading, lang).rows.length }))
    .filter((u) => u.rows > 0);
  const packed: { titles: L10n[]; fields: WidgetSchema['sections'][number]['fields'][number][]; rows: number }[] = [];
  for (const u of units) {
    const last = packed[packed.length - 1];
    if (last && last.rows + u.rows <= maxRows) {
      last.titles.push(u.title);
      last.fields.push(...u.fields);
      last.rows += u.rows;
    } else packed.push({ titles: [u.title], fields: [...u.fields], rows: u.rows });
  }
  const noteRows = readingTable([], reading, lang, reading.notes).rows.length;
  if (!packed.length) {
    // nothing in the sections: the prompts alone are not worth a slide, but keep one page if there are any flagged ones
    return noteRows ? [{ table: readingTable([], reading, lang, reading.notes) }] : [];
  }
  return packed.map((p, i) => {
    const last = i === packed.length - 1;
    const table = readingTable(p.fields, reading, lang, last ? reading.notes : []);
    const suffix = packed.length > 1 ? p.titles.map((t) => pick(t, lang)).join(' · ') : undefined;
    return { suffix, table };
  });
}
