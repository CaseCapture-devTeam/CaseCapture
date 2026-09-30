import { planField } from '@/features/learning/engine';
import { eqi } from '@/lib/text';

/**
 * Which learning field a treatment-plan row records its chips under.
 *
 * The key must not change while the dentist is typing a new row name, so a row that started as (or matches) a preset
 * row keeps that preset's label. Only rows that never matched a preset are keyed by what they are called (or by their
 * position while the name is still empty). Values learned under the old label-only key stay readable through `alsoFields`.
 */
export function planLearnKeys(
  specialtyId: string,
  presetLabels: readonly string[],
  row: { label: string },
  index: number,
  /** The preset this row matched earlier in the session, if it has since been renamed. */
  rememberedPreset?: string,
): { field: string; alsoFields: string[]; matchedPreset?: string } {
  const matched = presetLabels.find((p) => eqi(p, row.label));
  const stable = matched ?? rememberedPreset ?? (row.label.trim() || `row-${index}`);
  const field = planField(specialtyId, stable);
  const legacy = planField(specialtyId, row.label.trim() || `row-${index}`);
  return { field, alsoFields: legacy === field ? [] : [legacy], matchedPreset: matched };
}
