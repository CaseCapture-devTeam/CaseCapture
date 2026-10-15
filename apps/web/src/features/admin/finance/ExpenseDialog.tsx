import { FieldBlock, FormFields } from '@/ui/formField';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Plus, Save } from 'lucide-react';
import { EXPENSE_KINDS, FINANCE_CURRENCIES, MARKETING_CHANNELS, categoryInputSchema, type FinanceCategoryDto, type FinanceCurrency, type FinanceExpenseDto } from '@casecapture/shared';
import { Button, Field, Input, Segmented, cx, inputCls } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useAutoFocus } from '@/lib/hooks';
import { adminApi } from '../api';
import { errorText, fieldErrorsOf } from '../errors';
import { buildExpenseInput, emptyExpenseForm, formFromExpense, todayIso, type ExpenseForm } from '../financeLogic';
import { Callout } from '../ui/States';
import { AmountInput } from './AmountInput';

const NEW_GROUP = '__new__';

/** The problem codes the form can show under a field (each has a sentence under `console.finance.err.*`). */
export const FINANCE_FIELD_CODES = ['title_required', 'title_too_long', 'category_required', 'category_invalid', 'kind_invalid', 'currency_invalid', 'amount_invalid', 'date_invalid', 'ends_before_start', 'note_too_long', 'channel_invalid', 'name_required', 'name_too_long', 'rate_invalid', 'form'] as const;

/** The sentence for a field problem code (the shared schemas' codes); anything unknown gets the general "check the fields" line. */
export const financeFieldError = (t: TFunction, code: string): string =>
  t(`console.finance.err.${code}`, { defaultValue: t('console.finance.err.form') });

/**
 * Add or edit one expense: what it is for, its group (or a new one), how often it repeats, the amount in pounds or dollars, when it starts and
 * ends, and a note. The form is checked with the shared schema before it is sent (the server checks again). Saving closes the dialog and the
 * page reloads every number.
 */
export function ExpenseDialog({
  open,
  onClose,
  editing,
  preset,
  categories,
  defaultCurrency,
  onSaved,
  onCategoryAdded,
}: {
  open: boolean;
  onClose: () => void;
  /** An expense being changed; null = a new one. */
  editing: FinanceExpenseDto | null;
  /** Starting values for a new expense (typing the real invoice for a usage-meter line). */
  preset?: Partial<ExpenseForm> | null;
  categories: FinanceCategoryDto[];
  defaultCurrency: FinanceCurrency;
  onSaved: () => void;
  onCategoryAdded: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const autoFocus = useAutoFocus();
  const [form, setForm] = useState<ExpenseForm>(() => emptyExpenseForm(todayIso(), defaultCurrency));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<FinanceCategoryDto[]>([]);
  const [groupEn, setGroupEn] = useState('');
  const [groupAr, setGroupAr] = useState('');
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const base = emptyExpenseForm(todayIso(), defaultCurrency, categories.find((c) => c.id === 'server')?.id ?? categories[0]?.id ?? '');
    setForm(editing ? formFromExpense(editing) : { ...base, ...(preset ?? {}) });
    setErrors({});
    setProblem(null);
    setBusy(false);
    setGroupEn('');
    setGroupAr('');
    setGroupError(null);
    // the form starts over only when the dialog opens (not when the list of groups reloads underneath it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, preset, defaultCurrency]);

  const all = useMemo(() => [...categories, ...added.filter((a) => !categories.some((c) => c.id === a.id))], [categories, added]);
  const nameOf = (c: FinanceCategoryDto) => (lang === 'ar' ? c.nameAr || c.nameEn : c.nameEn);
  const newMode = form.category === NEW_GROUP;
  const set = <K extends keyof ExpenseForm>(key: K, value: ExpenseForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (key in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)) : e));
  };

  const addGroup = async () => {
    const parsed = categoryInputSchema.safeParse({ nameEn: groupEn, nameAr: groupAr || undefined });
    if (!parsed.success) {
      setGroupError(financeFieldError(t, parsed.error.issues[0]?.message ?? ''));
      return;
    }
    setGroupBusy(true);
    setGroupError(null);
    try {
      const created = await adminApi.finance.createCategory(parsed.data);
      setAdded((a) => [...a, created]);
      set('category', created.id);
      setGroupEn('');
      setGroupAr('');
      onCategoryAdded();
    } catch (e) {
      setGroupError(errorText(t, e));
    } finally {
      setGroupBusy(false);
    }
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    const built = buildExpenseInput(newMode ? { ...form, category: '' } : form);
    if (!built.ok) {
      setErrors(built.errors);
      setProblem(t('console.finance.err.form'));
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      if (editing) await adminApi.finance.updateExpense(editing.id, built.input);
      else await adminApi.finance.createExpense(built.input);
      toast(t('console.finance.expenses.savedToast'), { tone: 'ok' });
      onSaved();
      onClose();
    } catch (err) {
      const fields = fieldErrorsOf(err);
      if (Object.keys(fields).length > 0) {
        setErrors(fields);
        setProblem(t('console.finance.err.form'));
      } else setProblem(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  const fieldErr = (key: string) => (errors[key] ? financeFieldError(t, errors[key]) : undefined);
  const err = (id: string, text?: string) =>
    text ? (
      <p id={id} role="alert" className="text-[12.5px] font-medium text-danger">
        {text}
      </p>
    ) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && !o && onClose()}
      size="md"
      title={editing ? t('console.finance.dialog.editTitle') : t('console.finance.dialog.addTitle')}
      description={t('console.finance.dialog.body')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('console.finance.dialog.cancel')}
          </Button>
          <Button variant="primary" loading={busy} icon={<Save className="size-4" aria-hidden />} onClick={() => void submit()}>
            {t('console.finance.dialog.save')}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4 pt-2" onSubmit={(e) => void submit(e)} noValidate>
        <Field label={t('console.finance.dialog.name')} htmlFor="fx-title" hint={t('console.finance.dialog.nameHint')}>
          <Input id="fx-title" value={form.title} onChange={(e) => set('title', e.target.value)} autoFocus={autoFocus} aria-invalid={!!errors.title || undefined} aria-describedby={errors.title ? 'fx-title-err' : undefined} className={errors.title ? '!border-danger' : undefined} />
          {err('fx-title-err', fieldErr('title'))}
        </Field>

        <Field label={t('console.finance.dialog.group')} htmlFor="fx-group">
          <select
            id="fx-group"
            value={form.category}
            onChange={(e) => set('category', e.target.value)}
            aria-invalid={!!errors.category || undefined}
            aria-describedby={errors.category ? 'fx-group-err' : undefined}
            className={cx(inputCls, 'h-11 appearance-auto py-0', errors.category && '!border-danger')}
          >
            <option value="" disabled>
              {t('console.finance.dialog.pickGroup')}
            </option>
            {all.map((c) => (
              <option key={c.id} value={c.id}>
                {nameOf(c)}
              </option>
            ))}
            <option value={NEW_GROUP}>{t('console.finance.dialog.newGroup')}</option>
          </select>
          {err('fx-group-err', fieldErr('category'))}
        </Field>

        {newMode && (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2 p-3" data-finance="new-group">
            <Field label={t('console.finance.dialog.groupName')} htmlFor="fx-gname">
              <Input id="fx-gname" value={groupEn} onChange={(e) => setGroupEn(e.target.value)} />
            </Field>
            <Field label={t('console.finance.dialog.groupNameAr')} htmlFor="fx-gname-ar">
              <Input id="fx-gname-ar" dir="rtl" value={groupAr} onChange={(e) => setGroupAr(e.target.value)} />
            </Field>
            {groupError && (
              <p role="alert" className="text-[12.5px] font-medium text-danger">
                {groupError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={groupBusy} icon={<Plus className="size-4" aria-hidden />} onClick={() => void addGroup()}>
                {t('console.finance.dialog.groupAdd')}
              </Button>
              <Button variant="ghost" disabled={groupBusy} onClick={() => set('category', all[0]?.id ?? '')}>
                {t('console.finance.dialog.groupBack')}
              </Button>
            </div>
          </div>
        )}

        {form.category === 'marketing' && (
          <Field label={t('console.finance.dialog.channel')} htmlFor="fx-channel" hint={t('console.finance.dialog.channelHint')}>
            <select id="fx-channel" value={form.channel} onChange={(e) => set('channel', e.target.value as ExpenseForm['channel'])} className={cx(inputCls, 'h-11 appearance-auto py-0')}>
              <option value="">{t('console.finance.dialog.channelNone')}</option>
              {MARKETING_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {t(`console.marketing.channel.${c}`)}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label={t('console.finance.dialog.kind')} hint={t(`console.finance.dialog.kindHint.${form.kind}`)}>
          <div role="group" aria-label={t('console.finance.dialog.kind')}>
            <Segmented
              size="lg"
              className="w-full [&>button]:flex-1"
              value={form.kind}
              onChange={(v) => set('kind', v)}
              options={EXPENSE_KINDS.map((k) => ({ value: k, label: t(`console.finance.expenses.kind.${k}`) }))}
            />
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <AmountInput id="fx-amount" label={t('console.finance.dialog.amount')} value={form.amount} onChange={(v) => set('amount', v)} unit={form.currency} error={fieldErr('amount')} />
          <Field label={t('console.finance.dialog.currency')}>
            <div role="group" aria-label={t('console.finance.dialog.currency')}>
              <Segmented size="lg" value={form.currency} onChange={(v) => set('currency', v)} options={FINANCE_CURRENCIES.map((c) => ({ value: c, label: c }))} />
            </div>
          </Field>
        </div>

        <FormFields max={2}>
          <FieldBlock label={t('console.finance.dialog.startsOn')} htmlFor="fx-start">
            <Input id="fx-start" type="date" dir="ltr" value={form.startsOn} onChange={(e) => set('startsOn', e.target.value)} aria-invalid={!!errors.startsOn || undefined} className={cx('rtl:text-right', errors.startsOn && '!border-danger')} />
            {err('fx-start-err', fieldErr('startsOn'))}
          </FieldBlock>
          <FieldBlock label={t('console.finance.dialog.endsOn')} htmlFor="fx-end" hint={t('console.finance.dialog.endsHint')}>
            <Input id="fx-end" type="date" dir="ltr" value={form.endsOn} onChange={(e) => set('endsOn', e.target.value)} aria-invalid={!!errors.endsOn || undefined} className={cx('rtl:text-right', errors.endsOn && '!border-danger')} />
            {err('fx-end-err', fieldErr('endsOn'))}
          </FieldBlock>
        </FormFields>

        <Field label={t('console.finance.dialog.note')} htmlFor="fx-note">
          <Input id="fx-note" value={form.note} onChange={(e) => set('note', e.target.value)} aria-invalid={!!errors.note || undefined} className={errors.note ? '!border-danger' : undefined} />
          {err('fx-note-err', fieldErr('note'))}
        </Field>

        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {t('console.finance.dialog.save')}
        </button>
        <div role="alert">{problem && <Callout tone="danger">{problem}</Callout>}</div>
      </form>
    </Dialog>
  );
}
