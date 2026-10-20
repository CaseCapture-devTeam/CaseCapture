/**
 * "Show what each step is for" in the files: when the dentist switched it on (`journey.showFor`), every step that is for a problem is printed with it ("IPR – for Upper crowding"),
 * and a step for the whole treatment says so. Pure: the case and its coverage in, a lookup of words out; nothing is written. The same links as the case editor shows (see cycle/stepLinks.ts).
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { STEP_FOR_WHOLE, showsFor, type JourneyView } from '@/features/cases/journey';
import { coverageOf } from '@/features/cases/cycle/coverage';
import { problemRows, stepProblems } from '@/features/cases/cycle/stepLinks';
import { fillLabel, type DeckLabels } from './labels';

/** The problem's words as a file prints them after "for": a tooth problem without its teeth ("Caries · deep: 16, 26" is "Caries · deep"; the teeth are on the step). */
const shortName = (text: string, hasTeeth: boolean): string => (hasTeeth ? text.replace(/:\s[^:]*$/, '') : text);

/**
 * What to print after each step of the journey: `<stageId>|<chipKey(text)>` -> "for Upper crowding" / "for Upper crowding and Increased overjet" / "for the whole treatment". A step with no
 * link has no entry. Empty (and nothing is worked out) while the switch is off or the case has no problem and no step that is for the whole treatment.
 */
export function stepForTexts(c: CaseRecord, sp: Specialty, journey: JourneyView, L: Pick<DeckLabels, 'forProblem' | 'forWhole' | 'forAnd'>): Map<string, string> {
  const out = new Map<string, string>();
  if (!showsFor(c.journey)) return out;
  const lang = c.output.lang === 'ar' ? 'ar' : 'en';
  let rows: ReturnType<typeof coverageOf>['rows'] = [];
  try {
    rows = coverageOf(c, sp, treeFor(c), lang, { view: journey }).rows;
  } catch {
    rows = []; // a case that cannot be read prints no "for" at all, never a broken file
  }
  const names = new Map<string, string>();
  for (const r of problemRows(rows)) {
    const name = shortName(r.text, r.teeth.length > 0);
    names.set(r.key, name);
    for (const k of r.alsoKeys ?? []) if (!names.has(k)) names.set(k, name);
  }
  for (const [key, link] of stepProblems(c, journey, rows)) {
    if (link.keys.includes(STEP_FOR_WHOLE)) {
      out.set(key, L.forWhole);
      continue;
    }
    const list = link.keys.map((k) => names.get(k)).filter((x): x is string => !!x);
    if (list.length) out.set(key, fillLabel(L.forProblem, { problem: list.join(L.forAnd) }));
  }
  return out;
}
