/** Shared helpers for the connected-flow tests: a case in the editor store, tooth charts from a short map, and a tool write that goes the way the Clinical step writes. */
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '@/features/cases/repo';
import { writeToolOnDraft } from './sync';
import { useKeyTaught } from './keyTaught';

/** A tooth chart from `{ '16': ['caries.deep'], ... }`. */
export const chartOf = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => ({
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
