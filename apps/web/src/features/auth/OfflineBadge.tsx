import { useTranslation } from 'react-i18next';
import { CloudOff } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useSession } from './session';

/** Small "Offline" pill, shown only while the device has no internet. `iconOnly` collapses it to the icon (narrow rail, phone editor bar). */
export function OfflineBadge({ iconOnly, className }: { iconOnly?: boolean; className?: string }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  if (online) return null;
  const label = t('auth.offline');
  return (
    <span
      role="status"
      title={t('auth.offlineHint')}
      aria-label={iconOnly ? `${label}. ${t('auth.offlineHint')}` : undefined}
      className={cx(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-warn-soft font-semibold text-warn',
        iconOnly ? 'size-8 justify-center' : 'h-7 px-2.5 text-[12px]',
        className,
      )}
    >
      <CloudOff className="size-3.5 shrink-0" aria-hidden />
      {!iconOnly && label}
    </span>
  );
}
