import { useTranslation } from 'react-i18next';
import { Wrench } from 'lucide-react';
import { localized, useAppConfig } from './store';

/** The owner's maintenance notice: one calm strip across the top of every screen while it is switched on. */
export function MaintenanceBanner() {
  const { i18n, t } = useTranslation();
  const m = useAppConfig((s) => s.config?.maintenance);
  if (!m?.active) return null;
  const message = localized(m.messageEn, m.messageAr, i18n.language).trim() || t('appConfig.maintenanceDefault');
  return (
    <div role="status" className="flex items-start gap-2.5 border-b border-line bg-warn-soft px-4 py-2.5 text-[13.5px] font-medium leading-snug text-ink">
      <Wrench className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <span className="min-w-0 whitespace-pre-line">{message}</span>
    </div>
  );
}
