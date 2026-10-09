import { useTranslation } from 'react-i18next';
import type { ToothOptionTree } from '@casecapture/shared';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { deriveDiagnosis, diagnosisLang, type DiagnosisItem } from './autoDiagnosis';
import { chainNumbers, type ChainNumbers } from './chain';
import { coverageOf, type Coverage } from './coverage';
import { deriveJourney } from '../journey';

export interface CycleView {
  /** What the records imply (the tooth-chart items are the problems the plan has to cover). */
  items: DiagnosisItem[];
  coverage: Coverage;
  chain: ChainNumbers;
}

let last: { c: CaseRecord; tree: ToothOptionTree; lang: string; custom: unknown; view: CycleView } | null = null;

/** The connected flow's numbers for the open case: worked out once per version of the case and shared by every screen that shows them (the bar, the plan list). */
export function useCycleView(enabled = true): CycleView | null {
  const { i18n } = useTranslation();
  const c = useEditor((s) => s.c);
  const custom = useSpecialties((s) => s.custom);
  const tree = useToothTree(c?.specialty);
  if (!c || !enabled) return null;
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  if (last && last.c === c && last.tree === tree && last.lang === lang && last.custom === custom) return last.view;
  const sp = getSpecialty(c.specialty);
  const items = deriveDiagnosis(c, sp, tree, diagnosisLang(c));
  const view = deriveJourney(c, sp);
  const coverage = coverageOf(c, sp, tree, lang, { items, view });
  const next: CycleView = { items, coverage, chain: chainNumbers(c, sp, tree, { lang, items, view, coverage }) };
  last = { c, tree, lang, custom, view: next };
  return next;
}
