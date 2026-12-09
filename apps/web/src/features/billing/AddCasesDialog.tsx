import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Check, RefreshCw, Wallet, WifiOff } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { addCasesRoute, planBadge, planCardFor, type PlanCard } from './addCases';
import { hasPaidPlan, openPlansOrRenew, openRenewCheckout, openTopupCheckout, useAddCases } from './checkoutStore';
import { formatMoneyExact } from './logic';
import { useBilling } from './store';
import { useCreditPrice } from './useCreditPrice';
import { useStanding } from './useStanding';

/**
 * The "Add cases" pop-up: Plan or Wallet, side by side (stacked on the narrowest phones). Mounted once in the app root and opened with
 * `openAddCases()`; it never changes the page by itself. The Plan card is always the highlighted one, but its badge says "Best value" only
 * when a case on the plan really costs less than a credit (otherwise "Recommended"). With only one way available (the wallet is off, or
 * no plan is on sale) there is nothing to choose: that way opens at once and this pop-up never shows. The prices are loaded in here when
 * the page behind has not loaded them.
 */
export function AddCasesHost() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const nav = useNavigate();
  const open = useAddCases((s) => s.open);
  const hide = useAddCases((s) => s.hide);
  const goToPlansOverride = useAddCases((s) => s.goToPlans);
  const claims = useSession((s) => s.licence);
  const online = useSession((s) => s.online);
  const liveWallet = useBilling((s) => s.wallet?.enabled);
  const plans = useBilling((s) => s.plans);
  const plansState = useBilling((s) => s.plansState);
  const standing = useStanding();
  const creditPrice = useCreditPrice();
  const titleId = useId();

  const hasPlan = hasPaidPlan(claims);
  // An old licence card without a wallet (and no answer yet) counts as on, the same as the out-of-cases pop-up always did.
  const walletOn = (liveWallet ?? claims?.wallet?.enabled) !== false;
  const onSale = plans?.plans ?? null;
  const route = addCasesRoute({ walletOn, hasPlan, plans: onSale });
  const goToPlans = () => (goToPlansOverride ? goToPlansOverride() : nav('/subscription#plans'));

  // Did THIS pop-up already ask for the prices? (A failure left behind by another page must not flash before our own load starts.)
  const [asked, setAsked] = useState(false);
  const loadPrices = () => {
    setAsked(false);
    void useBilling.getState().loadPlans().finally(() => setAsked(true));
  };
  useEffect(() => {
    if (!open) {
      setAsked(false);
      return;
    }
    if (route === 'wait') loadPrices();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; the connection coming back is handled below
  }, [open]);
  // The connection came back while there were no prices to show: ask again by itself.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current && open && !useBilling.getState().plans) loadPrices();
    wasOnline.current = online;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  // One way only: skip the chooser. The next pop-up opens after this one is gone, so focus goes back to the button that was pressed first.
  const shortcut = route === 'renew' || route === 'plan' || route === 'wallet';
  useEffect(() => {
    if (!open || !shortcut) return;
    hide();
    window.setTimeout(() => {
      if (route === 'renew') openRenewCheckout();
      else if (route === 'plan') void openPlansOrRenew(hasPlan, goToPlans);
      else openTopupCheckout();
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shortcut]);

  const choose = (go: () => void) => {
    // Close first (focus returns to the Add cases button), then open the next pop-up from there.
    hide();
    window.setTimeout(go, 0);
  };

  const card = onSale ? planCardFor(onSale, standing?.kind === 'plan' ? standing.planCode : null) : null;
  const failed = onSale === null && asked && plansState.status === 'error';
  const loading = route === 'wait' && !failed;
  const showPlan = route === 'both' && card !== null;
  const showWallet = walletOn && (route === 'both' || failed);
  const cards = (showPlan ? 1 : 0) + (showWallet ? 1 : 0);

  return (
    <Dialog open={open && !shortcut} onOpenChange={(o) => !o && hide()} title={t('addCases.title')} description={t('addCases.subtitle')} size="md">
      <div className="flex flex-col gap-4 pt-1" data-testid="add-cases">
        {!online && (
          <p className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2 text-[13.5px] font-medium text-ink" role="status" data-testid="add-cases-offline">
            <WifiOff className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            {t('addCases.offline')}
          </p>
        )}
        {loading && (
          <div role="status" aria-label={t('addCases.loading')} className="grid animate-pulse grid-cols-1 gap-3 min-[360px]:grid-cols-2 motion-reduce:animate-none">
            <div className="h-36 rounded-xl bg-surface-2" />
            <div className="h-36 rounded-xl bg-surface-2" />
          </div>
        )}
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn-soft px-3 py-2.5">
            <p className="text-[13.5px] font-medium text-ink">{t('addCases.loadFailed')}</p>
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={loadPrices}>
              {t('common.retry')}
            </Button>
          </div>
        )}
        {route === 'none' && (
          <p role="status" className="text-[14px] leading-relaxed text-ink-2" data-testid="add-cases-none">
            {t('addCases.none')}
          </p>
        )}
        {cards > 0 && (
          <div className={cx('grid grid-cols-1 gap-3 pt-2', cards === 2 && 'min-[360px]:grid-cols-2')} data-testid="add-cases-cards">
            {showPlan && card && (
              <PlanCardButton
                card={card}
                badge={planBadge(card, creditPrice)}
                lang={lang}
                disabled={!online}
                onPick={() => choose(() => void openPlansOrRenew(hasPlan, goToPlans))}
                titleId={`${titleId}-plan`}
              />
            )}
            {showWallet && <WalletCardButton price={creditPrice} lang={lang} disabled={!online} onPick={() => choose(() => openTopupCheckout())} titleId={`${titleId}-wallet`} />}
          </div>
        )}
      </div>
    </Dialog>
  );
}

const CARD =
  'relative flex min-h-11 w-full flex-col items-start gap-1.5 rounded-xl border bg-surface p-4 text-start transition-[border-color,background-color,transform] duration-150 ' +
  'hover:bg-surface-2 active:translate-y-px disabled:pointer-events-none disabled:opacity-55';

function PlanCardButton({ card, badge, lang, disabled, onPick, titleId }: { card: PlanCard; badge: 'best' | 'recommended'; lang: string; disabled: boolean; onPick: () => void; titleId: string }) {
  const { t } = useTranslation();
  const detailId = `${titleId}-detail`;
  const cases =
    card.kind === 'many'
      ? t('addCases.plan.many')
      : card.monthly === null
        ? t('addCases.plan.unlimited')
        : card.yearly !== null
          ? t('addCases.plan.cases', { count: card.monthly, year: card.yearly })
          : t('addCases.plan.casesMonth', { count: card.monthly });
  const price = card.perCase !== null ? t('addCases.plan.perCase', { price: formatMoneyExact(card.perCase, lang) }) : t('addCases.plan.fromMonth', { price: formatMoneyExact(card.priceMonthly, lang) });
  return (
    <button
      type="button"
      data-testid="add-cases-plan"
      data-badge={badge}
      disabled={disabled}
      onClick={onPick}
      aria-labelledby={titleId}
      aria-describedby={detailId}
      className={cx(CARD, 'border-2 border-accent bg-accent-soft/40 pt-5')}
    >
      <span className="absolute -top-3 start-4 rounded-full bg-accent px-3 py-1 text-[12px] font-bold leading-none text-on-accent shadow-sm" data-testid="add-cases-badge">
        {t(badge === 'best' ? 'addCases.badgeBest' : 'addCases.badgeRecommended')}
      </span>
      <span className="flex items-center gap-2">
        <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <CalendarClock className="size-5" aria-hidden />
        </span>
        <span id={titleId} className="text-[17px] font-bold text-ink">
          {t('addCases.plan.title')}
        </span>
      </span>
      <span id={detailId} className="flex flex-col gap-1">
        <span className="text-[14px] font-semibold leading-snug text-ink">{cases}</span>
        <span className="text-[13.5px] font-semibold leading-snug text-accent-text tnum" dir="auto">
          {price}
        </span>
        <span className="text-[13px] leading-snug text-ink-3">{t('addCases.plan.terms')}</span>
      </span>
    </button>
  );
}

function WalletCardButton({ price, lang, disabled, onPick, titleId }: { price: number; lang: string; disabled: boolean; onPick: () => void; titleId: string }) {
  const { t } = useTranslation();
  const detailId = `${titleId}-detail`;
  return (
    <button type="button" data-testid="add-cases-wallet" disabled={disabled} onClick={onPick} aria-labelledby={titleId} aria-describedby={detailId} className={cx(CARD, 'border-line pt-5 hover:border-line-strong')}>
      <span className="flex items-center gap-2">
        <span className="grid size-9 place-items-center rounded-xl bg-reward-soft text-reward-text">
          <Wallet className="size-5" aria-hidden />
        </span>
        <span id={titleId} className="text-[17px] font-bold text-ink">
          {t('addCases.wallet.title')}
        </span>
      </span>
      <span id={detailId} className="flex flex-col gap-1">
        <span className="text-[14px] font-semibold leading-snug text-ink">{t('addCases.wallet.line')}</span>
        <span className="text-[13.5px] font-semibold leading-snug text-accent-text tnum" dir="auto">
          {t('addCases.wallet.perCase', { price: formatMoneyExact(price, lang) })}
        </span>
        <span className="flex items-center gap-1 text-[13px] leading-snug text-ink-3">
          <Check className="size-3.5 shrink-0" aria-hidden />
          {t('addCases.wallet.terms')}
        </span>
      </span>
    </button>
  );
}
