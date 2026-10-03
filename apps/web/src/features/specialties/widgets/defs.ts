/**
 * How each tool is named, tabulated and drawn for the exports. The definitions themselves live in `tools/<id>.tool.ts`; the registry
 * gathers them by id as the tools load (see `registry.ts`: a tool that is not loaded yet is simply missing).
 */
import { WIDGET_DEFS } from './registry';

export type { WidgetCell, WidgetDef, WidgetPage, WidgetTable } from './tool';

/** Widget definitions by tool id (no prototype: an unknown or odd id is simply missing). */
export { WIDGET_DEFS };

/** Does this widget have data worth saving / putting on a slide? Unknown ids and old cases never throw. */
export const widgetHasData = (id: string, data: unknown): boolean => !!WIDGET_DEFS[id]?.isFilled(data);
