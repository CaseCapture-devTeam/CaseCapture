import type { ComponentType } from 'react';
import { CephEditor } from './CephEditor';
import { PerioChart } from './PerioChart';
import { schemaEditor } from './SchemaWidgetEditor';
import { WIDGET_SCHEMAS } from './schemas';
import { ToothChart } from './ToothChart';

export interface WidgetEditorProps<T = unknown> {
  value: T | undefined;
  onChange: (v: T) => void;
  specialty: string;
}

/** Editors for clinical widgets, keyed by widget id. A widget id without an editor here is ignored by the Clinical step. */
export const WIDGET_EDITORS: Record<string, ComponentType<WidgetEditorProps<unknown>>> = {
  teeth: ToothChart,
  ceph: CephEditor,
  orthoAnalysis: schemaEditor(WIDGET_SCHEMAS.orthoAnalysis),
  perioChart: PerioChart,
  implantSite: schemaEditor(WIDGET_SCHEMAS.implantSite),
  canals: schemaEditor(WIDGET_SCHEMAS.canals),
  shade: schemaEditor(WIDGET_SCHEMAS.shade),
  medicalRisk: schemaEditor(WIDGET_SCHEMAS.medicalRisk),
  pedoRisk: schemaEditor(WIDGET_SCHEMAS.pedoRisk),
  smileDesign: schemaEditor(WIDGET_SCHEMAS.smileDesign),
  tmdExam: schemaEditor(WIDGET_SCHEMAS.tmdExam),
  sleepScreen: schemaEditor(WIDGET_SCHEMAS.sleepScreen),
};
