/**
 * Where a suggested chip goes in the case, and putting it there. The widget engine only says WHAT to suggest (a target kind and
 * the specialty's own column / row wording); this file finds the matching problem column or plan row of THIS specialty and case.
 * A suggestion whose column or row does not exist in the specialty is simply not offered.
 *
 * A chip names the STANDARD specialty's column or row. A dentist's template may rename it (into Arabic, say), move it or drop it, so it
 * is found by what stays: a problem column by its SLOT (the standard column's position, which a template keeps for the column for good;
 * the template column with that slot is the one the dentist sees), a plan row by its stable KEY (the name it first had, `matchPlanRow`).
 * Only when the standard specialty has no such column or row (a specialty of the dentist's own) is the chip's wording matched against
 * the labels. The chip is addressed by the slot, exactly as the case editor and the exports do (`slotKey`), and learned under it.
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { useEditor } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { planLearnKeys } from '@/features/cases/editor/planKeys';
import { useContent } from '@/features/content/store';
import { standardSpecialty } from '@/features/content/merge';
import { matchPlanRow, slotKey, slotOf } from '@/features/templates/identity';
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
  /** Plan chips only: there is no matching row, so the chip goes into a NEW row named `where` (`index` is -1). Only the planned-treatment chart offers this. */
  newRow?: boolean;
}

const lower = (s: string) => s.trim().toLowerCase();

/**
 * Where a suggestion goes in this case. `standard` is the standard version of the specialty (the owner's published content, else the
 * built-in one); it is looked up when left out.
 */
export function placementOf(c: CaseRecord, sp: Specialty, s: Suggested, standard?: Specialty): Placement | null {
  if (s.target === 'findings') {
    return { kind: 'findings', field: `${sp.id}|findings`, presets: sp.findings, index: 0, slot: '', where: '', present: (c.findings ?? []).some((f) => eqi(f.text, s.text)) };
  }
  const hints = s.hint.map(lower);
  if (s.target === 'problem') {
    const std = standard ?? standardSpecialty(sp.id, useContent.getState().doc);
    // the standard column the chip is meant for, and the column of this specialty that keeps its slot (renamed or moved: still the same column)
    const stdIndex = std ? std.problem.findIndex((col) => col.label.trim() && hints.includes(lower(col.label))) : -1;
    const stdSlot = stdIndex >= 0 && std ? slotOf(std.problem[stdIndex], stdIndex) : undefined;
    let index = stdSlot === undefined ? -1 : sp.problem.findIndex((col, i) => slotOf(col, i) === stdSlot);
    if (index < 0) index = sp.problem.findIndex((col) => col.label.trim() && hints.includes(lower(col.label)));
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
  // the plan row of this specialty the chip is meant for (found by the name it first had), and the names the case may hold it under
  const names = new Set(hints);
  for (const h of s.hint) {
    const mine = matchPlanRow(sp.plan, h);
    if (mine) names.add(lower(mine.label));
  }
  const index = (c.plan ?? []).findIndex((r) => {
    if (names.has(lower(r.label))) return true;
    const mine = matchPlanRow(sp.plan, r.label);
    return !!mine && names.has(lower(mine.key ?? mine.label));
  });
  if (index < 0) return null;
  const row = c.plan[index];
  const match = matchPlanRow(sp.plan, row.label);
  const keys = planLearnKeys(sp.id, sp.plan, row, index);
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

/**
 * Take the chip out of the case where it sits, on the editor's draft `d` (no editor update of its own, so a caller can add more to
 * the same update). The inverse of `applySuggestion`, matched the same way (case-insensitive). Returns whether anything was removed.
 */
export function removeFromDraft(d: CaseRecord, p: Placement, s: Pick<Suggested, 'text'>): boolean {
  if (p.kind === 'findings') {
    const next = (d.findings ?? []).filter((f) => !eqi(f.text, s.text));
    if (next.length === (d.findings ?? []).length) return false;
    d.findings = next;
    return true;
  }
  if (p.kind === 'problem') {
    const list = d.problem[p.slot] ?? [];
    const next = list.filter((t) => !eqi(t.text, s.text));
    if (next.length === list.length) return false;
    d.problem[p.slot] = next;
    return true;
  }
  const row = d.plan[p.index];
  if (!row) return false;
  const next = row.values.filter((v) => !eqi(v, s.text));
  if (next.length === row.values.length) return false;
  row.values = next;
  return true;
}

/** Remove the chip from the case in ONE editor update (one undo step, saved with the usual autosave). Returns false if it was not there. */
export function removeSuggestion(p: Placement, s: Pick<Suggested, 'text'>): boolean {
  let removed = false;
  useEditor.getState().update((d) => {
    removed = removeFromDraft(d, p, s);
  });
  return removed;
}
