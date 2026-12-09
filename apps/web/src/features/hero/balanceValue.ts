import { useTranslation } from 'react-i18next';
import type { HeroModel } from './heroModel';
import { isRealTime, localDay } from '@casecapture/shared';
import { dateText, userTimeZone } from '@/lib/dates';

export function useBalanceValue(model: HeroModel): string {
  const { t } = useTranslation();
  const total = model.total;
  return total === 'unlimited' ? t('hero.balance.unlimited') : total <= 0 ? t('hero.balance.none') : t('hero.balance.cases', { count: total });
}

export const shortDate = (iso: string, lang: string): string => {
  const ms = Date.parse(iso);
  const sameYear = isRealTime(ms) && localDay(ms, userTimeZone()).slice(0, 4) === localDay(Date.now(), userTimeZone()).slice(0, 4);
  return dateText(ms, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
};
