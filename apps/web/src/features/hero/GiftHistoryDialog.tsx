import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import type { WalletGiftDto } from '@casecapture/shared';
import { Dialog } from '@/ui/overlays';
import { Button } from '@/ui/primitives';
import { useSession } from '@/features/auth/session';
import { isApiError } from '@/features/auth/api';
import { useAppConfig } from '@/features/appconfig/store';
import { billingApi } from '@/features/billing/api';
import { levelNameOf } from '@/features/engagement/levels';
import { shortDate } from './BalanceRow';

type State = { status: 'loading' } | { status: 'ready'; gifts: WalletGiftDto[] } | { status: 'error' } | { status: 'offline' };

/**
 * "Your gifts": the free cases the dentist earned, newest first, loaded from the server only when the pop-up opens (one small request, never on the page).
 * A row says what the gift was for, its size and the day: "Reached Silver · +2 cases · 12 Sep". The server never sends its own notes, only the kind.
 * States: loading, empty ("No gifts yet. Your first one is 3 cases away."), an error with Try again, and offline (no request is made; it loads when the
 * connection is back and the dentist asks again).
 * `casesToFirst` is how many cases away the nearest prize is (for the empty state); null when no prize is set.
 */
export function GiftHistoryDialog({ open, onOpenChange, casesToFirst }: { open: boolean; onOpenChange: (open: boolean) => void; casesToFirst: number | null }) {
  const { t, i18n } = useTranslation();
  const online = useSession((s) => s.online);
  const everyWeeks = useAppConfig((s) => s.config?.engagement?.streak?.everyWeeks);
  const [state, setState] = useState<State>({ status: 'loading' });
  const run = useRef(0);

  const load = useCallback(async () => {
    const id = ++run.current;
    if (!online) {
      setState({ status: 'offline' });
      return;
    }
    setState({ status: 'loading' });
    try {
      const res = await billingApi.gifts();
      if (id === run.current) setState({ status: 'ready', gifts: res.gifts });
    } catch (e) {
      if (id === run.current) setState({ status: isApiError(e) && e.code === 'offline' ? 'offline' : 'error' });
    }
  }, [online]);

  // Load every time the pop-up opens (fresh numbers); closing it forgets an answer still on its way.
  useEffect(() => {
    if (open) void load();
    else run.current += 1;
  }, [open, load]);

  const label = (g: WalletGiftDto): string => {
    switch (g.kind) {
      case 'level': {
        const name = g.levelId ? (levelNameOf(g.levelId, i18n.language) ?? t(`engage.level.${g.levelId}`, { defaultValue: '' })) : '';
        return name ? t('rewards.history.level', { name }) : t('rewards.history.levelAny');
      }
      case 'streak':
        return everyWeeks ? t('rewards.history.streak', { count: everyWeeks }) : t('rewards.history.streakAny');
      case 'weekly':
        return t('rewards.history.weekly');
      case 'invite':
        return t('rewards.history.invite');
      default:
        return t('rewards.history.campaign');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('rewards.history.title')} description={t('rewards.history.hint')} size="sm">
      <div data-testid="gift-history" className="pt-1" aria-live="polite">
        {state.status === 'loading' && (
          <p role="status" data-testid="gift-history-loading" className="flex items-center gap-2 py-6 text-[14px] text-ink-3">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t('rewards.history.loading')}
          </p>
        )}
        {(state.status === 'error' || state.status === 'offline') && (
          <div role="alert" data-testid="gift-history-error" className="flex flex-col items-start gap-3 py-4">
            <p className="flex items-start gap-2 text-[14px] text-ink-2">
              {state.status === 'offline' ? <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden /> : null}
              {state.status === 'offline' ? t('rewards.history.offline') : t('rewards.history.error')}
            </p>
            <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void load()}>
              {t('common.retry')}
            </Button>
          </div>
        )}
        {state.status === 'ready' && state.gifts.length === 0 && (
          <p data-testid="gift-history-empty" className="flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-3 text-[14px] text-ink-2">
            <Gift className="mt-0.5 size-4 shrink-0 text-reward-text" aria-hidden />
            {casesToFirst !== null && casesToFirst > 0 ? t('rewards.history.emptyGoal', { count: casesToFirst }) : t('rewards.history.empty')}
          </p>
        )}
        {state.status === 'ready' && state.gifts.length > 0 && (
          <ul data-testid="gift-history-list" className="flex flex-col gap-2">
            {state.gifts.map((g) => (
              <li key={g.id} data-kind={g.kind} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-reward-soft text-reward-text">
                  <Gift className="size-4" />
                </span>
                <p className="min-w-0 flex-1 text-[14px] leading-snug text-ink">
                  <span className="font-semibold">{label(g)}</span>
                  <span className="text-ink-3">
                    {' · '}
                    <span className="font-semibold text-ink-2" dir="auto">
                      {t('rewards.history.cases', { count: g.cases })}
                    </span>
                    {' · '}
                    {shortDate(new Date(g.at).toISOString(), i18n.language)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
