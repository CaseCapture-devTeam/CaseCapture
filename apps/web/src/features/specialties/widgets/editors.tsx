import type { ComponentType } from 'react';

export interface WidgetEditorProps<T = unknown> {
  value: T | undefined;
  onChange: (v: T) => void;
  specialty: string;
}

/** Editors for clinical widgets, keyed by widget id (filled in by the widgets module). */
export const WIDGET_EDITORS: Record<string, ComponentType<WidgetEditorProps<never>>> = {};
