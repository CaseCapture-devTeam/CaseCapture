/**
 * How each tool is named, tabulated and drawn for the exports. The definitions themselves live in `tools/<id>.tool.ts`; this file
 * only gathers them by id for the export code.
 */
import { TOOLS } from './registry';
import type { WidgetDef } from './tool';

export type { WidgetCell, WidgetDef, WidgetPage, WidgetTable } from './tool';

/** Widget definitions by tool id (no prototype: an unknown or odd id is simply missing). */
export const WIDGET_DEFS: Record<string, WidgetDef> = Object.assign(Object.create(null) as Record<string, WidgetDef>, Object.fromEntries(TOOLS.map((t) => [t.id, t.def])));

/** Does this widget have data worth saving / putting on a slide? Unknown ids and old cases never throw. */
export const widgetHasData = (id: string, data: unknown): boolean => !!WIDGET_DEFS[id]?.isFilled(data);
