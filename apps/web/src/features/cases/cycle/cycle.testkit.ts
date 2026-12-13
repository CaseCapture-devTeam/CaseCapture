/** Shared helpers for the connected-flow tests: a case in the editor store, tooth charts from a short map, and a tool write that goes the way the Clinical step writes. */
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { writeToolOnDraft } from './sync';
import { useKeyTaught } from './keyTaught';

/**
 * A tooth chart from `{ '16': ['caries.deep'], ... }`, written the way the pop-up writes it: the teeth that hold the same option were CHOSEN TOGETHER (one row of the diagnosis for each option,
 * "Caries · deep: 16, 26"). `extra` may give `_groups` of its own; `chartPerTooth` is the chart of an older case (no groups: one row for each tooth).
 */
export const chartOf = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => {
  const byOption: Record<string, string[]> = {};
  for (const [f, status] of Object.entries(teeth)) for (const o of status) (byOption[o] ??= []).push(f);
  const groups = Object.fromEntries(Object.entries(byOption).filter(([, list]) => list.length > 1).map(([o, list]) => [o, [list]]));
  return { ...chartPerTooth(teeth), ...(Object.keys(groups).length ? { _groups: groups } : {}), ...extra };
};

/** The tooth chart of an older case or a colleague's edit: no groups, so an option on several teeth is read one row for each tooth (unless the teeth are a whole mouth, an arch or a quarter). */
export const chartPerTooth = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => ({
  formatVersion: 1,
  system: 'FDI',
  dentition: 'permanent',
  teeth: Object.fromEntries(Object.entries(teeth).map(([f, status]) => [f, { status }])),
  ...extra,
});

/** A plan chart from `{ '16': ['crown'], ... }`. */
export const planOf = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => ({
  formatVersion: 1,
  teeth: Object.fromEntries(Object.entries(teeth).map(([f, plan]) => [f, { plan }])),
  ...extra,
});

/** Put a fresh case of this specialty into the editor store (nothing opened from the database). */
export function openCase(specialty = 'prostho', patch: Partial<CaseRecord> = {}): CaseRecord {
  const c = { ...blankCase(getSpecialty(specialty)), ...patch };
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  useKeyTaught.setState({ taught: {}, loaded: true });
  return c;
}

export const current = (): CaseRecord => useEditor.getState().c!;

/** Write a tool's data the way the Clinical step does (one editor update, the diagnosis synced inside it). */
export function writeTool(toolId: string, data: unknown, cycle = true, coalesce?: string): void {
  useEditor.getState().update((d) => writeToolOnDraft(d, toolId, data, cycle), coalesce);
}

/** The text of every chip in the problem list, by column slot. */
export const problemTexts = (c: CaseRecord): Record<string, string[]> =>
  Object.fromEntries(Object.entries(c.problem).filter(([, v]) => v.length).map(([slot, v]) => [slot, v.map((t) => t.text)]));
export const findingTexts = (c: CaseRecord): string[] => c.findings.map((f) => f.text);

export { setCycle } from '@/test/cycleSwitch';

/**
 * A plan chart where every treatment answers the problems recorded on its teeth, as if the dentist had chosen each one from its problem's row (the `_for` links). For tests that are
 * about steps, stages and reasons and plan a treatment the usual choices of a finding would not name (a crown for a deep caries): without links it would only be OFFERED.
 */
export function planAnswering(teeth: Record<string, string[]>, charts: unknown = current().widgets?.teeth): ReturnType<typeof planOf> {
  const found = ((charts ?? {}) as { teeth?: Record<string, { status?: string[] }> }).teeth ?? {};
  const links: Record<string, string[]> = {};
  for (const [fdi, plan] of Object.entries(teeth)) for (const finding of found[fdi]?.status ?? []) links[finding] = [...new Set([...(links[finding] ?? []), ...plan])];
  return planOf(teeth, Object.keys(links).length ? { _for: links } : {});
}
