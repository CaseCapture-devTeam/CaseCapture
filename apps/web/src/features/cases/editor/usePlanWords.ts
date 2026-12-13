import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditor } from '@/app/stores';
import { useAccountPref } from '@/features/prefs/accountPref';
import type { Lang } from '@/features/specialties/widgets/schema';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { problemWords } from '../cycle/problemWords';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** The numbering and dentition the planning chart draws, and the words of a problem's teeth badge that follow them ("Full mouth", "18, 17, 16 …"): the Diagnose list and the Plan rows say the same thing. */
export function usePlanWords() {
  const { t, i18n } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const [pref] = useAccountPref('toothNumbering');
  const ctx = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan), pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), c.specialty === 'pedo' ? 'mixed' : 'permanent');
  const lang: Lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const words = useMemo(() => problemWords({ t, lang, system: ctx.system, dentition: ctx.dentition }), [t, lang, ctx.system, ctx.dentition]);
  return { ctx, words };
}
