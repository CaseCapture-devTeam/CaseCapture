import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { Card, SectionTitle, Switch } from '@/ui/primitives';

/**
 * Settings > Data > Privacy, next to the problem reports' switch: "Help improve photo sorting" (on by default, a synced preference). Says in plain words what goes (a numeric fingerprint of a
 * photo with its kind and specialty, only when a category is chosen) and what never does. With it off nothing is queued or sent; the sorter still learns on the dentist's own devices.
 */
export function SorterPrivacyCard() {
  const { t } = useTranslation();
  const on = useSettings((s) => s.sorterShare);
  return (
    <Card as="section" className="p-4 sm:p-5" aria-labelledby="sorter-privacy-title" data-testid="settings-sorter-share">
      <SectionTitle title={<span id="sorter-privacy-title">{t('sorter.privacy.title')}</span>} />
      <div className="flex flex-col gap-3">
        <Switch id="sorter-share-switch" checked={on} onChange={(v) => useSettings.getState().patch({ sorterShare: v })} label={t('sorter.privacy.switchLabel')} />
        <p className="text-[13.5px] leading-relaxed text-ink-2">{t('sorter.privacy.hint')}</p>
        <p className="flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
          {t('sorter.privacy.never')}
        </p>
        <p className="text-[12.5px] leading-snug text-ink-3" role="status" aria-live="polite" data-state={on ? 'on' : 'off'}>
          {on ? t('sorter.privacy.on') : t('sorter.privacy.off')}
        </p>
      </div>
    </Card>
  );
}
