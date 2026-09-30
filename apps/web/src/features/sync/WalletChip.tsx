import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Coins } from 'lucide-react';
import { creditsOf } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { useQuota } from './useQuota';
import { effectiveWalletBalance } from './wallet';

/** "12 credits" — the credit balance, for a dentist who has one. Turns red when it is below zero. Links to the credits card. */
export function WalletChip({ className }: { className?: string }) {
  const { t } = useTranslation();
  const price = useCreditPrice();
  const { claims, pending } = useQuota();
  const balance = effectiveWalletBalance(claims, pending, Date.now());
  if (balance === null || balance === 0) return null;

  const negative = balance < 0;
  const amount = t('wallet.credits', { count: creditsOf(balance, price) });
  return (
    <Link
      to="/subscription#wallet"
      title={negative ? t('wallet.chipNegativeHint') : t('wallet.chipHint')}
      aria-label={`${t('wallet.title')}: ${amount}${negative ? ` — ${t('wallet.chipNegativeHint')}` : ''}`}
      className={cx(
        'inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-[13px] font-semibold tnum',
        'transition-[background-color,border-color] duration-150',
        negative ? 'border-danger/30 bg-danger-soft text-danger hover:border-danger/60' : 'border-line bg-surface-2 text-ink-2 hover:border-line-strong hover:text-ink',
        className,
      )}
    >
      <Coins className="size-4 shrink-0" aria-hidden />
      <span dir="auto">{amount}</span>
    </Link>
  );
}
