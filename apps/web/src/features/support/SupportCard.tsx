import { useTranslation } from 'react-i18next';
import { LifeBuoy } from 'lucide-react';
import { Button, Card } from '@/ui/primitives';
import { openSupport, useSupport } from './store';
import { unreadBadge } from './logic';

/** "Need help?" card for the Settings page: opens the support chat. */
export function SupportCard() {
  const { t } = useTranslation();
  const enabled = useSupport((s) => s.enabled);
  const unread = useSupport((s) => s.unread);
  if (!enabled) return null;
  return (
    <Card as="section" className="mt-6 flex flex-wrap items-center gap-4 p-4 sm:p-5" aria-labelledby="support-card-title">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
        <LifeBuoy className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 id="support-card-title" className="text-[15px] font-bold text-ink">
          {t('support.settingsTitle')}
        </h2>
        <p className="mt-0.5 text-[13.5px] leading-snug text-ink-3">{t('support.settingsBody')}</p>
      </div>
      <Button variant="primary" onClick={openSupport} className="relative">
        {t('support.settingsCta')}
        {unread > 0 && <span className="ms-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white tnum">{unreadBadge(unread)}</span>}
      </Button>
    </Card>
  );
}
