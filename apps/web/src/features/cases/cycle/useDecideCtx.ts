import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getSpecialty } from '@/app/stores';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS } from '@/features/specialties/widgets/teeth/numbering';
import type { DecideOptions } from '../planDecide';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** How the screens word a step made for a treatment: the app's language, the dentist's numbering of the teeth, the name of an unnamed stage and his own templates. */
export function useDecideCtx(): DecideOptions {
  const { t, i18n } = useTranslation();
  const [pref] = useAccountPref('toothNumbering');
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  return useMemo<DecideOptions>(
    () => ({ lang, system: pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), untitled: (n) => t('journey.untitled', { n }), specialtyOf: getSpecialty }),
    [lang, pref, t],
  );
}
