/**
 * What a clinical tool IS: one object per tool, kept in its own file under `tools/` (see README.md in this folder).
 * Nothing here knows the other tools or the registry, so a tool file can be written, tested and merged on its own.
 */



import type { ReadContext } from './context';

import { isFilled, staleProposals, toTable, type Lang, type WidgetSchema } from './schema';

import { langOf } from './widgetTypes';
import type { ClinicalTool, ToolNorms, WidgetDef, WidgetPage } from './widgetTypes';
export type { ClinicalTool, ProvidedValue, ToolNorms, WidgetDef, WidgetEditorProps, WidgetExportContext, WidgetPage, WidgetTable } from './widgetTypes';
export { langOf } from './widgetTypes';

export type { StaleProposal, WidgetCell } from './schema';

/** What the Clinical step hands to a tool's form. */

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

