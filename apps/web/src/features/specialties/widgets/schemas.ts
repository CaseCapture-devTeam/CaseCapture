/** The declared widgets that run on the schema engine. Their numbers and wording live in `norms.ts`. */
import { both, type WidgetSchema } from './schema';
import { CEPH_SECTIONS, CEPH_STANDARD, ORTHO_SECTIONS } from './norms';

export const CEPH_SCHEMA: WidgetSchema = {
  id: 'ceph',
  version: 1,
  title: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  slideTitle: both('Cephalometric analysis', 'التحليل السيفالومتري'),
  standard: CEPH_STANDARD,
  sections: CEPH_SECTIONS,
};

export const ORTHO_SCHEMA: WidgetSchema = {
  id: 'orthoAnalysis',
  version: 1,
  title: both('Orthodontic analysis', 'تحليل التقويم'),
  slideTitle: both('Orthodontic analysis', 'تحليل التقويم'),
  sections: ORTHO_SECTIONS,
};

export const WIDGET_SCHEMAS: Record<string, WidgetSchema> = {
  ceph: CEPH_SCHEMA,
  orthoAnalysis: ORTHO_SCHEMA,
};
