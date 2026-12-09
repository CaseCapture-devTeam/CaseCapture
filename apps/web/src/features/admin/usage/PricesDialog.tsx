import { localDay } from '@casecapture/shared';
import { userTimeZone } from '@/lib/dates';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { HostingPrices } from '@casecapture/shared';
import { Button, Input, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { errorText } from '../errors';
import { Callout } from '../ui/States';
import { PRICE_FIELDS, draftToPrices, priceFieldId, pricesToDraft } from './usageLogic';

const GROUPS = ['cloudflare', 'server', 'managed'] as const;

/**
 * "Edit prices": every price the tab turns usage into money with, each in its own box with its unit. Saving checks every box (a number from 0 to 1,000,000,
 * at most 4 decimals), stamps the list as checked today and sends the whole list to the server.
 */
export function PricesDialog({ open, prices, onClose, onSaved }: { open: boolean; prices: HostingPrices; onClose: () => void; onSaved: (saved: HostingPrices) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Record<string, string>>(() => pricesToDraft(prices));
  const [invalid, setInvalid] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const first = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(pricesToDraft(prices));
    setInvalid({});
    setError(null);
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const result = draftToPrices(draft, localDay(Date.now(), userTimeZone()));
    setInvalid(result.invalid);
    if (!result.prices) {
      requestAnimationFrame(() => first.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await adminApi.usage.savePrices(result.prices);
      onSaved(saved);
      toast(t('console.usage.prices.saved'), { tone: 'ok' });
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const problems = Object.keys(invalid).length;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t('console.usage.prices.title')}
      description={t('console.usage.prices.description')}
      size="lg"
      footer={
        <>
          <Button variant="secondary" className="min-h-11" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="usage-prices-form" className="min-h-11" loading={busy}>
            {t('console.usage.prices.save')}
          </Button>
        </>
      }
    >
      <form id="usage-prices-form" ref={first} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5 pt-2">
        {problems > 0 && <Callout tone="warn">{t('console.usage.prices.fixFirst')}</Callout>}
        {error !== null && error !== undefined && <Callout tone="danger">{`${t('console.usage.prices.failed')} ${errorText(t, error)}`}</Callout>}
        {GROUPS.map((group) => (
          <fieldset key={group} className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-1 p-0 text-[13px] font-bold uppercase tracking-[0.05em] text-ink-3">{t(`console.usage.prices.group.${group}`)}</legend>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              {PRICE_FIELDS.filter((f) => f.group === group).map((f) => {
                const id = priceFieldId(f);
                const bad = !!invalid[id];
                return (
                  <div key={id} className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor={`usage-price-${id}`} className="text-[13px] font-semibold text-ink-2">
                      {t(`console.usage.prices.field.${f.group}.${f.key}`)}
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id={`usage-price-${id}`}
                        value={draft[id] ?? ''}
                        inputMode="decimal"
                        autoComplete="off"
                        dir="ltr"
                        aria-invalid={bad || undefined}
                        aria-describedby={bad ? `usage-price-${id}-err` : undefined}
                        className={cx('min-w-0 flex-1 text-start', bad && 'border-danger')}
                        onChange={(e) => {
                          setDraft((d) => ({ ...d, [id]: e.target.value }));
                          if (bad)
                            setInvalid((cur) => {
                              const next = { ...cur };
                              delete next[id];
                              return next;
                            });
                        }}
                      />
                      <span className="w-28 shrink-0 text-[12.5px] leading-tight text-ink-3">{t(`console.usage.prices.unit.${f.unit}`)}</span>
                    </div>
                    {bad && (
                      <p id={`usage-price-${id}-err`} role="alert" className="m-0 text-[12.5px] font-medium text-danger">
                        {t('console.usage.prices.invalid')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
      </form>
    </Dialog>
  );
}
