/**
 * Slides for a tool that has many fields in several sections (the jaw joint exam, the sleep record): the sections are packed in
 * order onto as few pages as keep every page readable, so a long record is never squeezed into one tiny table. A short record stays
 * on one page. A section longer than a page is split between its fields. The prompts that belong to the whole record
 * ("consistent with …") go under the last page, counted with its rows (they get a page of their own when they would not fit there).
 * A list of groups inside a section (the titration log of the sleep record) is one compact table, a row per entry, on its own page.
 * Built from the same readings the form shows, so a flagged value is flagged the same way.
 *
 * `widgetPages` still cuts any page that is taller than the slide (see tablePaging.ts); this packing only decides what belongs together.
 */
import { groupMatrix } from './repeatPages';
import { both, interpret, pick, readingTable, type Field, type L10n, type Lang, type ReadContext, type RepeatField, type WidgetSchema } from './schema';
import { partWord } from './tablePaging';
import type { WidgetPage } from './tool';

/** Rows one page may hold before the next section starts a new page (the slide table is drawn at full size up to this many rows). */
export const PAGE_ROWS = 14;

const CHECK_TITLE = both('Check', 'للتأكد');

interface Unit {
  title: L10n;
  fields: Field[];
  rows: number;
  /** Part of a section that was split: it is never packed together with other sections. */
  solo: boolean;
}

/** Shorten the names of the sections a page holds: the first two, then "+N" ("Screening · Body measures +2"). */
export function joinTitles(titles: readonly L10n[], lang: Lang): string {
  const names = [...new Set(titles.map((t) => pick(t, lang)))];
  return names.length > 2 ? `${names[0]} · ${names[1]} +${names.length - 2}` : names.join(' · ');
}

export function sectionPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext, maxRows: number = PAGE_ROWS): WidgetPage[] {
  const reading = interpret(schema, data, rc);
  const rowsOf = (fields: readonly Field[]) => readingTable(fields, reading, lang).rows.length;

  // Units: a section's plain fields (a section longer than a page is cut between fields).
  const units: Unit[] = [];
  const lists: RepeatField[] = [];
  for (const s of schema.sections) {
    const plain = s.fields.filter((f) => f.kind !== 'repeat');
    lists.push(...s.fields.filter((f): f is RepeatField => f.kind === 'repeat'));
    const parts: { fields: Field[]; rows: number }[] = [];
    let cur: { fields: Field[]; rows: number } | undefined;
    for (const f of plain) {
      const n = rowsOf([f]);
      if (n === 0) continue;
      if (cur && cur.rows + n > maxRows) cur = undefined;
      if (!cur) parts.push((cur = { fields: [], rows: 0 }));
      cur.fields.push(f);
      cur.rows += n;
    }
    parts.forEach((p, i) =>
      units.push({
        title: parts.length > 1 ? both(`${s.title.en} ${partWord(i + 1, parts.length, 'en')}`, `${s.title.ar} ${partWord(i + 1, parts.length, 'ar')}`) : s.title,
        fields: p.fields,
        rows: p.rows,
        solo: parts.length > 1,
      }),
    );
  }

  const packed: { titles: L10n[]; fields: Field[]; rows: number; solo: boolean }[] = [];
  for (const u of units) {
    const last = packed[packed.length - 1];
    if (last && !last.solo && !u.solo && last.rows + u.rows <= maxRows) {
      last.titles.push(u.title);
      last.fields.push(...u.fields);
      last.rows += u.rows;
    } else packed.push({ titles: [u.title], fields: [...u.fields], rows: u.rows, solo: u.solo });
  }

  const notes = readingTable([], reading, lang, reading.notes);
  const noteRows = notes.rows.length;
  const pages: WidgetPage[] = [];
  const many = packed.length > 1;
  packed.forEach((p, i) => {
    const last = i === packed.length - 1;
    // the prompts go under the last page when they fit there, counted with its rows
    const withNotes = last && noteRows > 0 && p.rows + noteRows <= maxRows;
    pages.push({ suffix: many ? joinTitles(p.titles, lang) : undefined, table: readingTable(p.fields, reading, lang, withNotes ? reading.notes : []) });
  });
  if (noteRows && !(packed.length && packed[packed.length - 1].rows + noteRows <= maxRows)) {
    pages.push({ suffix: packed.length ? pick(CHECK_TITLE, lang) : undefined, table: notes });
  }

  // lists of groups: one compact table each, a row per entry
  for (const rep of lists) {
    const matrix = groupMatrix(rep, reading.groups[rep.key] ?? [], lang, (_g, i) => `${pick(rep.itemLabel, lang)} ${i + 1}`, []);
    if (matrix) pages.push({ suffix: pick(rep.label, lang), table: matrix });
  }
  return pages;
}
