import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Save } from 'lucide-react';
import { Button, Input, Segmented, Switch, cx } from '@/ui/primitives';
import { adminApi } from '../../api';
import { fieldErrorText } from '../../errors';
import { MoneyInput } from '../../ui/MoneyInput';
import { Section } from '../../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';
import { useGroupForm } from './useGroupForm';
import { ReaderHealth } from './ReaderHealth';
import { DEFAULT_DAILY_CAP, DEFAULT_HOLD_ABOVE, UNDO_CHOICES, paymentsAutoProblems, toForm, toSettings, type PaymentsAutoForm } from './paymentsAutoLogic';

/** One line of the card: what the switch does, in plain words, and the switch. */
function SwitchRow({ id, label, hint, checked, onChange, disabled, children }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className="border-t border-line py-3.5 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <div className="min-w-0">
          <label htmlFor={id} className="block text-[14.5px] font-semibold text-ink">
            {label}
          </label>
          {hint && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>}
        </div>
        <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />
      </div>
      {children}
    </div>
  );
}

/** A small number box with a label, a one-line hint and an optional unit at its end. */
function NumberField({ id, label, hint, unit, mode = 'numeric', value, onChange, error, disabled }: { id: string; label: string; hint: string; unit?: string; mode?: 'numeric' | 'decimal'; value: string; onChange: (v: string) => void; error?: string; disabled?: boolean }) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13.5px] font-semibold text-ink">
        {label}
      </label>
      <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>
      <div className="relative mt-2 max-w-40">
        <Input id={id} type="text" inputMode={mode} dir="ltr" autoComplete="off" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} className={cx('h-11 tnum rtl:text-right', unit ? 'pe-16' : '', error && '!border-danger')} />
        {unit && <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-[13px] font-semibold text-ink-3">{unit}</span>}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-[12.5px] font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** Settings -> Payments -> "Recharge without typing": loads its own switches (they live apart from the payment addresses above). */
export function PaymentsAutoSection({ canEdit }: { canEdit: boolean }) {
  const { data, error, loading, reload, setData } = useLoader(() => adminApi.settings.paymentsAuto.get(), []);
  const { t } = useTranslation();
  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <LoadingBlock rows={1} />;
  return (
    <>
      {loading && <span className="sr-only" role="status">{t('common.loading')}</span>}
      <PaymentsAutoCard saved={toForm(data)} canEdit={canEdit} onSaved={(s) => setData(s)} />
    </>
  );
}

function PaymentsAutoCard({ saved, canEdit, onSaved }: { saved: PaymentsAutoForm; canEdit: boolean; onSaved: (s: Awaited<ReturnType<typeof adminApi.settings.paymentsAuto.put>>) => void }) {
  const { t } = useTranslation();
  const form = useGroupForm(
    saved,
    async (d) => {
      const res = await adminApi.settings.paymentsAuto.put(toSettings(d));
      onSaved(res);
      return toForm(res);
    },
    t('console.settings.saved'),
  );
  const { draft, setDraft, errors } = form;
  const set = (patch: Partial<PaymentsAutoForm>) => setDraft((d) => ({ ...d, ...patch }));
  const problems = paymentsAutoProblems(draft);
  const problem = (k: string) => {
    if (errors[k]) return fieldErrorText(t, errors[k]);
    const local = problems[k];
    if (!local) return undefined;
    return t(local === 'limit_invalid' ? 'console.payAuto.limitInvalid' : local === 'reads_invalid' ? 'console.payAuto.readsInvalid' : local === 'budget_invalid' ? 'console.payAuto.budgetInvalid' : 'console.payAuto.hoursInvalid');
  };
  const anyAuto = draft.autoInstapay || draft.autoVodafone;
  const blocked = Object.keys(problems).length > 0;

  return (
    <div className="flex flex-col gap-5">
      <Section title={t('console.payAuto.title')} description={t('console.payAuto.subtitle')}>
        <div className="flex flex-col">
          <SwitchRow id="pa-read" label={t('console.payAuto.read')} hint={t('console.payAuto.readHint')} checked={draft.read} onChange={(v) => set({ read: v })} disabled={!canEdit}>
            {draft.read && (
              <div className="mt-3 flex flex-col gap-3.5 ps-0.5">
                <div>
                  <div id="pa-reader-label" className="text-[13.5px] font-semibold text-ink">
                    {t('console.payAuto.reader')}
                  </div>
                  <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('console.payAuto.readerHint')}</p>
                  <Segmented
                    className="mt-2"
                    value={draft.reader}
                    onChange={(v) => canEdit && set({ reader: v })}
                    options={[
                      { value: 'workers_ai' as const, label: t('console.payAuto.readerWorkers') },
                      { value: 'anthropic' as const, label: t('console.payAuto.readerAnthropic') },
                      { value: 'off' as const, label: t('console.payAuto.readerOff') },
                    ]}
                  />
                </div>
                <NumberField id="pa-reads" label={t('console.payAuto.readsPerHour')} hint={t('console.payAuto.readsPerHourHint')} value={draft.readsPerHour} onChange={(v) => set({ readsPerHour: v })} error={problem('readsPerHour')} disabled={!canEdit} />
                <NumberField id="pa-ai-daily" label={t('console.payAuto.aiDaily')} hint={t('console.payAuto.aiDailyHint')} unit={t('console.payAuto.usd')} mode="decimal" value={draft.aiDaily} onChange={(v) => set({ aiDaily: v })} error={problem('aiDaily')} disabled={!canEdit} />
              </div>
            )}
          </SwitchRow>
          <SwitchRow id="pa-insta" label={t('console.payAuto.autoInstapay')} hint={t('console.payAuto.autoHint')} checked={draft.autoInstapay} onChange={(v) => set({ autoInstapay: v })} disabled={!canEdit} />
          <SwitchRow id="pa-voda" label={t('console.payAuto.autoVodafone')} checked={draft.autoVodafone} onChange={(v) => set({ autoVodafone: v })} disabled={!canEdit} />
          <SwitchRow id="pa-dry" label={t('console.payAuto.dryRun')} hint={t('console.payAuto.dryRunHint')} checked={draft.dryRun} onChange={(v) => set({ dryRun: v })} disabled={!canEdit} />
          <SwitchRow id="pa-first" label={t('console.payAuto.holdFirst')} hint={t('console.payAuto.holdFirstHint')} checked={draft.holdFirst} onChange={(v) => set({ holdFirst: v })} disabled={!canEdit} />
          <SwitchRow
            id="pa-hold"
            label={t('console.payAuto.holdAbove')}
            hint={t('console.payAuto.holdAboveHint')}
            checked={draft.holdOn}
            onChange={(v) => set({ holdOn: v, holdAbove: v ? (draft.holdAbove ?? DEFAULT_HOLD_ABOVE) : draft.holdAbove })}
            disabled={!canEdit}
          >
            {draft.holdOn && <MoneyInput id="pa-hold-amount" className="mt-2 max-w-56" label={t('console.payAuto.amount')} value={draft.holdAbove} onChange={(v) => set({ holdAbove: v })} error={problem('holdAbove')} disabled={!canEdit} />}
          </SwitchRow>
          <SwitchRow
            id="pa-cap"
            label={t('console.payAuto.dailyCap')}
            hint={t('console.payAuto.dailyCapHint')}
            checked={draft.capOn}
            onChange={(v) => set({ capOn: v, dailyCap: v ? (draft.dailyCap ?? DEFAULT_DAILY_CAP) : draft.dailyCap })}
            disabled={!canEdit}
          >
            {draft.capOn && <MoneyInput id="pa-cap-amount" className="mt-2 max-w-56" label={t('console.payAuto.amount')} value={draft.dailyCap} onChange={(v) => set({ dailyCap: v })} error={problem('dailyCap')} disabled={!canEdit} />}
          </SwitchRow>

          <div className="border-t border-line py-3.5">
            <div id="pa-undo-label" className="text-[14.5px] font-semibold text-ink">
              {t('console.payAuto.undoDays')}
            </div>
            <Segmented
              className="mt-2"
              value={String(draft.undoDays) as '1' | '3' | '7'}
              onChange={(v) => canEdit && set({ undoDays: Number(v) as 1 | 3 | 7 })}
              options={UNDO_CHOICES.map((d) => ({ value: String(d) as '1' | '3' | '7', label: t('console.payAuto.undoDay', { count: d }) }))}
            />
          </div>

          <div className="border-t border-line pt-3.5">
            <label htmlFor="pa-hours" className="block text-[14.5px] font-semibold text-ink">
              {t('console.payAuto.recentHours')}
            </label>
            <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('console.payAuto.recentHoursHint')}</p>
            <div className="relative mt-2 max-w-40">
              <Input
                id="pa-hours"
                type="text"
                inputMode="numeric"
                dir="ltr"
                autoComplete="off"
                disabled={!canEdit}
                value={draft.recentHours}
                onChange={(e) => set({ recentHours: e.target.value })}
                aria-invalid={!!problem('recentHours')}
                className={cx('h-11 pe-16 tnum rtl:text-right', problem('recentHours') && '!border-danger')}
              />
              <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-[13px] font-semibold text-ink-3">{t('console.payAuto.hours')}</span>
            </div>
            {problem('recentHours') && (
              <p role="alert" className="mt-1 text-[12.5px] font-medium text-danger">
                {problem('recentHours')}
              </p>
            )}
          </div>
        </div>

        {anyAuto && (draft.dryRun ? <Callout className="mt-4">{t('console.payAuto.dryNote')}</Callout> : <Callout tone="warn" className="mt-4">{t('console.payAuto.liveNote', { count: draft.undoDays })}</Callout>)}

        {draft.read && <ReaderHealth refreshKey={saved.reader + saved.readsPerHour + saved.aiDaily} />}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-surface-2 p-3.5">
            <div className="text-[13.5px] font-bold text-ink">{t('console.payAuto.costsTitle')}</div>
            <p className="mt-1 text-[13px] leading-snug text-ink-3">{t('console.payAuto.costsBody')}</p>
          </div>
          <div className="rounded-xl bg-surface-2 p-3.5">
            <div className="text-[13.5px] font-bold text-ink">{t('console.payAuto.risksTitle')}</div>
            <p className="mt-1 text-[13px] leading-snug text-ink-3">{t('console.payAuto.risksBody')}</p>
          </div>
        </div>

        {canEdit && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className={cx('text-[13.5px] font-semibold', form.formError ? 'text-danger' : 'text-ink-3')} role="status" aria-live="polite">
              {form.formError ?? (form.dirty ? t('console.settings.unsaved') : '')}
            </p>
            <div className="flex gap-2">
              <Button variant="ghost" disabled={form.busy || !form.dirty} icon={<RotateCcw className="size-4" aria-hidden />} onClick={form.discard}>
                {t('console.settings.discard')}
              </Button>
              <Button variant="primary" loading={form.busy} disabled={!form.dirty || blocked} icon={<Save className="size-4" aria-hidden />} onClick={() => void form.submit()}>
                {t('common.save')}
              </Button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
