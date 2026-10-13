/**
 * The Diagnose chapter's ONE list of problems works on the two stores the files, the patient page and the team body already read, and changes neither of them: a problem is a
 * chip `{ text, hl }` in a column of `case.problem`, and a KEY problem (the star) is a `{ text, flag }` in `case.findings`. Everything here runs on the editor's draft, inside one
 * `useEditor.update`, so one tap is one undo step.
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import type { DiagnosisPoint } from '../diagnosisPoints';
import { setPointKind, writePointKinds } from '../pointKinds';
import type { PointKind } from './pointKind';
import { problemPlacement } from './problemColumn';

/** The column slot of the chip that says these words, or '' (a key finding no chip says). */
export function slotOfText(c: Pick<CaseRecord, 'problem'>, sp: Pick<Specialty, 'problem'>, text: string): string {
  for (const [i, col] of sp.problem.entries()) {
    if (!col.label.trim()) continue;
    const slot = slotKey(col, i);
    if ((c.problem?.[slot] ?? []).some((t) => eqi(t.text, text))) return slot;
  }
  return '';
}

/** Is a problem with these words already in the case (a chip or a key finding)? */
export const hasProblem = (c: Pick<CaseRecord, 'problem' | 'findings'>, text: string): boolean =>
  c.findings.some((f) => eqi(f.text, text)) || Object.values(c.problem ?? {}).some((list) => list.some((t) => eqi(t.text, text)));

/** The slot a typed problem goes to: the column the specialty's hints choose, else the first column that has a name. null: the specialty has no problem column at all. */
function columnFor(c: CaseRecord, sp: Specialty, text: string): string | null {
  const place = problemPlacement(c, sp, '', text);
  if (place) return place.slot;
  const i = sp.problem.findIndex((col) => col.label.trim());
  return i >= 0 ? slotKey(sp.problem[i]!, i) : null;
}

/**
 * Add a problem the dentist typed (or took from the suggestions) to the draft: its chip goes to the column the hints choose, and with `key` it is also a key finding.
 * Words that are already there are not added a second time (a `key` still stars them). Returns false when nothing was added or changed.
 */
export function addProblemOnDraft(d: CaseRecord, sp: Specialty, text: string, key: boolean): boolean {
  const words = text.trim();
  if (!words) return false;
  let changed = false;
  if (!hasProblem(d, words)) {
    const slot = columnFor(d, sp, words);
    if (slot !== null) {
      d.problem = { ...(d.problem ?? {}), [slot]: [...(d.problem?.[slot] ?? []), { text: words, hl: false }] };
      changed = true;
    }
  }
  if (key && !d.findings.some((f) => eqi(f.text, words))) {
    d.findings = [...d.findings, { text: words, flag: false }];
    changed = true;
  }
  // a specialty with no problem column keeps a typed problem as a (plain) key finding, so it is not lost
  if (!changed && !hasProblem(d, words)) {
    d.findings = [...d.findings, { text: words, flag: false }];
    changed = true;
  }
  return changed;
}

/** Change the words of a problem the dentist typed: its chip in every column and its key finding. false when the new words are empty, the same, or already another problem. */
export function renameProblemOnDraft(d: CaseRecord, from: string, to: string): boolean {
  const words = to.trim();
  if (!words || words === from || (!eqi(words, from) && hasProblem(d, words))) return false;
  for (const slot of Object.keys(d.problem ?? {})) {
    const list = d.problem[slot] ?? [];
    if (list.some((t) => eqi(t.text, from))) d.problem[slot] = list.map((t) => (eqi(t.text, from) ? { ...t, text: words } : t));
  }
  d.findings = d.findings.map((f) => (eqi(f.text, from) ? { ...f, text: words } : f));
  return true;
}

/**
 * The dentist's flip of a point between finding and problem, on the draft (one tap = one undo step). It always writes an explicit value, so the choice survives a better
 * guess later and merges between two devices by key. The point stays where it is in the list: `listedPoints` does not look at the kind.
 */
export function setKindOnDraft(d: CaseRecord, key: string, kind: PointKind): void {
  writePointKinds(d, setPointKind(d.pointKinds, key, kind === 'finding' ? 'f' : 'p'));
}

/** The red ("urgent") mark of a key problem, as the files print it. */
export function setUrgentOnDraft(d: CaseRecord, text: string, flag: boolean): void {
  d.findings = d.findings.map((f) => (eqi(f.text, text) ? { ...f, flag } : f));
}

/**
 * The points of the diagnosis as ONE list, in the order recorded: what the records wrote (the tooth chart first, then the other tools), then what the dentist typed. A point stays
 * where it is when he stars it or moves it between areas (a typed point never hops between the typed chips and the typed key findings). Only points that the case really says
 * are listed (a chip or a key finding), which are the ones the chapter bar counts as found. `waiting`: an older case whose diagnosis was never written lists only what he typed.
 */
export function listedPoints(points: readonly DiagnosisPoint[], waiting = false): DiagnosisPoint[] {
  const said = points.filter((p) => p.column !== undefined || p.isKey);
  const written = said.filter((p) => !p.key.startsWith('c:'));
  const typed = said.filter((p) => p.key.startsWith('c:'));
  return [...(waiting ? [] : written), ...typed.filter((p) => p.column !== undefined), ...typed.filter((p) => p.column === undefined)];
}

/** A key finding no chip says (typed in the old Key findings box, or proposed by a tool) is about to stop being a key finding: it stays a problem, as a chip in the column the hints choose. */
export function keepAsProblemOnDraft(d: CaseRecord, sp: Specialty, text: string): void {
  if (slotOfText(d, sp, text)) return;
  const slot = columnFor(d, sp, text);
  if (slot !== null) d.problem = { ...(d.problem ?? {}), [slot]: [...(d.problem?.[slot] ?? []), { text, hl: false }] };
}
