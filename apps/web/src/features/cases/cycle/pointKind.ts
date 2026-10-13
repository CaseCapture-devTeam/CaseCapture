/**
 * Is a diagnosis point a FINDING (a normal or neutral state: "Straight profile", "Class I skeletal") or a PROBLEM (something that waits for a treatment)?
 * The app decides, the dentist's one tap flips it (the flip is stored by pointKinds.ts; the app's own guess never is). Pure: no React, no storage.
 *
 * The guess, in this order:
 *  1. a clinical tool's item whose reading was NORMAL is a finding (`DiagnosisItem.neutral`: every reading that offers it was a normal option or a normal band);
 *  2. a typed or preset chip whose words are in its column's NEUTRAL list (`Specialty.problem[i].neutral`, written by the owner in the console or by the dentist in his
 *     own template) is a finding;
 *  3. a tooth-chart item is a problem (it waits for a treatment; a flipped one stops waiting);
 *  4. everything else is a problem, as it always was.
 */
import type { Specialty } from '@/features/specialties/catalog';
import { chipKey } from '@/lib/chipAlias';
import type { DiagnosisPoint } from '../diagnosisPoints';
import type { DiagnosisItem } from './autoDiagnosis';

export type PointKind = 'finding' | 'problem';
/** `you`: the dentist flipped it. `app`: the app's own guess. */
export type KindBy = 'you' | 'app';

/** The words of the specialty's problem columns that name a normal state (alias-aware, lower case). With a column name only that column's words, else every column's. */
export function neutralWords(sp: Pick<Specialty, 'problem'>, column?: string): Set<string> {
  const out = new Set<string>();
  const col = column?.trim().toLowerCase();
  for (const c of sp.problem) {
    if (col && c.label.trim().toLowerCase() !== col) continue;
    for (const w of c.neutral ?? []) out.add(chipKey(w));
  }
  return out;
}

export interface KindContext {
  /** The records' item behind the point (an `i:` point), when there is one. */
  item?: Pick<DiagnosisItem, 'kind' | 'neutral'>;
  /** The specialty (for the neutral lists of its problem columns). */
  sp: Pick<Specialty, 'problem'>;
}

/** The app's own guess for a point (never stored). */
export function defaultKind(point: Pick<DiagnosisPoint, 'key' | 'text' | 'column'>, ctx: KindContext): PointKind {
  if (point.key.startsWith('i:')) {
    // a tooth-chart item is a problem; a tool's item is a finding only when every reading behind it was a normal one
    return ctx.item?.kind === 'tool' && ctx.item.neutral ? 'finding' : 'problem';
  }
  // typed or preset words: in the neutral list of the column they sit in (a key finding no column says: in any column's list)
  return neutralWords(ctx.sp, point.column).has(chipKey(point.text)) ? 'finding' : 'problem';
}
