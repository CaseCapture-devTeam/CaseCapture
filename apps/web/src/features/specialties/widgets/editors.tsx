import { lazy, type ComponentType } from 'react';
import { TOOL_IDS, ensureTools, toolOf } from './registry';
import type { WidgetEditorProps } from './tool';

export type { WidgetEditorProps } from './tool';

type Editor = ComponentType<WidgetEditorProps<unknown>>;

/** Forms that have been loaded: rendered straight away, no waiting. */
const loaded = new Map<string, Editor>();
const waiting = new Map<string, Editor>();

/**
 * The form of a clinical tool, loaded on demand (the first time a case with that tool opens its Clinical step), so none of the
 * forms is part of the main bundle. `undefined` for an id the app does not know: the Clinical step ignores such ids.
 * Render it inside a `<Suspense>`.
 *
 * The component handed out for an id never changes afterwards: a form that started as the on-demand one stays that one once its code has
 * arrived. Swapping it for the loaded form on a later render would be a different component to React, which would throw the form away and
 * build it again (closing an open tooth picker and losing what was being typed) on the first change after a case opens.
 */
export function widgetEditor(id: string): Editor | undefined {
  const handedOut = waiting.get(id);
  if (handedOut) return handedOut;
  const done = loaded.get(id);
  if (done) return done;
  const tool = toolOf(id);
  if (!tool) return undefined;
  let editor = waiting.get(id);
  if (!editor) {
    editor = lazy(() =>
      tool.editor().then((m) => {
        loaded.set(id, m.default);
        return m;
      }),
    );
    waiting.set(id, editor);
  }
  return editor;
}

/** Load forms ahead of time (the given tool ids, or all). Used to warm the Clinical step and by tests that render a form straight away. */
export async function preloadEditors(ids: readonly string[] = TOOL_IDS): Promise<void> {
  await ensureTools(ids);
  await Promise.all(
    ids.map(async (id) => {
      const tool = toolOf(id);
      if (tool && !loaded.has(id)) loaded.set(id, (await tool.editor()).default);
    }),
  );
}

/** Does the app have a form for this tool id? */
export const hasWidgetEditor = (id: string): boolean => TOOL_IDS.includes(id);
