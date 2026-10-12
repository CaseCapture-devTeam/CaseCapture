import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Save } from 'lucide-react';
import type { FinanceRateDto } from '@casecapture/shared';
import { Button, IconButton } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { errorText } from '../errors';
import { piastersToEgp } from '../format';
import { buildRateInput, formatRate, monthLabel } from '../financeLogic';
import { Callout } from '../ui/States';
import { AmountInput } from './AmountInput';

/** Type how many pounds one US dollar was worth in `month` (it counts for that month and the months after it). Used inline and inside the dialog. */
export function RateForm({ month, initial, onSaved, idPrefix }: { month: string; initial?: number | null; onSaved: () => void; idPrefix: string }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState(initial ? piastersToEgp(initial) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setText(initial ? piastersToEgp(initial) : ''), [initial, month]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const built = buildRateInput(text);
    if (!built.ok) {
      setError(t('console.finance.err.rate_invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await adminApi.finance.setRate(month, built.egpPerUsd);
      toast(t('console.finance.rate.saved'), { tone: 'ok' });
      onSaved();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-start gap-3" aria-label={t('console.finance.rate.forMonth', { month: monthLabel(month, i18n.language, 'longYear') })}>
      <AmountInput id={`${idPrefix}-rate`} label={t('console.finance.rate.label')} value={text} onChange={setText} unit="EGP" error={error ?? undefined} hint={t('console.finance.rate.hint')} className="min-w-[12rem] flex-1" />
      <Button type="submit" variant="primary" loading={busy} icon={<Save className="size-4" aria-hidden />} className="mt-[1.65rem] min-h-11">
        {t('console.finance.rate.save')}
      </Button>
    </form>
  );
}

/** "Rate: 1 USD = 48.50 EGP (from August 2026)" with a pencil that opens the rate dialog for the current month. */
export function RateLine({ rate, month, onSaved }: { rate: FinanceRateDto | null; month: string; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-2" data-finance="rate-line">
      <span>
        {rate
          ? t('console.finance.rate.line', { rate: formatRate(rate.egpPerUsd, lang), month: monthLabel(rate.month, lang, 'longYear') })
          : t('console.finance.rate.none')}
      </span>
      <IconButton label={rate ? t('console.finance.rate.edit') : t('console.finance.rate.set')} size="sm" onClick={() => setOpen(true)}>
        <Pencil className="size-4" aria-hidden />
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        size="sm"
        title={t('console.finance.rate.dialogTitle')}
        description={t('console.finance.rate.dialogBody', { month: monthLabel(month, lang, 'longYear') })}
      >
        <div className="pt-2">
          <RateForm
            month={month}
            initial={rate?.egpPerUsd}
            idPrefix="dialog"
            onSaved={() => {
              setOpen(false);
              onSaved();
            }}
          />
        </div>
      </Dialog>
    </div>
  );
}

/** A month in dollars that has no rate yet: say so, with the box to type it right there. */
export function NoRateCallout({ month, onSaved }: { month: string; onSaved: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <div data-finance="no-rate">
      <Callout tone="warn" className="flex flex-col gap-3">
        <div>
          <p className="font-bold">{t('console.finance.rate.noRateTitle', { month: monthLabel(month, i18n.language, 'longYear') })}</p>
          <p className="mt-0.5 font-normal">{t('console.finance.rate.noRateBody')}</p>
        </div>
        <RateForm month={month} idPrefix="inline" onSaved={onSaved} />
      </Callout>
    </div>
  );
}
