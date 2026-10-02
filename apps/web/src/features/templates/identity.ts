import type { Column } from '@/features/specialties/catalog';
import { eqi } from '@/lib/text';

/**
 * How a case finds "its" column or plan row after the dentist changed the specialty.
 *
 *  - Problem-list columns and treatment phases are stored in a case under the column's SLOT ("0", "1" ...). The standard
 *    content has no slot field: the slot is the position. A template gives every column a fixed `slot`, so moving, renaming
 *    or removing columns never shifts what is already saved: a removed column's text stays in the case (just not shown),
 *    and a column that moves keeps its text. Learned suggestions use the same slot (`ortho|problem.2`).
 *  - Plan rows are stored in the case with their own label and values, so nothing can be lost. A row's `key` is the name it
 *    had when it was first customised: a case row called "Appliance" still finds the renamed row "Device" (and its
 *    suggestions), and learned suggestions stay under "plan.appliance".
 */

export const slotOf = (col: Pick<Column, 'slot'>, index: number): number => col.slot ?? index;
export const slotKey = (col: Pick<Column, 'slot'>, index: number): string => String(slotOf(col, index));

/** The plan row a case row belongs to: the same label first, then a row that used to be called that. */
export function matchPlanRow<R extends { label: string; key?: string }>(rows: readonly R[], label: string): R | undefined {
  return rows.find((r) => eqi(r.label, label)) ?? rows.find((r) => r.key !== undefined && eqi(r.key, label));
}

/** The name learned suggestions of a plan row are kept under (what it was first called, even after a rename). */
export const planStableKey = (rows: readonly { label: string; key?: string }[], label: string): string => matchPlanRow(rows, label)?.key ?? label;
