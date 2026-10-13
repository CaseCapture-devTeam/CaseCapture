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
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { chipKey } from '@/lib/chipAlias';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { parsePointKinds } from '../pointKinds';
import { pointKeyOfChip } from '../pointPhotos';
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

/** What a screen needs to know to decide a point's kind. */
export interface KindPoint {
  key: string;
  text: string;
  /** The problem-list column (its label) the point's chip sits in. */
  column?: string;
  /** The records' item behind the point, when it has one. */
  item?: Pick<DiagnosisItem, 'kind' | 'neutral'>;
}

/** One way of deciding the kind of every point. The editor's is `kindResolver`; the team page has no flips of its own and reads the lead's result (`wordsKindResolver`). */
export type KindOf = (p: KindPoint) => { kind: PointKind; by: KindBy };

/** The case's own way: the dentist's flip when there is one, else the app's guess. */
export function kindResolver(c: Pick<CaseRecord, 'pointKinds'>, sp: Pick<Specialty, 'problem'>): KindOf {
  const flips = parsePointKinds(c.pointKinds)?.k ?? {};
  return (p) => {
    // the choice is made for a point; one made for the same WORDS counts too (a shared copy knows the lead's result by words only, see team/body.ts)
    const chosen = flips[p.key] ?? flips[pointKeyOfChip(p.text)];
    if (chosen) return { kind: chosen === 'f' ? 'finding' : 'problem', by: 'you' };
    return { kind: defaultKind(p, { sp, ...(p.item ? { item: p.item } : {}) }), by: 'app' };
  };
}

/**
 * The lead's result, read by words (the shared copy carries only the words of the findings, `findingWords`): a point is a finding when its words are in the list, else a problem.
 * Without the list (a shared copy from an older app) every point is a problem, as that app shows it.
 */
export function wordsKindResolver(findingWords: readonly string[] | undefined): KindOf {
  const set = new Set((findingWords ?? []).map(chipKey));
  return (p) => ({ kind: set.has(chipKey(p.text)) ? 'finding' : 'problem', by: 'app' });
}
