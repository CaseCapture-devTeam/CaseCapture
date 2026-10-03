/**
 * Where a suggested chip goes in the case, and putting it there. The widget engine only says WHAT to suggest (a target kind and
 * the specialty's own column / row wording); this file finds the matching problem column or plan row of THIS specialty and case.
 * A suggestion whose column or row does not exist in the specialty is simply not offered.
 *
 * A problem column is found by its LABEL (like everything else here) and then addressed by its SLOT, exactly as the case editor and the
 * exports do (`slotKey`): on a dentist's template with moved or removed columns the position and the slot differ, and the chip must
 * land in the column the dentist sees, and be learned under that column's slot.
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useEditor } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { planLearnKeys } from '@/features/cases/editor/planKeys';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import type { Suggested } from './schema';

export interface Placement {
  kind: Suggested['target'];
  /** Learning field the chip is recorded under, the same one the case editor's chip box uses. */
  field: string;
  /** Presets of that field (for the learning engine). */
  presets: readonly string[];
  /** Position of the problem column in the specialty / of the plan row in the case. */
  index: number;
  /** Problem columns only: the key the column's chips are stored under in the case (`case.problem[slot]`), the same one the editor uses. */
  slot: string;
  /** The column or row name, for wording ("Problem list · Skeletal"). */
  where: string;
  /** Already in the case: the chip shows as added and cannot be added twice. */
  present: boolean;
}

const lower = (s: string) => s.trim().toLowerCase();

export function placementOf(c: CaseRecord, sp: Specialty, s: Suggested): Placement | null {
  if (s.target === 'findings') {
    return { kind: 'findings', field: `${sp.id}|findings`, presets: sp.findings, index: 0, slot: '', where: '', present: (c.findings ?? []).some((f) => eqi(f.text, s.text)) };
  }
  const hints = s.hint.map(lower);
  if (s.target === 'problem') {
    const index = sp.problem.findIndex((col) => col.label.trim() && hints.includes(lower(col.label)));
    if (index < 0) return null;
    const col = sp.problem[index];
    const slot = slotKey(col, index);
    return {
      kind: 'problem',
      field: `${sp.id}|problem.${slot}`,
      presets: col.presets,
      index,
      slot,
      where: col.label,
      present: ((c.problem ?? {})[slot] ?? []).some((t) => eqi(t.text, s.text)),
    };
  }
  const index = (c.plan ?? []).findIndex((r) => hints.includes(lower(r.label)));
  if (index < 0) return null;
  const row = c.plan[index];
  const match = sp.plan.find((r) => eqi(r.label, row.label));
  const keys = planLearnKeys(sp.id, sp.plan.map((r) => r.label), row, index);
  return { kind: 'plan', field: keys.field, presets: match?.presets ?? [], index, slot: '', where: row.label, present: row.values.some((v) => eqi(v, s.text)) };
}

/** Add the chip to the case in ONE editor update (one undo step, saved with the usual autosave). Returns false if it was already there. */
export function applySuggestion(p: Placement, s: Suggested): boolean {
  if (p.present) return false;
  let added = false;
  useEditor.getState().update((d) => {
    if (p.kind === 'findings') {
      if (d.findings.some((f) => eqi(f.text, s.text))) return;
      d.findings = [...d.findings, { text: s.text, flag: s.flag }];
      added = true;
    } else if (p.kind === 'problem') {
      const key = p.slot;
      const list = d.problem[key] ?? [];
      if (list.some((t) => eqi(t.text, s.text))) return;
      d.problem[key] = [...list, { text: s.text, hl: false }];
      added = true;
    } else {
      const row = d.plan[p.index];
      if (!row || row.values.some((v) => eqi(v, s.text))) return;
      row.values = [...row.values, s.text];
      added = true;
    }
  });
  // The same preference engine the chip boxes use, so an accepted suggestion floats up next time.
  if (added) useLearning.getState().use(p.field, s.text, p.presets);
  return added;
}
