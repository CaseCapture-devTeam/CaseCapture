/** The declared tools that run on the schema engine, by id (the registry fills it as tools load). Each declaration lives in `tools/<id>.tool.ts`. */
import { WIDGET_SCHEMAS } from './registry';

export { WIDGET_SCHEMAS };

// The ones the code and tests name directly.
export { CEPH_SCHEMA } from './tools/ceph.tool';
export { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
export { IMPLANT_SCHEMA } from './tools/implantSite.tool';
export { CANALS_SCHEMA } from './tools/canals.tool';
