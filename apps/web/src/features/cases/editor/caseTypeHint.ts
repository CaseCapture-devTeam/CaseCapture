/**
 * A quiet suggestion for the case type, read from the planned-treatment tooth chart of the case. The case type is never chosen for the
 * dentist (a new case has none); this only offers the type the chart points at, and only while the case type differs from it.
 *
 * - The chart plans extractions and the specialty has an "extraction" case type → suggest that type, naming the teeth.
 * - The chart plans treatment but no extraction and the specialty has a "non-extraction" case type → suggest that type.
 * - Anything else (no chart, nothing planned, no matching type, already set to it) → nothing.
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { compareFdi, toothText, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, summarizePlan } from '@/features/specialties/widgets/teeth/planModel';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

export interface CaseTypeHint {
  /** The case type to suggest, exactly as the specialty spells it. */
  type: string;
  /** 'extraction': extractions are planned on `teeth`. 'none': treatment is planned and no extraction. */
  kind: 'extraction' | 'none';
  /** The planned extraction teeth, numbered the way the chart shows them (empty for 'none'). */
  teeth: string[];
}

const NON_EXTRACTION = /non[-\s]?extraction/i;
const EXTRACTION = /extraction/i;

export function caseTypeHint(sp: Pick<Specialty, 'caseTypes'>, c: Pick<CaseRecord, 'casetype' | 'widgets'>, system: NumberingSystem = defaultSystem()): CaseTypeHint | null {
  const raw = c.widgets?.teethPlan;
  if (!raw) return null;
  const summary = summarizePlan(parseToothPlan(raw));
  if (!summary.length) return null;
  const current = (c.casetype ?? '').trim();
  // every extraction option counts ("extraction.surgical" too), each tooth once, in chart order
  const extractionTeeth = [...new Set(summary.filter((s) => s.root === 'extraction').flatMap((s) => s.teeth))].sort(compareFdi);
  if (extractionTeeth.length) {
    const type = sp.caseTypes.find((x) => EXTRACTION.test(x) && !NON_EXTRACTION.test(x));
    if (!type || current === type) return null;
    return { type, kind: 'extraction', teeth: extractionTeeth.map((f) => toothText(f, system)) };
  }
  const type = sp.caseTypes.find((x) => NON_EXTRACTION.test(x));
  if (!type || current === type) return null;
  return { type, kind: 'none', teeth: [] };
}
