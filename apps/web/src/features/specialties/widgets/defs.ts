import type { DeckContext } from '@/features/export/context';

export type WidgetCell = string | { text: string; flag?: boolean };

/** A specialty clinical widget (tooth chart, ceph table, perio chart…). Editors are added in milestone 2. */
export interface WidgetDef {
  id: string;
  name: string;
  slideTitle: string;
  /** Turn the widget's stored data into a table for its slide / web section. */
  toTable?: (data: unknown, ctx: DeckContext) => { head: string[]; rows: WidgetCell[][]; colW?: number[] };
}

export const WIDGET_DEFS: Record<string, WidgetDef> = {};
