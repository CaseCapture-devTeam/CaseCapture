/**
 * Slides for a tool with analysis sets: one slide for the "main" sets (and the fields that are in no set), then one slide for each
 * further set in use, holding only the rows that set adds. So a table never grows past what one slide can show when several analyses
 * are switched on. Built from the same readings the form shows. Not a tool (no `.tool.ts` name).
 */
import { interpret, pick, readingTable, type ReadContext, type WidgetSchema, type Lang } from '../schema';
import type { WidgetPage } from '../tool';

export function pagesBySet(mainSets: readonly string[]) {
  return (schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext): WidgetPage[] => {
    const reading = interpret(schema, data, rc);
    const fields = schema.sections.flatMap((s) => [...s.fields]);
    const selected = reading.sets?.selected ?? [];
    const sets = schema.sets ?? [];
    const inAnySet = new Set(sets.flatMap((s) => s.fields));
    const main = new Set([...sets.filter((s) => mainSets.includes(s.id) && selected.includes(s.id)).flatMap((s) => s.fields), ...fields.filter((f) => !inAnySet.has(f.key)).map((f) => f.key)]);
    const groups = [
      { label: undefined as string | undefined, keys: main },
      ...sets.filter((s) => !mainSets.includes(s.id) && selected.includes(s.id)).map((s) => ({ label: pick(s.label, lang) as string | undefined, keys: new Set(s.fields) as ReadonlySet<string> })),
    ];
    const seen = new Set<string>();
    const pages: WidgetPage[] = [];
    for (const g of groups) {
      const list = fields.filter((f) => g.keys.has(f.key) && !seen.has(f.key));
      list.forEach((f) => seen.add(f.key));
      // the whole-record notes (a flagged prompt) go with the first slide that has rows
      const table = readingTable(list, reading, lang, pages.length === 0 ? reading.notes : []);
      if (table.rows.length) pages.push({ suffix: g.label, table });
    }
    return pages;
  };
}
