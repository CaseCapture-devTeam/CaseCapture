import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Save } from 'lucide-react';
import { SCENARIO_NAME_MAX, scenarioInputSchema, type FinanceScenarioDto, type ScenarioInput } from '@casecapture/shared';
import { Button, Input, cx, inputCls } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';
import { egpToPiasters, piastersToEgp } from '../../format';
import { Callout } from '../../ui/States';
import { AmountInput } from '../AmountInput';

interface Form {
  name: string;
  price: string;
  plan: string;
  newPaying: string;
  extra: string;
}

const emptyForm = (): Form => ({ name: '', price: '', plan: '', newPaying: '', extra: '' });
const formOf = (s: FinanceScenarioDto): Form => ({
  name: s.name,
  price: s.inputs.pricePerCase === null ? '' : piastersToEgp(s.inputs.pricePerCase),
  plan: s.inputs.planPrice === null ? '' : piastersToEgp(s.inputs.planPrice),
  newPaying: s.inputs.newPayingPerMonth === null ? '' : String(s.inputs.newPayingPerMonth),
  extra: s.inputs.extraMonthlyCosts === null ? '' : piastersToEgp(s.inputs.extraMonthlyCosts),
});

/** The form as the request body; a box left empty means "as today" (null). A box with something the app cannot read is an error on that box. */
export function buildScenario(f: Form): { ok: true; input: ScenarioInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const money = (key: string, text: string): number | null => {
    if (text.trim() === '') return null;
    const v = egpToPiasters(text);
    if (v === null) errors[key] = 'scenario_invalid';
    return v;
  };
  const pricePerCase = money('price', f.price);
  const planPrice = money('plan', f.plan);
  const extra = money('extra', f.extra);
  let newPaying: number | null = null;
  if (f.newPaying.trim() !== '') {
    const v = Number(f.newPaying.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
    if (!Number.isInteger(v) || v < 0) errors.newPaying = 'scenario_invalid';
    else newPaying = v;
  }
  const parsed = scenarioInputSchema.safeParse({ name: f.name, inputs: { pricePerCase, planPrice, newPayingPerMonth: newPaying, extraMonthlyCosts: extra } });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.join('.');
      const key = path === 'name' ? 'name' : path.includes('pricePerCase') ? 'price' : path.includes('planPrice') ? 'plan' : path.includes('newPaying') ? 'newPaying' : 'extra';
      if (!(key in errors)) errors[key] = issue.message;
    }
  }
  return Object.keys(errors).length > 0 || !parsed.success ? { ok: false, errors } : { ok: true, input: parsed.data };
}

/** Save a what-if of the forecast: a name and any of the four things to change (left empty = as today). */
export function ScenarioDialog({ open, onClose, editing, onSaved }: { open: boolean; onClose: () => void; editing: FinanceScenarioDto | null; onSaved: (s: FinanceScenarioDto) => void }) {
  const { t } = useTranslation();
  const [form, setForm] = useState<Form>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setForm(editing ? formOf(editing) : emptyForm());
    setErrors({});
    setProblem(null);
    setBusy(false);
  }, [open, editing]);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const message = (key: string): string | undefined => (errors[key] ? t(`console.finance.smart.scenario.err.${errors[key]}`, { defaultValue: t('console.finance.smart.scenario.err.scenario_invalid') }) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const built = buildScenario(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const saved = editing ? await adminApi.finance.updateScenario(editing.id, built.input) : await adminApi.finance.createScenario(built.input);
      toast(t('console.finance.smart.scenario.saved'), { tone: 'ok' });
      onSaved(saved);
      onClose();
    } catch (err) {
      setProblem(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? t('console.finance.smart.scenario.editTitle') : t('console.finance.smart.scenario.newTitle')}
      description={t('console.finance.smart.scenario.intro')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="scenario-form" loading={busy} icon={<Save className="size-4" aria-hidden />}>
            {t('console.finance.smart.scenario.save')}
          </Button>
        </>
      }
    >
      <form id="scenario-form" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3.5" noValidate>
        {problem && <Callout tone="danger">{problem}</Callout>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="scenario-name" className="text-[13px] font-semibold text-ink-2">
            {t('console.finance.smart.scenario.name')}
          </label>
          <Input id="scenario-name" value={form.name} maxLength={SCENARIO_NAME_MAX} onChange={(e) => set({ name: e.target.value })} aria-invalid={errors.name ? true : undefined} placeholder={t('console.finance.smart.scenario.namePlaceholder')} />
          {errors.name && <p className="m-0 text-[12.5px] font-semibold text-danger">{message('name')}</p>}
        </div>
        <AmountInput id="scenario-price" label={t('console.finance.smart.scenario.price')} value={form.price} onChange={(v) => set({ price: v })} unit="EGP" error={message('price')} hint={t('console.finance.smart.scenario.asToday')} />
        <AmountInput id="scenario-plan" label={t('console.finance.smart.scenario.plan')} value={form.plan} onChange={(v) => set({ plan: v })} unit="EGP" error={message('plan')} hint={t('console.finance.smart.scenario.asToday')} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="scenario-new" className="text-[13px] font-semibold text-ink-2">
            {t('console.finance.smart.scenario.newPaying')}
          </label>
          <input id="scenario-new" inputMode="numeric" dir="ltr" value={form.newPaying} onChange={(e) => set({ newPaying: e.target.value })} className={cx(inputCls, 'max-w-[10rem]')} aria-invalid={errors.newPaying ? true : undefined} />
          <p className="m-0 text-[12.5px] text-ink-3">{errors.newPaying ? message('newPaying') : t('console.finance.smart.scenario.asToday')}</p>
        </div>
        <AmountInput id="scenario-extra" label={t('console.finance.smart.scenario.extra')} value={form.extra} onChange={(v) => set({ extra: v })} unit="EGP" error={message('extra')} hint={t('console.finance.smart.scenario.extraHint')} />
      </form>
    </Dialog>
  );
}
