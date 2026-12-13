import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, X } from 'lucide-react';
import { IconButton } from '@/ui/primitives';
import { bannerDismissedAt, bannerDue, dismissBanner, useDeviceCheck } from './store';
import { dataWarnings } from './check';
import { useLineText } from './DeviceCheckSection';

/**
 * A small, calm note at the top of Home, only when this device puts the cases at risk (the browser has not promised to keep them, or there is hardly any room left). It names the problem in
 * one sentence and leads to the steps in Sync details. Closing it (or "Not now") silences it for a week. Anything else the device check finds stays on the Sync details screen.
 */
export function DeviceCheckBanner({ className }: { className?: string }) {
  const { t } = useTranslation();
  const lines = useDeviceCheck((s) => s.lines);
  const text = useLineText();
  const [closed, setClosed] = useState(false);
  if (closed || !bannerDue(lines, bannerDismissedAt(), Date.now())) return null;
  const first = dataWarnings(lines ?? [])[0];
  if (!first) return null;
  const close = () => {
    dismissBanner();
    setClosed(true);
  };
  return (
    <aside
      role="note"
      data-device-banner
      aria-label={t('deviceCheck.banner.title')}
      className={`flex items-start gap-3 rounded-[var(--radius)] border border-line bg-warn-soft p-3.5 ${className ?? ''}`}
    >
      <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] font-bold text-ink">{t('deviceCheck.banner.title')}</p>
        <p className="mt-0.5 text-[13.5px] leading-snug text-ink-2">{text(first).reason}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4">
          <Link to="/settings/sync" className="inline-flex min-h-11 items-center text-[14px] font-semibold text-accent-text hover:underline" data-device-banner-open>
            {t('deviceCheck.banner.action')}
          </Link>
          <button type="button" onClick={close} className="inline-flex min-h-11 items-center text-[14px] font-semibold text-ink-3 hover:underline" data-device-banner-later>
            {t('deviceCheck.banner.later')}
          </button>
        </div>
      </div>
      <IconButton size="sm" label={t('deviceCheck.banner.close')} onClick={close}>
        <X className="size-4" />
      </IconButton>
    </aside>
  );
}
