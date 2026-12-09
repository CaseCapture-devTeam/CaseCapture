import { isSample } from '@/features/sample/flag';
import { db } from '@/storage/db';
import { eqi } from '@/lib/text';
import type { PlanRowSpec } from '@/features/specialties/catalog';
import { slotKey } from './identity';

/**
 * How many of the dentist's cases hold something under each column, plan row, case type or photo category of a specialty.
 * Used for the gentle warning when a dentist removes one of them: the content stays in those cases (it is only not shown).
 */
export interface TemplateUsage {
  /** Cases of this specialty that are not in the trash. */
  cases: number;
  /** Cases with text in the problem-list column / treatment phase with this slot. */
  problem: Record<string, number>;
  steps: Record<string, number>;
  /** Cases with values in a plan row, by the row's lower-cased name as the case has it. */
  plan: Record<string, number>;
  caseTypes: Record<string, number>;
}

const bump = (m: Record<string, number>, k: string) => {
  m[k] = (m[k] ?? 0) + 1;
};

export async function loadUsage(specialtyId: string): Promise<TemplateUsage> {
  const usage: TemplateUsage = { cases: 0, problem: {}, steps: {}, plan: {}, caseTypes: {} };
  await db.cases
    .where('specialty')
    .equals(specialtyId)
    .filter((c) => !c.deletedAt && !isSample(c))
    .each((c) => {
      usage.cases++;
      for (const [slot, tags] of Object.entries(c.problem)) if (tags.length) bump(usage.problem, slot);
      for (const [slot, tags] of Object.entries(c.steps)) if (tags.length) bump(usage.steps, slot);
      for (const r of c.plan) if (r.values.length && r.label.trim()) bump(usage.plan, r.label.trim().toLowerCase());
      if (c.casetype) bump(usage.caseTypes, c.casetype);
    });
  return usage;
}

/** How many of the dentist's cases hold an answer in each own field of a tool, and in each choice of an own choice field. */
export interface OwnUsage {
  /** Cases with a value in the field, by the field's id. */
  fields: Record<string, number>;
  /** Cases that chose the option, by `fieldId:optionId`. */
  options: Record<string, number>;
}

export async function loadOwnUsage(specialtyId: string, toolId: string): Promise<OwnUsage> {
  const usage: OwnUsage = { fields: {}, options: {} };
  await db.cases
    .where('specialty')
    .equals(specialtyId)
    .filter((c) => !c.deletedAt && !isSample(c))
    .each((c) => {
      const data = (c.widgets ?? {})[toolId];
      if (!data || typeof data !== 'object') return;
      for (const [key, v] of Object.entries(data as Record<string, unknown>)) {
        if (!key.startsWith('cf_') || v === undefined || v === null || v === '') continue;
        bump(usage.fields, key);
        if (typeof v === 'string') bump(usage.options, `${key}:${v}`);
      }
    });
  return usage;
}

/** Photos per category in this specialty's cases (read when the Photos tab opens: it has to look at every photo's row). */
export async function loadPhotoUsage(specialtyId: string): Promise<Record<string, number>> {
  const ids = await db.cases
    .where('specialty')
    .equals(specialtyId)
    .filter((c) => !c.deletedAt && !isSample(c))
    .primaryKeys();
  const out: Record<string, number> = {};
  if (!ids.length) return out;
  await db.photos.where('caseId').anyOf(ids).each((p) => bump(out, p.category));
  return out;
}

export interface RemovedItem {
  name: string;
  /** How many cases (or photos) still hold something under it. */
  count: number;
}

/** Columns the cases still use but the draft no longer has (`names` remembers what each slot was called). */
export function removedColumns(kind: 'problem' | 'steps', cols: readonly { slot?: number }[], usage: TemplateUsage, names: Record<string, string>): RemovedItem[] {
  const present = new Set(cols.map((c, i) => slotKey(c, i)));
  return Object.entries(usage[kind])
    .filter(([slot, n]) => n > 0 && !present.has(slot))
    .map(([slot, count]) => ({ name: names[`${kind}.${slot}`] ?? '', count }))
    .filter((r) => r.name)
    .sort((a, b) => b.count - a.count);
}

/** Plan rows the cases still use but the draft no longer has (by name or by the name the row first had). */
export function removedPlanRows(rows: readonly Pick<PlanRowSpec, 'label' | 'key'>[], usage: TemplateUsage): RemovedItem[] {
  return Object.entries(usage.plan)
    .filter(([label, n]) => n > 0 && !rows.some((r) => eqi(r.label, label) || (r.key !== undefined && eqi(r.key, label))))
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

/** Case types some case uses that the draft no longer lists. */
export function removedCaseTypes(types: readonly string[], usage: TemplateUsage): RemovedItem[] {
  return Object.entries(usage.caseTypes)
    .filter(([name, n]) => n > 0 && !types.some((t) => eqi(t, name)))
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

/** Photo categories (id -> label) that photos still sit in but the draft no longer has. */
export function removedCategories(cats: readonly { id: string }[], photos: Record<string, number>, labels: Record<string, string>): RemovedItem[] {
  const fixed = new Set(['profile', 'steps', 'diagnosis', 'unused']);
  return Object.entries(photos)
    .filter(([id, n]) => n > 0 && !fixed.has(id) && !cats.some((c) => c.id === id))
    .map(([id, count]) => ({ name: labels[id] ?? id, count }))
    .sort((a, b) => b.count - a.count);
}
