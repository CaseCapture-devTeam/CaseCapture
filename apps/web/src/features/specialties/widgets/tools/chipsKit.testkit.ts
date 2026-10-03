/** Test helpers shared by the tool tests of the paediatric, cosmetic, oral medicine, TMD and sleep records. Never imported by app code. */
import { expect } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, suggestions, toTable, type FieldResult, type GroupReading, type Lang, type WidgetSchema } from '../schema';
import { placementOf } from '../suggest';

/** The reading of one top-level field. */
export const readField = (schema: WidgetSchema, data: unknown, key: string): FieldResult => interpret(schema, data).fields[key];

/** The readings of the groups of a repeat. */
export const readGroups = (schema: WidgetSchema, data: unknown, repeat: string): GroupReading[] => interpret(schema, data).groups[repeat] ?? [];

/** Every chip the data suggests has a place in the specialty AND its text is one of the specialty's own presets. Returns the problems found. */
export function chipProblems(schema: WidgetSchema, data: unknown, specialtyId: string, allowNew: readonly string[] = []): string[] {
  const sp = getSpecialty(specialtyId);
  const c = blankCase(sp);
  const planPresets = new Map(sp.plan.map((r) => [r.label.toLowerCase(), r.presets]));
  const problemPresets = new Map(sp.problem.map((col) => [col.label.toLowerCase(), col.presets]));
  const bad: string[] = [];
  for (const x of suggestions(schema, data, specialtyId)) {
    if (x.target === 'findings') {
      if (!sp.findings.includes(x.text) && !allowNew.includes(x.text)) bad.push(`not a finding preset: ${x.text}`);
      continue;
    }
    if (!placementOf(c, sp, x)) bad.push(`no place: ${x.id}`);
    const presets = (x.target === 'plan' ? planPresets : problemPresets).get(x.hint[0].toLowerCase()) ?? [];
    if (!presets.includes(x.text) && !allowNew.includes(x.text)) bad.push(`not a preset: ${x.hint[0]}: ${x.text}`);
  }
  return bad;
}

export const chipTexts = (schema: WidgetSchema, data: unknown, specialtyId?: string): string[] => suggestions(schema, data, specialtyId).map((x) => `${x.target}: ${x.text}`);

/** The slide tables of a case in both languages, as plain text per page, so a test can look for a line. */
export function tableText(schema: WidgetSchema, data: unknown, lang: Lang): string {
  const t = toTable(schema, data, lang);
  return JSON.stringify(t.rows);
}

export function expectBothLanguages(schema: WidgetSchema, data: unknown): void {
  for (const lang of ['en', 'ar'] as const) {
    const t = toTable(schema, data, lang);
    expect(t.rows.length, lang).toBeGreaterThan(0);
    expect(JSON.stringify(t.rows), lang).not.toMatch(/undefined|NaN/);
  }
}
