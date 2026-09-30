import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, ScanSearch, Wallet } from 'lucide-react';
import { creditsOf, type AdminUserWalletSummary, type AdminWalletLedgerEntryDto } from '@casecapture/shared';
import { Badge, Button, EmptyState, Segmented } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { formatEgp, formatStamp } from '../../format';
import { ConfirmWithReason } from '../../ui/ConfirmWithReason';
import { DataTable, LoadMore, type Column } from '../../ui/DataTable';
import { MoneyInput } from '../../ui/MoneyInput';
import { Section } from '../../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';

const KIND_TONE: Record<string, 'ok' | 'accent' | 'neutral' | 'warn'> = { topup: 'ok', bonus: 'accent', charge: 'neutral', adjustment: 'warn', refund: 'ok' };

/** One dentist's wallet: balance, "reused case" flags, the whole ledger, and (with users.grant_plan) a manual adjustment. */
export function WalletTab({ userId, canAdjust, onChanged }: { userId: string; canAdjust: boolean; onChanged: (s: AdminUserWalletSummary) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const first = useLoader(() => adminApi.users.wallet(userId), [userId]);
  const [tail, setTail] = useState<{ items: AdminWalletLedgerEntryDto[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [adjusting, setAdjusting] = useState(false);
  const [sign, setSign] = useState<'add' | 'remove'>('add');
  const [amount, setAmount] = useState<number | null>(null);

  const data = first.data;
  if (first.error && !data) return <ErrorState error={first.error} onRetry={() => void first.reload()} />;
  if (!data) return <LoadingBlock rows={3} />;

  const rows = [...data.ledger, ...(tail?.items ?? [])];
  const cursor = tail ? tail.cursor : data.nextCursor;

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await adminApi.users.wallet(userId, cursor);
      setTail((cur) => ({ items: [...(cur?.items ?? []), ...page.ledger], cursor: page.nextCursor }));
    } catch (e) {
      setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  };

  const columns: Column<AdminWalletLedgerEntryDto>[] = [
    { id: 'at', header: t('console.wallet.colDate'), card: 'title', cell: (r) => <span className="whitespace-nowrap text-[13px] tnum">{formatStamp(r.createdAt, lang)}</span> },
    { id: 'kind', header: t('console.wallet.colType'), cell: (r) => <Badge tone={KIND_TONE[r.kind] ?? 'neutral'}>{t(`console.wallet.kind.${r.kind}`)}</Badge> },
    {
      id: 'amount',
      header: t('console.wallet.colAmount'),
      align: 'end',
      cell: (r) => (
        <span className={`whitespace-nowrap text-[14.5px] font-bold tnum ${r.amount > 0 ? 'text-ok' : 'text-ink'}`} dir="ltr">
          {r.amount > 0 ? '+' : ''}
          {formatEgp(r.amount, lang)}
        </span>
      ),
    },
    {
      id: 'detail',
      header: t('console.wallet.colDetail'),
      cell: (r) =>
        r.kind === 'adjustment' ? (
          <div className="max-w-[26rem] text-start text-[13px] leading-snug">
            <span className="font-semibold text-ink-2">{r.actor?.name || t('console.wallet.staff')}</span>
            {r.reason && <span className="text-ink-3"> — {r.reason}</span>}
          </div>
        ) : r.kind === 'charge' ? (
          <span className="text-[13px] text-ink-3" dir="ltr">
            {t('console.wallet.chargeDetail', { id: (r.caseRef ?? '').slice(0, 8), cycle: r.cycle ?? 1 })}
          </span>
        ) : (
          <span className="text-[13px] text-ink-3">{r.paymentRequestId ? t('console.wallet.fromRequest') : ''}</span>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <Section
        title={t('console.wallet.title')}
        description={t('console.wallet.hint', { price: formatEgp(data.pricePerCase, lang) })}
        actions={
          canAdjust ? (
            <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdjusting(true)}>
              {t('console.wallet.adjust')}
            </Button>
          ) : undefined
        }
      >
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-3">
              <Wallet className="size-4" aria-hidden />
              {t('console.wallet.balance')}
            </div>
            <div className={`mt-1 text-[32px] font-bold leading-none tracking-[-0.02em] tnum ${data.negative ? 'text-danger' : 'text-ink'}`} dir="ltr">
              {formatEgp(data.balance, lang)}
            </div>
            <div className="mt-1 text-[13px] text-ink-3">
              {t('console.wallet.creditsEq', { credits: t('wallet.credits', { count: creditsOf(data.balance, data.pricePerCase) }), price: formatEgp(data.pricePerCase, lang) })}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-3">
              <ScanSearch className="size-4" aria-hidden />
              {t('console.wallet.reuseFlags')}
            </div>
            <div className={`mt-1 text-[32px] font-bold leading-none tracking-[-0.02em] tnum ${data.reuseFlags > 0 ? 'text-warn' : 'text-ink'}`}>{data.reuseFlags}</div>
          </div>
        </div>
        {data.negative && <Callout tone="danger" className="mt-4">{t('console.wallet.negativeNote')}</Callout>}
      </Section>

      {data.reuseCases.length > 0 && (
        <Section title={t('console.wallet.reuseTitle')} description={t('console.wallet.reuseHint')}>
          <ul className="divide-y divide-line">
            {data.reuseCases.map((r) => (
              <li key={`${r.caseRef}-${r.cycle}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-[13.5px]">
                <span dir="ltr" className="font-mono text-ink-2">{r.caseRef.slice(0, 8)}</span>
                <span className="text-ink-3">{t('console.wallet.reuseCycle', { cycle: r.cycle })}</span>
                <span className="text-ink-3 tnum">{formatStamp(r.at, lang)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <DataTable
        caption={t('console.wallet.history')}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<Wallet className="size-6" aria-hidden />} title={t('console.wallet.empty')} />}
        footer={<LoadMore hasMore={!!cursor} loading={loadingMore} error={moreError} onMore={() => void loadMore()} shown={rows.length} />}
      />

      <ConfirmWithReason
        open={adjusting}
        onOpenChange={(o) => {
          setAdjusting(o);
          if (!o) {
            setAmount(null);
            setSign('add');
          }
        }}
        title={t('console.wallet.adjustTitle')}
        description={t('console.wallet.adjustBody', { balance: formatEgp(data.balance, lang) })}
        confirmLabel={t('console.wallet.adjustConfirm')}
        reasonLabel={t('console.wallet.adjustReason')}
        reasonHint={t('console.wallet.adjustReasonHint')}
        canSubmit={!!amount && amount > 0}
        reasonMax={300}
        danger={sign === 'remove'}
        onConfirm={async (reason) => {
          // A refusal (e.g. "balance too low") is thrown on: the dialog stays open and shows why.
          const res = await adminApi.users.adjustWallet(userId, { amount: (sign === 'remove' ? -1 : 1) * (amount ?? 0), reason });
          setTail(null);
          void first.reload();
          onChanged({ balance: res.balance, reuseFlags: data.reuseFlags });
          toast(t('console.wallet.adjusted'), { tone: 'ok' });
        }}
      >
        <div className="flex flex-col gap-4">
          <Segmented
            value={sign}
            onChange={setSign}
            options={[
              { value: 'add', label: t('console.wallet.add') },
              { value: 'remove', label: t('console.wallet.remove') },
            ]}
          />
          <MoneyInput label={t('console.wallet.amount')} value={amount} onChange={setAmount} />
        </div>
      </ConfirmWithReason>
    </div>
  );
}
