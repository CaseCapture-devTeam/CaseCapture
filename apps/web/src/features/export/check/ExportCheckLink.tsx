import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Smartphone } from 'lucide-react';
import { cx } from '@/ui/primitives';

/** The row in Settings > Data that opens "Check exports on this device". */
export function ExportCheckLink() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-[14px] font-semibold text-ink">{t('exportDelivery.check.linkTitle')}</div>
        <div className="text-[12.5px] text-ink-3">{t('exportDelivery.check.linkHint')}</div>
      </div>
      <Link
        to="/export-check"
        className={cx(
          'inline-flex h-10 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] border border-line bg-surface px-4 text-sm font-semibold text-ink',
          'transition-[background-color,border-color] duration-150 hover:border-line-strong hover:bg-surface-2 pointer-coarse:h-11',
        )}
      >
        <Smartphone className="size-4" aria-hidden />
        {t('exportDelivery.check.linkButton')}
      </Link>
    </div>
  );
}
