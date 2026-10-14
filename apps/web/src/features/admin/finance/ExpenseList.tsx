import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarX2, Lock, Pencil, Receipt, Trash2 } from 'lucide-react';
import type { FinanceCategoryDto, FinanceExpenseDto } from '@casecapture/shared';
import { Badge, Button, EmptyState, IconButton } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { errorText } from '../errors';
import { formatDay } from '../format';
import { canEnd, formatMoney, sortExpenses, todayIso } from '../financeLogic';
import { Section } from '../ui/Section';
import { ErrorState, LoadingBlock } from '../ui/States';

/**
 * Every expense the owner typed (and the usage meter's guesses), with edit / end / delete. The meter's line is locked: it is filled in from
 * usage and the real invoice, typed as a new expense, replaces it. Every change asks the page to reload all the numbers.
 */
export function ExpenseList({
  expenses,
  loading,
  error,
  categories,
  lang,
  onRetry,
  onEdit,
  onInvoice,
  onChanged,
}: {
  expenses: FinanceExpenseDto[] | null;
  loading: boolean;
  error: unknown;
  categories: FinanceCategoryDto[];
  lang: string;
  onRetry: () => void;
  onEdit: (e: FinanceExpenseDto) => void;
  /** Type the real invoice for a usage-meter line. */
  onInvoice: (e: FinanceExpenseDto) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = todayIso();
  const names = new Map(categories.map((c) => [c.id, lang === 'ar' ? c.nameAr || c.nameEn : c.nameEn]));

  const end = async (e: FinanceExpenseDto) => {
    const ok = await confirmDialog({ title: t('console.finance.expenses.endTitle', { title: e.title }), body: t('console.finance.expenses.endBody'), confirmLabel: t('console.finance.expenses.endConfirm') });
    if (!ok) return;
    setBusyId(e.id);
    try {
      await adminApi.finance.updateExpense(e.id, { title: e.title, category: e.category, kind: e.kind, amount: e.amount, currency: e.currency, startsOn: e.startsOn, endsOn: today, note: e.note });
      toast(t('console.finance.expenses.endedToast'), { tone: 'ok' });
      onChanged();
    } catch (err) {
      toast(errorText(t, err), { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (e: FinanceExpenseDto) => {
    const ok = await confirmDialog({ title: t('console.finance.expenses.deleteTitle', { title: e.title }), body: t('console.finance.expenses.deleteBody'), confirmLabel: t('console.finance.expenses.deleteConfirm'), danger: true });
    if (!ok) return;
    setBusyId(e.id);
    try {
      const res = await adminApi.finance.deleteExpense(e.id);
      toast(res.removed ? t('console.finance.expenses.deletedToast') : t('console.finance.expenses.removedToast'), { tone: 'ok' });
      onChanged();
    } catch (err) {
      toast(errorText(t, err), { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  let body;
  if (error && !expenses) body = <ErrorState error={error} onRetry={onRetry} />;
  else if (!expenses) body = <LoadingBlock rows={2} />;
  else if (expenses.length === 0) body = <EmptyState icon={<Receipt className="size-6" aria-hidden />} title={t('console.finance.expenses.empty')} />;
  else {
    body = (
      <ul aria-label={t('console.finance.expenses.list')} aria-busy={loading || undefined} className="m-0 flex list-none flex-col divide-y divide-line p-0">
        {sortExpenses(expenses).map((e) => {
          const meter = e.source === 'meter';
          const ended = e.endsOn !== null && e.endsOn < today;
          const busy = busyId === e.id;
          return (
            <li key={e.id} data-expense={e.id} data-source={e.source} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap items-center gap-1.5">
                  {meter && <Lock className="size-4 shrink-0 text-ink-3" aria-label={t('console.finance.expenses.locked')} />}
                  <span className="break-words text-[14.5px] font-bold text-ink">{e.title}</span>
                  <Badge tone={meter ? 'accent' : 'neutral'}>{meter ? t('console.finance.expenses.meterBadge') : t(`console.finance.expenses.kind.${e.kind}`)}</Badge>
                  {ended && <Badge tone="warn">{t('console.finance.expenses.endedBadge')}</Badge>}
                </div>
                <p className="mt-0.5 text-[12.5px] text-ink-3">
                  {t('console.finance.expenses.group', { name: names.get(e.category) ?? e.category })} · {t('console.finance.expenses.from', { date: formatDay(e.startsOn, lang) })}
                  {e.endsOn ? ` · ${t('console.finance.expenses.until', { date: formatDay(e.endsOn, lang) })}` : ''}
                </p>
                {meter && <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{t('console.finance.expenses.meterNote')}</p>}
                {!meter && e.note && <p className="mt-1 break-words text-[12.5px] leading-snug text-ink-2">{e.note}</p>}
              </div>
              <div className="flex items-center gap-1">
                <span className="me-2 text-[14.5px] font-bold text-ink tnum">{formatMoney(e.amount, e.currency, lang)}</span>
                {meter ? (
                  <Button size="sm" variant="secondary" className="min-h-11" onClick={() => onInvoice(e)}>
                    {t('console.finance.expenses.meterAction')}
                  </Button>
                ) : (
                  <>
                    <IconButton label={t('console.finance.expenses.edit', { title: e.title })} disabled={busy} onClick={() => onEdit(e)}>
                      <Pencil className="size-4" aria-hidden />
                    </IconButton>
                    {canEnd(e, today) && (
                      <IconButton label={t('console.finance.expenses.end', { title: e.title })} disabled={busy} onClick={() => void end(e)}>
                        <CalendarX2 className="size-4" aria-hidden />
                      </IconButton>
                    )}
                    <IconButton label={t('console.finance.expenses.delete', { title: e.title })} disabled={busy} onClick={() => void remove(e)}>
                      <Trash2 className="size-4" aria-hidden />
                    </IconButton>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <Section id="finance-expenses" title={t('console.finance.expenses.title')} description={t('console.finance.expenses.subtitle')}>
      <div data-finance="expense-list">{body}</div>
    </Section>
  );
}
