/**
 * What a clinical tool IS: one object per tool, kept in its own file under `tools/` (see README.md in this folder).
 * Nothing here knows the other tools or the registry, so a tool file can be written, tested and merged on its own.
 */
import type { ComponentType } from 'react';
import type { CaseRecord } from '@/domain/types';
import type { DeckContext } from '@/features/export/context';
import type { InputType, ReadContext } from './context';
import type { NormRow } from './normsKit';
import { isFilled, staleProposals, toTable, type L10n, type StaleProposal, type Lang, type Suggested, type WidgetCell, type WidgetSchema } from './schema';
import type { PrintedChart } from './teeth/printSvg';

export type { WidgetCell } from './schema';

/** What the Clinical step hands to a tool's form. */
export interface WidgetEditorProps<T = unknown> {
  value: T | undefined;
  onChange: (v: T) => void;
  specialty: string;
}

export interface WidgetTable {
  /** Made by `readingTable`: rows are [name, value, (norm), interpretation] with reading cells that carry their tone and status (see `WidgetCell`). */
  readings?: true;
  head: string[];
  rows: WidgetCell[][];
  colW?: number[];
}

/** One slide (and one card of the web page) of a widget: a table, optionally under a picture and above a short note. */
export interface WidgetPage {
  /** Added to the widget's slide title ("Tooth 36", "Upper arch"). */
  suffix?: string;
  table: WidgetTable;
  /** Keys of `DeckContext.widgetImages` / `widgetCharts` drawn above the table (the first one is used). */
  images?: string[];
  /** A line or two under the table (the tooth-level facts of a canal record). */
  note?: string;
  /** Not worth a slide without its picture: dropped when the pictures were made and this one is missing. */
  needsImage?: boolean;
}

export type { StaleProposal } from './schema';

/** The slice of the export context a tool needs, plus the reading context (patient, other tools) when the caller has one. */
export type WidgetExportContext = Pick<DeckContext, 'c'> & { rc?: ReadContext };

/** A specialty clinical widget (tooth chart, ceph table…): how it is named, tabulated and drawn for the exports. */
export interface WidgetDef {
  id: string;
  name: L10n;
  slideTitle: L10n;
  /** Has the dentist entered anything? (Decides the Clinical step's progress and the first-use usage event.) */
  isFilled: (data: unknown) => boolean;
  /** Turn the widget's stored data into one table (the whole widget, in the language of the export). */
  toTable?: (data: unknown, ctx: WidgetExportContext) => WidgetTable;
  /** The widget as separate slides when one table is not enough (a slide per tooth, per site, per arch). Default: one page. */
  pages?: (data: unknown, ctx: WidgetExportContext) => WidgetPage[];
  /** A picture for the slide and the web page (print-safe SVG), when the widget has one. */
  image?: (data: unknown, lang: Lang, c: Pick<CaseRecord, 'widgets' | 'specialty'>) => PrintedChart | null;
  /** Several pictures, keyed `id:part` (the periodontal chart has one per arch). */
  images?: (data: unknown, lang: Lang, c: Pick<CaseRecord, 'widgets' | 'specialty'>) => Record<string, PrintedChart>;
}

export const langOf = (ctx: Pick<DeckContext, 'c'>): Lang => (ctx.c.output?.lang === 'ar' ? 'ar' : 'en');

/** A value this tool hands to other tools (for their typed inputs). A schema tool hands over all its fields without listing them. */
export interface ProvidedValue {
  type: InputType;
  label: L10n;
  read: (data: unknown) => unknown;
}

/** The tool's part of the owner's review document `docs/clinical-norms.md`. */
export interface ToolNorms {
  /** Heading in the document: "Cephalometric analysis (`ceph`)". */
  title: string;
  /** Where the tool sits in the document and its table of questions (lower first). Default: after the ones that set it. */
  order?: number;
  rows: readonly NormRow[];
  /** Questions the owner is asked to confirm first. */
  confirm?: readonly { item: string; question: string }[];
  /** Review notes by `key` or `toolId.key`. */
  notes?: Readonly<Record<string, string>>;
  /** A line printed once near the top of the document, before the questions (the standard the tool's norms follow). */
  intro?: string;
}

export interface ClinicalTool {
  /** Stable id: the key in `case.widgets`, the entry in the specialty's `widgets` list and in the catalogue. Never rename. */
  id: string;
  /** Slides, tables, pictures: how the tool is named and exported. */
  def: WidgetDef;
  /** Tools that run on the schema engine carry their declaration. Custom tools (tooth chart, periodontal chart) leave it out. */
  schema?: WidgetSchema;
  /** Where the form lives: left out = the Clinical records step; `'plan'` = inside the Treatment plan step (the Clinical step skips it). Mirrors `step` in the shared catalogue (a test keeps them equal). */
  placement?: 'plan';
  /** The form, loaded on demand so the engine's UI is not part of the main bundle. */
  editor: () => Promise<{ default: ComponentType<WidgetEditorProps<unknown>> }>;
  /** Values other tools may read (custom tools only; a schema tool offers every one of its fields). */
  provides?: Readonly<Record<string, ProvidedValue>>;
  norms?: ToolNorms;
  /** Confirmed suggestions that no longer match what the app suggests (a Kennedy class accepted before the tooth chart changed). A schema tool gets this from its proposals. */
  stale?: (data: unknown, ctx: WidgetExportContext) => StaleProposal[];
  /**
   * The chips a custom tool (one without a schema) proposes for the key findings and the problem list, read from its data. A schema tool needs none: its
   * proposals come from its declaration. The connected case flow writes them for the dentist (see features/cases/cycle).
   */
  suggest?: (data: unknown, ctx: { c: Pick<CaseRecord, 'widgets'>; rc: ReadContext; specialty: string }) => Suggested[];
  /** A schema tool can be made again over another schema (a template's settings applied): same slides, same norms text, same form. */
  rebuild?: (schema: WidgetSchema) => ClinicalTool;
}

/** The form of a schema tool: the generic schema editor with this tool's declaration bound in. */
export const schemaEditorLoader = (schema: WidgetSchema): ClinicalTool['editor'] => () => import('./SchemaWidgetEditor').then((m) => ({ default: m.schemaEditor(schema) }));

export interface SchemaToolOptions {
  schema: WidgetSchema;
  norms?: ToolNorms;
  /** Separate slides when one table is not enough (a slide per site, per tooth). */
  pages?: (schema: WidgetSchema, data: unknown, lang: Lang, rc?: ReadContext) => WidgetPage[];
  /** A different form (the ceph form adds a "read from tracing" action to the schema form). */
  editor?: ClinicalTool['editor'];
}

/** A tool that runs on the schema engine: the table, the slides and the form all come from its declaration. */
export function schemaTool({ schema, norms, pages, editor }: SchemaToolOptions): ClinicalTool {
  const def: WidgetDef = {
    id: schema.id,
    name: schema.title,
    slideTitle: schema.slideTitle,
    isFilled: (data) => isFilled(schema, data),
    // A slide (and web card) exists only once the dentist has entered something here. Values the tool works out from other records (a
    // DMFT from the tooth chart, a complexity total from the ortho analysis) never make one by themselves: an old case whose only data
    // is a tooth chart would otherwise print a risk or score nobody chose to record.
    toTable: (data, ctx) => (isFilled(schema, data) ? toTable(schema, data, langOf(ctx), ctx.rc) : { head: [], rows: [] }),
    ...(pages ? { pages: (data, ctx) => (isFilled(schema, data) ? pages(schema, data, langOf(ctx), ctx.rc) : []) } : {}),
  };
  const tool: ClinicalTool = { id: schema.id, def, schema, editor: editor ?? schemaEditorLoader(schema), norms, stale: (data, ctx) => staleProposals(schema, data, ctx.rc) };
  // The rebuilt tool keeps the original's form: the generic form looks up the template's effective schema itself.
  tool.rebuild = (next) => ({ ...schemaTool({ schema: next, norms, pages, editor: tool.editor }), rebuild: tool.rebuild });
  return tool;
}

