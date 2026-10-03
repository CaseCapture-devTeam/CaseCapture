/** The declared tools that run on the schema engine, by id. Each declaration lives in `tools/<id>.tool.ts`. */
import { TOOLS } from './registry';
import type { WidgetSchema } from './schema';

export const WIDGET_SCHEMAS: Record<string, WidgetSchema> = Object.assign(
  Object.create(null) as Record<string, WidgetSchema>,
  Object.fromEntries(TOOLS.flatMap((t) => (t.schema ? [[t.id, t.schema] as const] : []))),
);

// The ones the code and tests name directly.
export { CEPH_SCHEMA } from './tools/ceph.tool';
export { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
export { IMPLANT_SCHEMA } from './tools/implantSite.tool';
export { CANALS_SCHEMA } from './tools/canals.tool';
