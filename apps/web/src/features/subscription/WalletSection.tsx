import { useState } from 'react';
import { readPlansLook } from '@/app/diagnoseProto';
import { SLIM_FOLD } from './TrackCards';
import { useTranslation } from 'react-i18next';
import { Gift, Plus, RefreshCw, Sparkles, Ticket, Wrench, Undo2, type LucideIcon } from 'lucide-react';
import { creditsOf, type LedgerKind, type WalletLedgerEntryDto, type WalletPageEntryDto } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import { FoldToggle, SectionFold } from '@/ui/fold';
import { useBilling } from '@/features/billing/store';
import { WALLET_RECENT, formatDateTime, formatMoneyExact, historyRows, ledgerKindKey, type HistoryRow } from '@/features/billing/logic';
import { useCreditPrice } from '@/features/billing/useCreditPrice';
import { levelNameOf } from '@/features/engagement/levels';

const KIND_ICON: Record<LedgerKind, LucideIcon> = { topup: Plus, bonus: Gift, charge: Ticket, adjustment: Wrench, refund: Undo2 };

/**
 * A patient page or a shared case that cost no credits: "Free patient page" / "Free shared case" (one of the first free ones) or "Patient page" / "Shared case" with
 * the case it used.
 */
function PageRow({ at, source, what, lang }: { at: number; source: WalletPageEntryDto['source']; what: 'patient_page' | 'team_case' | 'video' | 'video_clean' | 'share_extra' | 'share_download'; lang: string }) {
  const { t } = useTranslation();
  const team = what === 'team_case';
  const video = what === 'video';
  const videoClean = what === 'video_clean';
  const free = source === 'free_page' || source === 'free_team' || source === 'free_video';
  return (
    <li className="flex min-h-14 items-center gap-3 py-2.5" data-testid="history-page">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
        <Ticket className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14.5px] font-semibold text-ink">{t(free ? (video ? 'wallet.videoFree' : team ? 'wallet.teamFree' : 'wallet.pageFree') : what === 'share_extra' ? 'wallet.kind.shareExtra' : what === 'share_download' ? 'wallet.kind.shareDownload' : videoClean ? 'wallet.kind.videoClean' : video ? 'wallet.kind.video' : team ? 'wallet.kind.team' : 'wallet.kind.page')}</div>
        <div className="text-[12.5px] text-ink-3 tnum">
          {formatDateTime(new Date(at).toISOString(), lang)} · {t(`wallet.pageHint.${source}`)}
        </div>
      </div>
      <span className="shrink-0 text-end text-[15px] font-bold text-ink tnum" dir="auto">
        {t(free ? 'wallet.pageFreeAmount' : 'wallet.pageCase')}
      </span>
    </li>
  );
}

function Row({ entry, lang, price }: { entry: WalletLedgerEntryDto; lang: string; price: number }) {
  const { t } = useTranslation();
  const Icon = KIND_ICON[entry.kind] ?? Sparkles;
  const positive = entry.amount > 0;
  // Credits are the main figure; the exact money stays underneath (and is the main figure for an amount under one credit).
  const credits = creditsOf(entry.amount, price);
  const money = `${positive ? '+' : ''}${formatMoneyExact(entry.amount, lang)}`;
  const title = entry.levelId ? t('engage.levelLabel', { name: levelNameOf(entry.levelId, lang) ?? t(`engage.level.${entry.levelId}`) }) : t(ledgerKindKey(entry.kind, entry.cycle));
  return (
    <li className="flex min-h-14 items-center gap-3 py-2.5">
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', positive ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-2')}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14.5px] font-semibold text-ink">
          {title}
          {entry.levelId && <span className="ms-1.5 text-[12.5px] font-medium text-ink-3">{t(ledgerKindKey(entry.kind))}</span>}
          {entry.kind === 'charge' && (entry.cycle ?? 1) > 1 && <span className="ms-1.5 text-[12.5px] font-medium text-ink-3">{t('wallet.newCycle')}</span>}
        </div>
        <div className="text-[12.5px] text-ink-3 tnum">{formatDateTime(entry.createdAt, lang)}</div>
      </div>
      <span className="shrink-0 text-end" dir="auto">
        <span className={cx('block text-[15px] font-bold tnum', positive ? 'text-ok' : 'text-ink')}>{credits !== 0 ? `${positive ? '+' : ''}${t('wallet.credits', { count: credits })}` : money}</span>
        {credits !== 0 && <span className="block text-[12px] text-ink-3 tnum">{money}</span>}
      </span>
    </li>
  );
}

/** "History": the credits ledger (recharges, free credits, exports), collapsed until the dentist opens it. */
export function HistorySection({ id = 'wallet' }: { id?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const wallet = useBilling((s) => s.wallet);
  const state = useBilling((s) => s.walletState);
  const price = useCreditPrice();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);

  const ledger: HistoryRow[] = historyRows(wallet);
  // Nothing to show for a dentist with no credits history when the owner switched pay-as-you-go off.
  if (wallet && !wallet.enabled && ledger.length === 0) return null;
  const shown = all ? ledger : ledger.slice(0, WALLET_RECENT);

  return (
    <SectionFold
      level={3}
      open={open}
      onOpenChange={setOpen}
      bodyId={`${id}-panel`}
      title={t('tracks.history')}
      // PROTOTYPE (Plans look b): the same fold as "How credits work": the arrow says it opens
      {...(readPlansLook() === 'b' ? {} : { toggleWord: { open: t('tracks.historyHide'), closed: t('tracks.historyShow') } })}
      className={readPlansLook() === 'b' ? `scroll-mt-20 ${SLIM_FOLD.replace('mt-4 ', '')}` : 'scroll-mt-20'}
      id={id}
    >
      <div>
          {state.status === 'error' && !wallet ? (
            <div role="alert" className="py-4">
              <p className="text-[13.5px] text-ink-3">{t('wallet.historyUnavailable')}</p>
              <Button className="mt-2" variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void useBilling.getState().loadWallet()}>
                {t('common.retry')}
              </Button>
            </div>
          ) : !wallet ? (
            <p className="py-5 text-[14px] text-ink-3" aria-busy>
              {t('common.loading')}
            </p>
          ) : ledger.length === 0 ? (
            <p className="py-5 text-[14px] text-ink-3">{t('wallet.empty')}</p>
          ) : (
            <>
              <ul id={`${id}-list`} className="divide-y divide-line">
                {shown.map((r) => (r.kind === 'page' ? <PageRow key={r.id} at={r.at} source={r.source} what={r.what} lang={lang} /> : <Row key={r.id} entry={r.entry} lang={lang} price={price} />))}
              </ul>
              {ledger.length > WALLET_RECENT && (
                <div className="flex justify-center py-1">
                  <FoldToggle open={all} controls={`${id}-list`} word={all ? t('wallet.showLess') : t('wallet.seeAll')} onClick={() => setAll((v) => !v)} />
                </div>
              )}
            </>
          )}
        </div>
    </SectionFold>
  );
}
