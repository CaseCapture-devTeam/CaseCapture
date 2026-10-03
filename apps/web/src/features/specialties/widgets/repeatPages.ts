/**
 * Slides for the widgets that are lists of groups: one slide per planned implant site, one per treated tooth (a canal matrix with
 * the tooth-level facts under it). Built from the same readings the form shows, so a flagged value is flagged the same way.
 */
import { both, groupHasContent, interpret, pick, readingTable, type ReadContext, type FieldResult, type GroupReading, type Lang, type L10n, type RepeatField, type WidgetCell, type WidgetSchema } from './schema';
import type { WidgetPage } from './tool';

const repeatOf = (schema: WidgetSchema): RepeatField | undefined => schema.sections.flatMap((s) => [...s.fields]).find((f): f is RepeatField => f.kind === 'repeat');

/** One slide per planned site: the site's own measurements, margins and plan, with flagged values drawn red. */
export function implantPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext): WidgetPage[] {
  const rep = repeatOf(schema);
  if (!rep) return [];
  const reading = interpret(schema, data, rc);
  return (reading.groups[rep.key] ?? [])
    .filter(groupHasContent)
    .map((g) => ({ suffix: pick(g.heading, lang), table: readingTable(rep.fields.filter((f) => f.key !== 'tooth'), g, lang, g.notes) }))
    .filter((p) => p.table.rows.length > 0);
}

const abnormal = (r: FieldResult) => r.status === 'low' || r.status === 'high' || r.status === 'flag';

const CANAL_COLUMNS: { key: string; head: L10n; w: number }[] = [
  { key: 'name', head: both('Canal', 'القناة'), w: 1.2 },
  { key: 'refPoint', head: both('Reference point', 'نقطة المرجع'), w: 2 },
  { key: 'wl', head: both('Working length', 'طول العمل'), w: 1.4 },
  { key: 'maf', head: both('MAF (ISO)', 'مبرد الذروة (ISO)'), w: 1.3 },
  { key: 'taper', head: both('Taper', 'الميلان'), w: 1 },
  { key: 'system', head: both('Technique', 'التقنية'), w: 2.2 },
  { key: 'irrigation', head: both('Irrigation', 'الغسول'), w: 2.4 },
  { key: 'medicament', head: both('Medicament', 'الدواء'), w: 1.9 },
  { key: 'obturation', head: both('Obturation', 'الحشو'), w: 2.4 },
  { key: 'sealer', head: both('Sealer', 'السيلر'), w: 1.8 },
];

const FACT_KEYS = ['pulpal', 'periapical', 'rubberDam', 'visits', 'restoration', 'recall'] as const;

/** The facts about the whole tooth, as one line: "Pulpal: Pulp necrosis · Rubber dam: Used · …". */
function toothFacts(g: GroupReading, lang: Lang): string {
  return FACT_KEYS.filter((k) => g.fields[k]?.filled)
    .map((k) => `${pick(g.fields[k].label, lang)}: ${pick(g.fields[k].display, lang)}`)
    .join('  ·  ');
}

/** One slide per treated tooth: a row per canal (columns nobody filled are left out) and the tooth-level facts under it. */
export function canalPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext): WidgetPage[] {
  const rep = repeatOf(schema);
  const canalRep = rep?.fields.find((f): f is RepeatField => f.kind === 'repeat');
  if (!rep || !canalRep) return [];
  const reading = interpret(schema, data, rc);
  const pages: WidgetPage[] = [];
  for (const g of (reading.groups[rep.key] ?? []).filter(groupHasContent)) {
    const canals = (g.groups[canalRep.key] ?? []).filter((c) => c.filled > 0);
    const note = toothFacts(g, lang);
    if (!canals.length) {
      // no canal recorded: show what there is about the tooth as a plain table
      const plain = readingTable(rep.fields.filter((f) => f.kind !== 'repeat' && f.key !== 'tooth'), g, lang, g.notes);
      if (plain.rows.length) pages.push({ suffix: pick(g.heading, lang), table: plain });
      continue;
    }
    const cols = CANAL_COLUMNS.filter((c) => c.key === 'name' || canals.some((canal) => canal.fields[c.key]?.filled));
    const rows: WidgetCell[][] = canals.map((canal) =>
      cols.map((c) => {
        const r = canal.fields[c.key];
        return r?.filled ? { text: pick(r.display, lang), flag: abnormal(r) } : '';
      }),
    );
    pages.push({ suffix: pick(g.heading, lang), table: { head: cols.map((c) => pick(c.head, lang)), rows, colW: cols.map((c) => c.w) }, note: note || undefined });
  }
  return pages;
}

