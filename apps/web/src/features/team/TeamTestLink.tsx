import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { isConnectedStatus, useDrive } from '@/features/drive/store';
import { cx } from '@/ui/primitives';

export const TEAM_TEST_ROUTE = '/settings/team-test';

/** The row in Settings > Data that opens the Google sharing test. Only when the team switch is on AND Google Drive is connected on this device. */
export function TeamTestLink() {
  const { t } = useTranslation();
  const on = useGlobalFeatures().teams;
  const connected = useDrive((s) => isConnectedStatus(s.status));
  if (!on || !connected) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-[14px] font-semibold text-ink">{t('team.test.linkTitle')}</div>
        <div className="text-[12.5px] text-ink-3">{t('team.test.linkHint')}</div>
      </div>
      <Link
        to={TEAM_TEST_ROUTE}
        className={cx(
          'inline-flex h-10 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink',
          'transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-surface-2 pointer-coarse:h-11',
        )}
      >
        <Users className="size-4" aria-hidden />
        {t('team.test.linkButton')}
      </Link>
    </div>
  );
}
