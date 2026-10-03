/**
 * Slides for the widgets that are lists of groups: one slide per planned implant site, one per treated tooth (a canal matrix with
 * the tooth-level facts under it). Built from the same readings the form shows, so a flagged value is flagged the same way.
 */
import { both, groupHasContent, interpret, pick, readingTable, STATUS_WORDS, type ReadContext, type FieldResult, type GroupReading, type Lang, type L10n, type RepeatField, type WidgetCell, type WidgetSchema } from './schema';
import type { WidgetPage, WidgetTable } from './tool';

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

const FACT_KEYS = ['pulpalDx', 'periapicalDx', 'rubberDam', 'visits', 'restoration', 'recall'] as const;

/** Fields of a treated tooth that go on their own slides: the tests, then the radiographic follow-up (the diagnosis stays on the tooth line, once). */
export const TEST_KEYS: readonly string[] = ['controlTooth', 'controlResponse', 'spontaneous', 'coldTest', 'heatTest', 'eptTest', 'percussion', 'palpation', 'biteTest', 'softTissue', 'probing', 'mobility'];
export const FOLLOW_UP_KEYS: readonly string[] = ['paiPre', 'paiRecall', 'recallMonths', 'recallSymptoms', 'outcome'];
/** The facts about the whole tooth, as one line: "Pulpal: Pulp necrosis · Rubber dam: Used · …". */
function toothFacts(g: GroupReading, lang: Lang): string {
  // one diagnosis line each: the diagnosis field already reads an older case's first-version choice (see `ProposalField.legacyKey`)
  return FACT_KEYS.map((k) => {
    const r = g.fields[k];
    return r?.filled ? `${pick(r.label, lang)}: ${pick(r.display, lang)}` : '';
  })
    .filter(Boolean)
    .join('  ·  ');
}

const TEST_PAGE = { tests: both('tests', 'الاختبارات'), followUp: both('radiographic follow-up', 'المتابعة الشعاعية') };

/**
 * Slides of the tests and the follow-up of one tooth (only the fields that were filled). The prompts of the tooth (a flagged one, a labelled
 * one) are printed once, on the first of these slides, when withNotes; the other slides of the same tooth do not repeat them.
 */
function testPages(rep: RepeatField, g: GroupReading, lang: Lang, withNotes = true): WidgetPage[] {
  const pages: WidgetPage[] = [];
  for (const [keys, title] of [[TEST_KEYS, TEST_PAGE.tests], [FOLLOW_UP_KEYS, TEST_PAGE.followUp]] as const) {
    const fields = rep.fields.filter((f) => keys.includes(f.key));
    if (!fields.some((f) => g.fields[f.key]?.filled)) continue;
    const notes = withNotes && pages.length === 0 ? g.notes.filter((n) => n.text && (n.tone === 'flag' || n.label)) : [];
    pages.push({ suffix: `${pick(g.heading, lang)}: ${pick(title, lang)}`, table: readingTable(fields, g, lang, notes) });
  }
  return pages;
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
      const plain = readingTable(rep.fields.filter((f) => f.kind !== 'repeat' && f.key !== 'tooth' && !TEST_KEYS.includes(f.key) && !FOLLOW_UP_KEYS.includes(f.key)), g, lang, g.notes);
      if (plain.rows.length) pages.push({ suffix: pick(g.heading, lang), table: plain });
      // the tooth's prompts are on the plain page when there is one (they are part of its table)
      pages.push(...testPages(rep, g, lang, plain.rows.length === 0));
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
    pages.push(...testPages(rep, g, lang));
  }
  return pages;
}

/* ---------------------------------------------------------------- one row per tooth (compact matrix) */

const NOTES_HEAD = both('Notes', 'ملاحظات');

/** What a reading says in one cell: its value, and (for a number outside its norm, or a band's wording) what that means. */
function matrixCell(r: FieldResult, lang: Lang): WidgetCell {
  const shown = pick(r.display, lang);
  const isChoice = r.kind === 'select' || r.kind === 'proposal' || r.kind === 'toothPicker';
  const word = r.interpretation ? pick(r.interpretation, lang) : r.status !== 'none' && r.status !== 'normal' && !isChoice ? pick(STATUS_WORDS[r.status === 'flag' && r.direction ? r.direction : r.status], lang) : '';
  return { text: word && word !== shown ? `${shown} (${word})` : shown, flag: abnormal(r) };
}

const textOf = (c: WidgetCell): string => (typeof c === 'string' ? c : c.text);

/**
 * One table for a list of groups (teeth, visits): a row per group and a column per field that at least one group filled in, so
 * thirty-two teeth are a few slides, not thirty-two. Every recorded value is in its cell (nothing is dropped), a flagged value is
 * drawn red, and the prompts of a group (the flagged ones and the labelled ones) sit in a last column. The first column is the
 * group's heading ("Tooth 36"), or whatever `lead` says. Null when no group has anything to show.
 */
export function groupMatrix(
  rep: RepeatField,
  groups: readonly GroupReading[],
  lang: Lang,
  lead?: (g: GroupReading, index: number) => string,
  skip: readonly string[] = ['tooth'],
): WidgetTable | null {
  const used = groups.filter(groupHasContent);
  if (!used.length) return null;
  const shown = (g: GroupReading, key: string) => (g.fields[key]?.filled && !g.fields[key].hidden ? g.fields[key] : undefined);
  const fields = rep.fields.filter((f) => f.kind !== 'repeat' && !f.hidden && !skip.includes(f.key) && used.some((g) => shown(g, f.key)));
  const noteOf = (g: GroupReading) => g.notes.filter((n) => n.text && (n.tone === 'flag' || n.label));
  const withNotes = used.some((g) => noteOf(g).length > 0);
  const lead0 = lead ?? ((g: GroupReading) => pick(g.heading, lang));
  const head = [pick(rep.itemLabel, lang), ...fields.map((f) => pick(f.label, lang)), ...(withNotes ? [pick(NOTES_HEAD, lang)] : [])];
  const rows: WidgetCell[][] = used.map((g, i) => [
    lead0(g, i),
    ...fields.map((f): WidgetCell => {
      const r = shown(g, f.key);
      return r ? matrixCell(r, lang) : '';
    }),
    ...(withNotes ? [{ text: noteOf(g).map((n) => (n.text ? pick(n.text, lang) : '')).join(' · '), flag: noteOf(g).some((n) => n.tone === 'flag') } as WidgetCell] : []),
  ]);
  // column widths follow what the column holds (its longest text, kept between a narrow and a wide column)
  const weight = (ci: number) => Math.min(26, Math.max(7, head[ci].length, ...rows.map((r) => textOf(r[ci]).length)));
  return { head, rows, colW: head.map((_, ci) => weight(ci)) };
}

/**
 * Slides for a list of groups kept as a compact matrix (a row per tooth, see {@link groupMatrix}): the fields outside the list as
 * their own table first, when there are any. A long list continues on further slides by height (see tablePaging.ts).
 */
export function matrixPages(schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext): WidgetPage[] {
  const rep = repeatOf(schema);
  if (!rep) return [];
  const reading = interpret(schema, data, rc);
  const pages: WidgetPage[] = [];
  const plain = readingTable(schema.sections.flatMap((s) => [...s.fields]).filter((f) => f.kind !== 'repeat'), reading, lang, reading.notes);
  if (plain.rows.length) pages.push({ table: plain });
  const matrix = groupMatrix(rep, reading.groups[rep.key] ?? [], lang);
  if (matrix) pages.push({ suffix: plain.rows.length ? pick(rep.label, lang) : undefined, table: matrix });
  return pages;
}

