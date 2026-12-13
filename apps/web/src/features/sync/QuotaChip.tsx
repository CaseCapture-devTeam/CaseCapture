import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Infinity as InfinityIcon, Ticket } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { useQuota } from './useQuota';

/** "2 of 3 free cases left" — links to the plan page. Turns amber when one case (or none) is left. */
export function QuotaChip({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { summary } = useQuota();
  if (!summary) return null;

  const low = summary.kind !== 'unlimited' && summary.left <= 1;
  const label =
    summary.kind === 'trial'
      ? t('quota.chipTrial', { left: summary.left, total: summary.total })
      : summary.kind === 'month'
        ? t('quota.chipMonth', { left: summary.left, total: summary.total })
        : summary.kind === 'year'
          ? t('quota.chipYear', { left: summary.left, total: summary.total })
          : t('quota.chipUnlimited');
  const Icon = summary.kind === 'unlimited' ? InfinityIcon : Ticket;

  return (
    <Link
      to="/subscription"
      title={t('quota.chipHint')}
      className={cx(
        'inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-[13px] font-semibold tnum',
        'transition-[background-color,border-color] duration-150',
        low ? 'border-warn/30 bg-warn-soft text-warn hover:border-warn/60' : 'border-line bg-surface-2 text-ink-2 hover:border-line-strong hover:text-ink',
        className,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span>{label}</span>
    </Link>
  );
}
