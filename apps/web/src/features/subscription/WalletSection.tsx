import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Coins, Gift, Plus, RefreshCw, Sparkles, Ticket, TriangleAlert, Wrench, Undo2, type LucideIcon } from 'lucide-react';
import { creditsOf, type LedgerKind, type WalletLedgerEntryDto } from '@casecapture/shared';
import { Button, Card, cx } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { useBilling } from '@/features/billing/store';
import { openTopupCheckout } from '@/features/billing/checkoutStore';
import { WALLET_RECENT, formatDateTime, formatMoneyExact, ledgerKindKey } from '@/features/billing/logic';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { useQuota } from '@/features/sync/useQuota';
import { effectiveWalletBalance } from '@/features/sync/wallet';

/** The two ways to pay, side by side: a monthly plan (the plans below) or pay as you go (the wallet). */
export function PathCards({ onSeePlans }: { onSeePlans: () => void }) {
  const { t } = useTranslation();
  const online = useSession((s) => s.online);
  const wallet = useBilling((s) => s.wallet);
  const claims = useSession((s) => s.licence);
  const enabled = wallet?.enabled ?? claims?.wallet?.enabled ?? true;
  const offlineHint = !online ? t('subscription.needInternet') : undefined;
  if (!enabled) return null;

  return (
    <section aria-labelledby="paths-title" className="flex flex-col gap-4">
      <div>
        <h2 id="paths-title" className="text-[20px] font-bold tracking-[-0.01em] text-ink">
          {t('wallet.pathsTitle')}
        </h2>
        <p className="mt-1 text-[14px] text-ink-3">{t('wallet.pathsHint')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="flex flex-col gap-3 p-5">
          <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-text">
            <CalendarClock className="size-5" aria-hidden />
          </span>
          <h3 className="text-[17px] font-bold text-ink">{t('wallet.pathPlan')}</h3>
          <p className="flex-1 text-[14px] leading-relaxed text-ink-3">{t('wallet.pathPlanBody')}</p>
          <Button variant="secondary" className="self-start" onClick={onSeePlans}>
            {t('wallet.seePlans')}
          </Button>
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-text">
            <Coins className="size-5" aria-hidden />
          </span>
          <h3 className="text-[17px] font-bold text-ink">{t('wallet.pathPayg')}</h3>
          <p className="flex-1 text-[14px] leading-relaxed text-ink-3">{t('wallet.pathPaygBody')}</p>
          <Button variant="primary" className="self-start" disabled={!online} title={offlineHint} icon={<Plus className="size-4" aria-hidden />} onClick={() => openTopupCheckout()}>
            {t('wallet.topUp')}
          </Button>
        </Card>
      </div>
      <p className="text-[13px] text-ink-3">{t('wallet.pathsNote')}</p>
    </section>
  );
}

const KIND_ICON: Record<LedgerKind, LucideIcon> = { topup: Plus, bonus: Gift, charge: Ticket, adjustment: Wrench, refund: Undo2 };

function Row({ entry, lang, price }: { entry: WalletLedgerEntryDto; lang: string; price: number }) {
  const { t } = useTranslation();
  const Icon = KIND_ICON[entry.kind] ?? Sparkles;
  const positive = entry.amount > 0;
  // Credits are the main figure; the exact money stays underneath (and is the main figure for an amount under one credit).
  const credits = creditsOf(entry.amount, price);
  const money = `${positive ? '+' : ''}${formatMoneyExact(entry.amount, lang)}`;
  return (
    <li className="flex min-h-14 items-center gap-3 py-2.5">
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', positive ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-2')}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14.5px] font-semibold text-ink">
          {t(ledgerKindKey(entry.kind))}
          {entry.kind === 'charge' && (entry.cycle ?? 1) > 1 && <span className="ms-1.5 text-[12.5px] font-medium text-ink-3">{t('wallet.newCycle')}</span>}
        </div>
        <div className="text-[12.5px] text-ink-3 tnum">{formatDateTime(entry.createdAt, lang)}</div>
      </div>
      <span className="shrink-0 text-end" dir="auto">
        <span className={cx('block text-[15px] font-bold tnum', positive ? 'text-ok' : 'text-ink')}>
          {credits !== 0 ? `${positive ? '+' : ''}${t('wallet.credits', { count: credits })}` : money}
        </span>
        {credits !== 0 && <span className="block text-[12px] text-ink-3 tnum">{money}</span>}
      </span>
    </li>
  );
}

/** The wallet: balance, "about N cases left", the last movements and the Top up button. */
export function WalletCard() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const online = useSession((s) => s.online);
  const wallet = useBilling((s) => s.wallet);
  const state = useBilling((s) => s.walletState);
  const { claims, pending } = useQuota();
  const [all, setAll] = useState(false);
  const priceNow = useCreditPrice();

  const cardBalance = effectiveWalletBalance(claims, pending, Date.now());
  // The server's balance minus what this device spent since its licence card was made (charges still in the outbox).
  const spentHere = claims?.wallet && cardBalance !== null ? Math.max(0, claims.wallet.balance - cardBalance) : 0;
  const balance = wallet ? wallet.balance - spentHere : cardBalance;
  const price = priceNow;
  const enabled = wallet?.enabled ?? claims?.wallet?.enabled ?? true;

  // Nothing to show for a dentist without a wallet when the owner has switched pay-as-you-go off.
  if (!enabled && !(balance && balance !== 0)) return null;

  if (balance === null || balance === undefined) {
    if (state.status === 'error') {
      return (
        <Card id="wallet" className="p-5 sm:p-6" role="alert">
          <p className="text-[14.5px] font-medium text-ink-2">{t('wallet.loadFailed')}</p>
          <Button className="mt-3" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadWallet()}>
            {t('common.retry')}
          </Button>
        </Card>
      );
    }
    return (
      <Card id="wallet" className="p-5 sm:p-6" aria-busy>
        <div className="h-6 w-32 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
        <div className="mt-4 h-10 w-44 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
      </Card>
    );
  }

  const negative = balance < 0;
  const credits = creditsOf(balance, price);
  const ledger = wallet?.ledger ?? [];
  const shown = all ? ledger : ledger.slice(0, WALLET_RECENT);

  return (
    <Card id="wallet" className="scroll-mt-20 overflow-hidden">
      <div className="bg-grad-hero p-5 text-white sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold">
              <Coins className="size-4" aria-hidden />
              {t('wallet.title')}
            </h2>
            <div className="mt-1 text-[34px] font-bold leading-tight tracking-[-0.02em] tnum" dir="auto" aria-live="polite">
              {t('wallet.credits', { count: credits })}
            </div>
            <p className="mt-0.5 text-[14px]">
              {negative ? t('wallet.negativeShort') : t('wallet.approx', { amount: formatMoneyExact(balance, lang) })} · {t('wallet.oneCredit')}
            </p>
            <p className="text-[12.5px]">{t('wallet.priceNote', { price: formatMoneyExact(price, lang) })}</p>
          </div>
          {enabled && (
            <button
              type="button"
              disabled={!online}
              title={!online ? t('subscription.needInternet') : undefined}
              onClick={() => openTopupCheckout()}
              className={cx(
                'inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-white px-5 text-[15px] font-semibold text-rail',
                'transition-[background-color,opacity] duration-150 hover:bg-white/90 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-60',
              )}
            >
              <Plus className="size-4" aria-hidden />
              {t('wallet.topUp')}
            </button>
          )}
        </div>
      </div>

      {negative && (
        <div className="px-5 pt-4 sm:px-6">
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-3 text-[13.5px] font-medium leading-snug text-danger">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('wallet.negativeNote')}
          </div>
        </div>
      )}

      <div className="border-t border-line px-5 pb-2 pt-4 sm:px-6">
        <h3 className="text-[14px] font-bold text-ink">{t('wallet.history')}</h3>
        {state.status === 'error' && !wallet ? (
          <p className="py-4 text-[13.5px] text-ink-3">{t('wallet.historyUnavailable')}</p>
        ) : ledger.length === 0 ? (
          <p className="py-5 text-[14px] text-ink-3">{state.status === 'loading' ? t('common.loading') : t('wallet.empty')}</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {shown.map((e) => (
                <Row key={e.id} entry={e} lang={lang} price={price} />
              ))}
            </ul>
            {ledger.length > WALLET_RECENT && (
              <Button variant="ghost" className="my-1 w-full" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? t('wallet.showLess') : t('wallet.seeAll')}
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
