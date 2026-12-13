import { FieldBlock, FormFields } from '@/ui/formField';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import * as Tabs from '@radix-ui/react-tabs';
import { Archive, ArrowDown, ArrowUp, Check, CalendarClock, HeartHandshake, Infinity as InfinityIcon, Pencil, Plus, RotateCcw, Trash2, Users, Wallet } from 'lucide-react';
import type { AdminPackDto, AdminPlanDto, LicenceFormat } from '@casecapture/shared';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, Segmented, Switch, Textarea, cx } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { Dialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { errorText, fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatEgp, formatNumber } from '../format';
import { pickText } from '../labels';
import { formatMoneyCents } from '@/features/billing/logic';
import { emptyPackForm, emptyPlanForm, formYearPool, moveCode, packFormToInput, packToForm, planFormToInput, planToForm, validatePackForm, validatePlanForm, yearPoolSummary, yearlySaving, type PackForm, type PlanForm, type YearPool } from '../plansLogic';
import { MoneyInput } from '../ui/MoneyInput';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';
import { can, useAdmin } from '../access';
import { CreditsGroup, EngagementGroup } from './settings/groups';
import { InvitesLog } from './InvitesLog';

const FORMATS: LicenceFormat[] = ['pptx', 'pdf', 'html'];

/** Track 1 — monthly plans and extra-case packs: prices, limits and features. Changes are live for new payments right away. */
function MonthlyTrack() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const plans = useLoader(() => adminApi.plans.list(), []);
  const packs = useLoader(() => adminApi.packs.list(), []);
  const [editPlan, setEditPlan] = useState<AdminPlanDto | 'new' | null>(null);
  const [editPack, setEditPack] = useState<AdminPackDto | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showPacks, setShowPacks] = useState(false);
  const [removing, setRemoving] = useState<{ kind: 'plan' | 'pack'; code: string; name: string } | null>(null);

  if (plans.error && !plans.data) return <ErrorState error={plans.error} onRetry={() => void plans.reload()} />;
  if (!plans.data) return <LoadingBlock rows={3} />;

  const move = async <T extends { code: string }>(kind: 'plan' | 'pack', list: T[], code: string, dir: -1 | 1) => {
    const order = moveCode(
      list.map((x) => x.code),
      code,
      dir,
    );
    setBusy(code);
    try {
      if (kind === 'plan') plans.setData(await adminApi.plans.order(order));
      else packs.setData(await adminApi.packs.order(order));
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const toggleActive = async (kind: 'plan' | 'pack', code: string, active: boolean) => {
    setBusy(code);
    try {
      if (kind === 'plan') {
        const saved = await (active ? adminApi.plans.restore(code) : adminApi.plans.archive(code));
        plans.setData((cur) => cur?.map((p) => (p.code === code ? { ...p, ...saved } : p)) ?? cur);
      } else {
        const saved = await (active ? adminApi.packs.restore(code) : adminApi.packs.archive(code));
        packs.setData((cur) => cur?.map((p) => (p.code === code ? saved : p)) ?? cur);
      }
      toast(t(active ? 'console.plans.restored' : 'console.plans.archived'), { tone: 'ok' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[13.5px] text-ink-3">{t('console.plans.monthlyHint')}</p>
        <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditPlan('new')}>
          {t('console.plans.newPlan')}
        </Button>
      </div>

      <ul className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {plans.data.map((p, i, all) => (
          <li key={p.code}>
            <Card className={cx('flex h-full flex-col p-4 sm:p-5', !p.active && 'opacity-75')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[18px] font-bold text-ink">{pickText(p.name, lang)}</h3>
                  <p dir="ltr" className="text-start text-[12.5px] text-ink-3 rtl:text-right">
                    {p.code}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                  {p.badge === 'popular' && <Badge tone="accent">{t('plans.popular')}</Badge>}
                  {!p.active && <Badge tone="warn">{t('console.plans.archivedTag')}</Badge>}
                </div>
              </div>
              <p className="mt-2 min-h-10 text-[13.5px] leading-snug text-ink-3">{pickText(p.description, lang) || t('console.plans.noDescription')}</p>
              <div className={cx('mt-3 grid gap-3', p.priceYearly !== null && 'grid-cols-2')}>
                <div className="rounded-xl bg-surface-2 p-3">
                  <div className="text-[12px] font-semibold text-ink-3">{t('subscription.monthly')}</div>
                  <div className="text-[18px] font-bold text-ink tnum">{formatEgp(p.priceMonthly, lang)}</div>
                </div>
                {p.priceYearly !== null && (
                  <div className="rounded-xl bg-surface-2 p-3">
                    <div className="text-[12px] font-semibold text-ink-3">{t('subscription.yearly')}</div>
                    <div className="text-[18px] font-bold text-ink tnum">{formatEgp(p.priceYearly, lang)}</div>
                    <YearLine pool={yearPoolSummary(p)} lang={lang} className="mt-1" />
                  </div>
                )}
              </div>
              <dl className="mt-3 flex flex-col gap-1.5 text-[13.5px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-3">{t('console.plans.casesPerMonth')}</dt>
                  <dd className="inline-flex items-center gap-1 font-semibold text-ink tnum">{p.casesPerMonth === null ? <><InfinityIcon className="size-4" aria-hidden />{t('console.plans.unlimited')}</> : formatNumber(p.casesPerMonth, lang)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-3">{t('console.plans.formats')}</dt>
                  <dd className="flex gap-1">{p.features.formats.map((f) => <Badge key={f}>{f.toUpperCase()}</Badge>)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-3">{t('console.plans.devices')}</dt>
                  <dd className="font-semibold text-ink tnum">{p.features.maxDevices}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-3">{t('console.plans.subscribers')}</dt>
                  <dd className="inline-flex items-center gap-1 font-semibold text-ink tnum">
                    <Users className="size-4 text-ink-3" aria-hidden />
                    {formatNumber(p.activeSubscribers, lang)}
                  </dd>
                </div>
              </dl>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <Button size="sm" variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditPlan(p)}>
                  {t('common.edit')}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy === p.code} icon={p.active ? <Archive className="size-4" aria-hidden /> : <RotateCcw className="size-4" aria-hidden />} onClick={() => void toggleActive('plan', p.code, !p.active)}>
                  {p.active ? t('console.plans.archive') : t('console.plans.restore')}
                </Button>
                <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden />} disabled={busy === p.code} onClick={() => setRemoving({ kind: 'plan', code: p.code, name: pickText(p.name, lang) })}>
                  {t('console.plans.remove')}
                </Button>
                <span className="ms-auto flex gap-1">
                  <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:min-w-11" aria-label={t('console.plans.moveUp', { name: pickText(p.name, lang) })} disabled={i === 0 || busy !== null} onClick={() => void move('plan', all, p.code, -1)}>
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:min-w-11" aria-label={t('console.plans.moveDown', { name: pickText(p.name, lang) })} disabled={i === all.length - 1 || busy !== null} onClick={() => void move('plan', all, p.code, 1)}>
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                </span>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {plans.data.length === 0 && (
        <Card>
          <EmptyState title={t('console.plans.empty')} action={<Button variant="primary" onClick={() => setEditPlan('new')}>{t('console.plans.newPlan')}</Button>} />
        </Card>
      )}

      <SectionFold
        variant="plain"
        level={3}
        open={showPacks}
        onOpenChange={setShowPacks}
        bodyId="packs-advanced"
        title={t('console.plans.advanced')}
        summary={t('console.plans.advancedPacks')}
        {...(packs.data && packs.data.length > 0 ? { count: packs.data.length } : {})}
        toggleWord={{ open: t('console.plans.advancedHide'), closed: t('console.plans.advancedShow') }}
        className="rounded-[var(--radius)] border border-line bg-surface"
        buttonClassName="min-h-12 px-4 py-2.5"
        bodyClassName="border-t border-line p-4"
      >
      <Section
        title={t('console.packs.title')}
        description={t('console.packs.subtitle')}
        actions={
          <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditPack('new')}>
            {t('console.packs.newPack')}
          </Button>
        }
      >
        {packs.error && !packs.data ? (
          <ErrorState error={packs.error} onRetry={() => void packs.reload()} />
        ) : !packs.data ? (
          <LoadingBlock rows={1} />
        ) : packs.data.length === 0 ? (
          <EmptyState title={t('console.packs.empty')} />
        ) : (
          <ul className="divide-y divide-line">
            {packs.data.map((p, i, all) => (
              <li key={p.code} className={cx('flex flex-wrap items-center gap-3 py-3', !p.active && 'opacity-70')}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-bold text-ink">{pickText(p.name, lang)}</span>
                    {!p.active && <Badge tone="warn">{t('console.plans.archivedTag')}</Badge>}
                  </div>
                  <p className="text-[13px] text-ink-3">
                    {t('console.packs.summary', { cases: formatNumber(p.cases, lang), price: formatEgp(p.price, lang) })} · <span dir="ltr">{p.code}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:min-w-11" aria-label={t('console.plans.moveUp', { name: pickText(p.name, lang) })} disabled={i === 0 || busy !== null} onClick={() => void move('pack', all, p.code, -1)}>
                    <ArrowUp className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" className="!px-2 pointer-coarse:min-w-11" aria-label={t('console.plans.moveDown', { name: pickText(p.name, lang) })} disabled={i === all.length - 1 || busy !== null} onClick={() => void move('pack', all, p.code, 1)}>
                    <ArrowDown className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditPack(p)}>
                    {t('common.edit')}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === p.code} onClick={() => void toggleActive('pack', p.code, !p.active)}>
                    {p.active ? t('console.plans.archive') : t('console.plans.restore')}
                  </Button>
                  <Button size="sm" variant="danger" icon={<Trash2 className="size-4" aria-hidden />} disabled={busy === p.code} onClick={() => setRemoving({ kind: 'pack', code: p.code, name: pickText(p.name, lang) })}>
                    {t('console.plans.remove')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      </SectionFold>

      <ConfirmWithReason
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing ? t(removing.kind === 'plan' ? 'console.plans.removePlanTitle' : 'console.plans.removePackTitle', { name: removing.name }) : ''}
        description={t('console.plans.removeBody')}
        confirmLabel={t('console.plans.remove')}
        danger
        reason="none"
        onConfirm={async () => {
          if (!removing) return;
          if (removing.kind === 'plan') {
            await adminApi.plans.remove(removing.code);
            plans.setData((cur) => cur?.filter((p) => p.code !== removing.code) ?? cur);
          } else {
            await adminApi.packs.remove(removing.code);
            packs.setData((cur) => cur?.filter((p) => p.code !== removing.code) ?? cur);
          }
          toast(t('console.plans.removed'), { tone: 'ok' });
        }}
      />
      <PlanEditor
        target={editPlan}
        onClose={() => setEditPlan(null)}
        onSaved={(saved, created) => {
          plans.setData((cur) => (created ? [...(cur ?? []), saved] : (cur ?? []).map((p) => (p.code === saved.code ? saved : p))));
          toast(t(created ? 'console.plans.created' : 'console.plans.saved'), { tone: 'ok' });
        }}
      />
      <PackEditor
        target={editPack}
        onClose={() => setEditPack(null)}
        onSaved={(saved, created) => {
          packs.setData((cur) => (created ? [...(cur ?? []), saved] : (cur ?? []).map((p) => (p.code === saved.code ? saved : p))));
          toast(t(created ? 'console.packs.created' : 'console.packs.saved'), { tone: 'ok' });
        }}
      />
    </div>
  );
}

/* ------------------------------ editors ------------------------------ */

function FieldError({ code }: { code?: string }) {
  const { t } = useTranslation();
  return code ? (
    <p role="alert" className="text-[12.5px] font-medium text-danger">
      {fieldErrorText(t, code)}
    </p>
  ) : null;
}

function PlanEditor({ target, onClose, onSaved }: { target: AdminPlanDto | 'new' | null; onClose: () => void; onSaved: (p: AdminPlanDto, created: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const creating = target === 'new';
  const [form, setForm] = useState<PlanForm>(emptyPlanForm());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewLang, setPreviewLang] = useState<'en' | 'ar'>(i18n.language === 'ar' ? 'ar' : 'en');
  const set = <K extends keyof PlanForm>(key: K, value: PlanForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    if (target) {
      setForm(target === 'new' ? emptyPlanForm() : planToForm(target));
      setErrors({});
      setFormError(null);
      setBusy(false);
    }
  }, [target]);

  const save = async () => {
    const problems = validatePlanForm(form, creating);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      setFormError(t('console.errors.fixFields'));
      return;
    }
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const input = planFormToInput(form);
      if (creating) {
        onSaved(await adminApi.plans.create(input), true);
      } else if (target) {
        const { code: _code, ...rest } = input;
        void _code;
        onSaved(await adminApi.plans.patch(target.code, rest), false);
      }
      onClose();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setFormError(saveErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const toggleFormat = (f: LicenceFormat) => set('formats', form.formats.includes(f) ? form.formats.filter((x) => x !== f) : [...form.formats, f]);
  const err = (k: string) => errors[k];
  const bad = (k: string) => (errors[k] ? '!border-danger' : undefined);

  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => !busy && !o && onClose()}
      title={creating ? t('console.plans.newPlan') : t('console.plans.editPlan', { name: target ? pickText(target.name, i18n.language) : '' })}
      description={t('console.plans.editHint')}
      size="xl"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 pt-2 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-4">
          {formError && <Callout tone="danger">{formError}</Callout>}
          {creating && (
            <Field label={t('console.plans.code')} htmlFor="plan-code" hint={t('console.plans.codeHint')}>
              <Input id="plan-code" dir="ltr" value={form.code} onChange={(e) => set('code', e.target.value.toLowerCase())} className={cx('rtl:text-right', bad('code'))} aria-invalid={!!err('code') || undefined} autoComplete="off" spellCheck={false} />
              <FieldError code={err('code')} />
            </Field>
          )}
          <FormFields max={2}>
            <FieldBlock label={t('console.plans.nameEn')} htmlFor="plan-name-en">
              <Input id="plan-name-en" dir="ltr" value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} className={cx('rtl:text-right', bad('nameEn'))} aria-invalid={!!err('nameEn') || undefined} />
              <FieldError code={err('nameEn')} />
            </FieldBlock>
            <FieldBlock label={t('console.plans.nameAr')} htmlFor="plan-name-ar">
              <Input id="plan-name-ar" dir="rtl" value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} className={bad('nameAr')} aria-invalid={!!err('nameAr') || undefined} />
              <FieldError code={err('nameAr')} />
            </FieldBlock>
            <FieldBlock label={t('console.plans.descEn')} htmlFor="plan-desc-en">
              <Textarea id="plan-desc-en" dir="ltr" value={form.descEn} maxLength={500} onChange={(e) => set('descEn', e.target.value)} className={cx('min-h-20 rtl:text-right', bad('descEn'))} />
              <FieldError code={err('descEn')} />
            </FieldBlock>
            <FieldBlock label={t('console.plans.descAr')} htmlFor="plan-desc-ar">
              <Textarea id="plan-desc-ar" dir="rtl" value={form.descAr} maxLength={500} onChange={(e) => set('descAr', e.target.value)} className={cx('min-h-20', bad('descAr'))} />
              <FieldError code={err('descAr')} />
            </FieldBlock>
          </FormFields>
          <FormFields max={2}>
            <MoneyInput label={t('console.plans.priceMonthly')} value={form.priceMonthly} onChange={(v) => set('priceMonthly', v)} error={err('priceMonthly') ? fieldErrorText(t, err('priceMonthly')) : undefined} />
            {form.offerYearly && <MoneyInput label={t('console.plans.priceYearly')} value={form.priceYearly} onChange={(v) => set('priceYearly', v)} error={err('priceYearly') ? fieldErrorText(t, err('priceYearly')) : undefined} />}
          </FormFields>
          <div className="rounded-xl border border-line p-3.5">
            <Switch checked={form.offerYearly} onChange={(v) => set('offerYearly', v)} label={t('console.plans.offerYearly')} />
            <p className="mt-1.5 text-[12.5px] text-ink-3">{t('console.plans.offerYearlyHint')}</p>
            {form.offerYearly && !form.unlimited && (
              <div className="mt-3 border-t border-line pt-3">
                <Field label={t('console.plans.yearlyBonus')} htmlFor="plan-yearly-bonus" hint={t('console.plans.yearlyBonusHint')} className="max-w-48">
                  <Input id="plan-yearly-bonus" type="number" min={0} inputMode="numeric" dir="ltr" value={form.yearlyBonusCases} onChange={(e) => set('yearlyBonusCases', e.target.value)} className={bad('yearlyBonusCases')} aria-invalid={!!err('yearlyBonusCases') || undefined} />
                  <FieldError code={err('yearlyBonusCases')} />
                </Field>
                <YearLine pool={formYearPool(form)} lang={i18n.language} className="mt-2" live />
              </div>
            )}
          </div>
          <div className="rounded-xl border border-line p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[14px] font-semibold text-ink">{t('console.plans.casesPerMonth')}</span>
              <Switch checked={form.unlimited} onChange={(v) => set('unlimited', v)} label={t('console.plans.unlimited')} />
            </div>
            {!form.unlimited && (
              <Field label={t('console.plans.casesNumber')} htmlFor="plan-cases" className="mt-3 max-w-40">
                <Input id="plan-cases" type="number" min={1} inputMode="numeric" dir="ltr" value={form.cases} onChange={(e) => set('cases', e.target.value)} className={bad('casesPerMonth')} aria-invalid={!!err('casesPerMonth') || undefined} />
                <FieldError code={err('casesPerMonth')} />
              </Field>
            )}
          </div>
          <fieldset className="rounded-xl border border-line p-3.5">
            <legend className="px-1 text-[14px] font-semibold text-ink">{t('console.plans.features')}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {FORMATS.map((f) => (
                <Checkbox key={f} checked={form.formats.includes(f)} onChange={() => toggleFormat(f)}>
                  {t(`exportPage.${f}`)}
                </Checkbox>
              ))}
            </div>
            <FieldError code={err('features.formats') ?? undefined} />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Switch checked={form.watermark} onChange={(v) => set('watermark', v)} label={t('console.plans.watermark')} />
              <Switch checked={form.branding} onChange={(v) => set('branding', v)} label={t('plans.branding')} />
              <Switch checked={form.templates} onChange={(v) => set('templates', v)} label={t('plans.templates')} />
              <Switch checked={form.driveBackup} onChange={(v) => set('driveBackup', v)} label={t('plans.driveBackup')} />
              <Switch checked={form.prioritySupport} onChange={(v) => set('prioritySupport', v)} label={t('plans.prioritySupport')} />
              <Switch checked={form.popular} onChange={(v) => set('popular', v)} label={t('console.plans.markPopular')} />
            </div>
            <Field label={t('console.plans.maxDevices')} htmlFor="plan-devices" className="mt-3 max-w-40">
              <Input id="plan-devices" type="number" min={1} inputMode="numeric" dir="ltr" value={form.maxDevices} onChange={(e) => set('maxDevices', e.target.value)} className={bad('features.maxDevices')} />
              <FieldError code={err('features.maxDevices')} />
            </Field>
            <Field label={t('console.plans.shareLinks')} htmlFor="plan-share-links" hint={t('console.plans.shareLinksHint')} className="mt-3 max-w-56">
              <Input id="plan-share-links" type="number" min={1} max={200} inputMode="numeric" dir="ltr" value={form.shareLinks} onChange={(e) => set('shareLinks', e.target.value)} className={bad('features.shareLinks')} />
              <FieldError code={err('features.shareLinks')} />
            </Field>
          </fieldset>
        </div>

        <div className="lg:sticky lg:top-0 lg:self-start">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-bold uppercase tracking-[0.05em] text-ink-3">{t('console.plans.preview')}</h3>
            <Segmented size="sm" value={previewLang} onChange={setPreviewLang} options={[{ value: 'en', label: 'EN' }, { value: 'ar', label: 'AR' }]} />
          </div>
          <PlanPreview form={form} lang={previewLang} />
        </div>
      </div>
    </Dialog>
  );
}

/** "1 year = 180 + 20 = 200 cases for EGP 1,000 (EGP 5.00 per case)": what one yearly payment gives. Nothing when there is no pool to show. */
function YearLine({ pool, lang, className, live }: { pool: YearPool | null; lang: string; className?: string; live?: boolean }) {
  const { t } = useTranslation();
  if (!pool) return null;
  const values = {
    count: pool.pool,
    base: formatNumber(pool.base, lang),
    bonus: formatNumber(pool.bonus, lang),
    pool: formatNumber(pool.pool, lang),
    price: formatEgp(pool.price, lang),
    perCase: formatMoneyCents(pool.perCase, lang),
    lng: lang,
  };
  return (
    <p className={cx('text-[12.5px] leading-snug text-ink-2 tnum', className)} aria-live={live ? 'polite' : undefined} data-testid="year-line">
      {t(pool.bonus > 0 ? 'console.plans.yearLineBonus' : 'console.plans.yearLine', values)}
    </p>
  );
}

/** A live copy of how the plan card looks to a dentist, in either language. */
function PlanPreview({ form, lang }: { form: PlanForm; lang: 'en' | 'ar' }) {
  const { t } = useTranslation();
  const name = (lang === 'ar' ? form.nameAr : form.nameEn) || t('console.plans.previewName');
  const desc = lang === 'ar' ? form.descAr : form.descEn;
  const saving = form.offerYearly ? yearlySaving(form.priceMonthly, form.priceYearly) : 0;
  const rows: { on: boolean; label: ReactNode }[] = [
    { on: true, label: form.unlimited ? t('plans.unlimited', { lng: lang }) : t('plans.casesPerMonth', { count: Number(form.cases) || 0, lng: lang }) },
    { on: true, label: form.formats.map((f) => f.toUpperCase()).join(' · ') || '—' },
    { on: !form.watermark, label: t('plans.noWatermark', { lng: lang }) },
    { on: form.branding, label: t('plans.branding', { lng: lang }) },
    { on: form.templates, label: t('plans.templates', { lng: lang }) },
    { on: form.driveBackup, label: t('plans.driveBackup', { lng: lang }) },
    { on: form.prioritySupport, label: t('plans.prioritySupport', { lng: lang }) },
  ];
  return (
    <Card dir={lang === 'ar' ? 'rtl' : 'ltr'} className={cx('p-4', form.popular && '!border-accent')}>
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[18px] font-bold text-ink">{name}</h4>
        {form.popular && <Badge tone="accent">{t('plans.popular', { lng: lang })}</Badge>}
      </div>
      {desc && <p className="mt-1 text-[13px] leading-snug text-ink-3">{desc}</p>}
      <div className="mt-3 text-[26px] font-bold tracking-[-0.02em] text-ink tnum">{form.priceMonthly === null ? '—' : formatEgp(form.priceMonthly, lang)}<span className="ms-1 text-[13px] font-medium text-ink-3">{t('plans.perMonth', { lng: lang })}</span></div>
      {form.offerYearly && (
        <div className="text-[13px] text-ink-2 tnum">
          {form.priceYearly === null ? '—' : formatEgp(form.priceYearly, lang)} {t('plans.perYear', { lng: lang })}
          {saving > 0 && <Badge tone="ok" className="ms-2">{t('plans.save', { percent: saving, lng: lang })}</Badge>}
        </div>
      )}
      {form.offerYearly && <YearLine pool={formYearPool(form)} lang={lang} className="mt-1" />}
      <ul className="mt-3 flex flex-col gap-1.5 border-t border-line pt-3 text-[13.5px]">
        {rows.map((r, i) => (
          <li key={i} className={cx('flex items-center gap-2', r.on ? 'text-ink' : 'text-ink-3 line-through')}>
            <Check className={cx('size-4 shrink-0', r.on ? 'text-ok' : 'opacity-30')} aria-hidden />
            {r.label}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function PackEditor({ target, onClose, onSaved }: { target: AdminPackDto | 'new' | null; onClose: () => void; onSaved: (p: AdminPackDto, created: boolean) => void }) {
  const { t, i18n } = useTranslation();
  const creating = target === 'new';
  const [form, setForm] = useState<PackForm>(emptyPackForm());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof PackForm>(key: K, value: PackForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  useEffect(() => {
    if (target) {
      setForm(target === 'new' ? emptyPackForm() : packToForm(target));
      setErrors({});
      setFormError(null);
      setBusy(false);
    }
  }, [target]);

  const save = async () => {
    const problems = validatePackForm(form, creating);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      setFormError(t('console.errors.fixFields'));
      return;
    }
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const input = packFormToInput(form);
      if (creating) onSaved(await adminApi.packs.create(input), true);
      else if (target) {
        const { code: _code, ...rest } = input;
        void _code;
        onSaved(await adminApi.packs.patch(target.code, rest), false);
      }
      onClose();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setFormError(saveErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  const bad = (k: string) => (errors[k] ? '!border-danger' : undefined);

  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => !busy && !o && onClose()}
      title={creating ? t('console.packs.newPack') : t('console.packs.editPack', { name: target ? pickText(target.name, i18n.language) : '' })}
      size="md"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        {formError && <Callout tone="danger">{formError}</Callout>}
        {creating && (
          <Field label={t('console.plans.code')} htmlFor="pack-code" hint={t('console.plans.codeHint')}>
            <Input id="pack-code" dir="ltr" value={form.code} onChange={(e) => set('code', e.target.value.toLowerCase())} className={cx('rtl:text-right', bad('code'))} autoComplete="off" spellCheck={false} />
            <FieldError code={errors.code} />
          </Field>
        )}
        <FormFields max={2}>
          <FieldBlock label={t('console.plans.nameEn')} htmlFor="pack-name-en">
            <Input id="pack-name-en" dir="ltr" value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} className={cx('rtl:text-right', bad('nameEn'))} />
            <FieldError code={errors.nameEn} />
          </FieldBlock>
          <FieldBlock label={t('console.plans.nameAr')} htmlFor="pack-name-ar">
            <Input id="pack-name-ar" dir="rtl" value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} className={bad('nameAr')} />
            <FieldError code={errors.nameAr} />
          </FieldBlock>
          <FieldBlock label={t('console.packs.cases')} htmlFor="pack-cases">
            <Input id="pack-cases" type="number" min={1} inputMode="numeric" dir="ltr" value={form.cases} onChange={(e) => set('cases', e.target.value)} className={bad('cases')} />
            <FieldError code={errors.cases} />
          </FieldBlock>
          <MoneyInput label={t('console.packs.price')} value={form.price} onChange={(v) => set('price', v)} error={errors.price ? fieldErrorText(t, errors.price) : undefined} />
        </FormFields>
        <p className="text-[13px] text-ink-3">
          {t('console.packs.preview', { cases: Number(form.cases) || 0, price: form.price === null ? '—' : formatEgp(form.price, i18n.language) })}
        </p>
      </div>
    </Dialog>
  );
}

type Track = 'monthly' | 'wallet' | 'engagement';

/**
 * Plans & packs has TWO TRACKS a dentist can choose from, each with its own rules and numbers:
 *  - Monthly plans: a fixed number of cases every month (plus extra-case packs).
 *  - Wallet (pay as you go): top up credit, each case costs a set price, bonus tiers reward bigger top-ups.
 */
export default function Plans() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [q, patchQ] = useUrlState({ track: 'monthly', view: 'settings', status: '', inviter: '' });
  const track: Track = q.track === 'wallet' ? 'wallet' : q.track === 'engagement' ? 'engagement' : 'monthly';
  const permissions = useAdmin((s) => s.me?.permissions);
  const canEdit = can(permissions, 'settings.edit');
  const canSeeInvites = can(permissions, 'users.view');
  const giftsView: 'settings' | 'invites' = q.view === 'invites' && canSeeInvites ? 'invites' : 'settings';
  const plans = useLoader(() => adminApi.plans.list(), []);
  const settings = useLoader(() => adminApi.settings.get(), []);
  const overview = useLoader(() => adminApi.overview(), []);

  const subscribers = plans.data?.reduce((n, p) => n + p.activeSubscribers, 0);
  const credits = settings.data?.credits;
  const engagement = settings.data?.engagement;
  const wallet = overview.data?.wallet;
  const dash = '—';

  const cards: { id: Track; icon: ReactNode; title: string; hint: string; stats: { label: string; value: string }[]; status?: { on: boolean; label: string } }[] = [
    {
      id: 'monthly',
      icon: <CalendarClock className="size-5" aria-hidden />,
      title: t('console.plans.trackMonthly'),
      hint: t('console.plans.trackMonthlyHint'),
      stats: [
        { label: t('console.plans.statPlans'), value: plans.data ? formatNumber(plans.data.filter((p) => p.active).length, lang) : dash },
        { label: t('console.plans.subscribers'), value: subscribers === undefined ? dash : formatNumber(subscribers, lang) },
      ],
    },
    {
      id: 'wallet',
      icon: <Wallet className="size-5" aria-hidden />,
      title: t('console.plans.trackWallet'),
      hint: t('console.plans.trackWalletHint'),
      status: credits ? { on: credits.enabled, label: credits.enabled ? t('console.plans.on') : t('console.plans.off') } : undefined,
      stats: [
        { label: t('console.settings.creditsPrice'), value: credits ? formatEgp(credits.pricePerCase, lang) : dash },
        { label: t('console.plans.statHeld'), value: wallet ? formatEgp(wallet.balanceHeld, lang) : dash },
        { label: t('console.plans.statTopups'), value: wallet ? formatEgp(wallet.topupRevenueThisMonth, lang) : dash },
      ],
    },
    {
      id: 'engagement',
      icon: <HeartHandshake className="size-5" aria-hidden />,
      title: t('console.plans.trackEngagement'),
      hint: t('console.plans.trackEngagementHint'),
      status: engagement ? (() => { const on = engagement.celebrations || engagement.levels.enabled || engagement.referrals.enabled || engagement.checklist || engagement.monthlySummary; return { on, label: on ? t('console.plans.on') : t('console.plans.off') }; })() : undefined,
      stats: [],
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('console.plans.title')} subtitle={t('console.plans.subtitle')} />

      <Tabs.Root value={track} onValueChange={(v) => patchQ({ track: v })}>
        <Tabs.List aria-label={t('console.plans.tracks')} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-3">
          {cards.map((c) => (
            <Tabs.Trigger
              key={c.id}
              value={c.id}
              className={cx(
                'flex min-h-11 flex-col gap-3 rounded-[var(--radius)] border bg-surface p-4 text-start transition-[border-color,box-shadow,background-color] duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                track === c.id ? 'border-accent bg-accent-soft/40 ring-2 ring-accent/25' : 'border-line hover:border-ink-4',
              )}
            >
              <span className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', track === c.id ? 'bg-accent text-white' : 'bg-surface-2 text-ink-2')}>{c.icon}</span>
                <span className="min-w-[10rem] flex-1">
                  <span className="block text-[16px] font-bold text-ink">{c.title}</span>
                  <span className="block text-[12.5px] text-ink-3">{c.hint}</span>
                </span>
                {c.status && <Badge tone={c.status.on ? 'ok' : 'neutral'}>{c.status.label}</Badge>}
              </span>
              <span className="flex flex-wrap gap-x-6 gap-y-1.5">
                {c.stats.map((st) => (
                  <span key={st.label} className="flex flex-col">
                    <span className="text-[11.5px] font-semibold uppercase tracking-wide text-ink-3">{st.label}</span>
                    <span className="text-[17px] font-bold text-ink tnum">{st.value}</span>
                  </span>
                ))}
              </span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="monthly" className="mt-6 focus-visible:outline-none">
          <MonthlyTrack />
        </Tabs.Content>

        <Tabs.Content value="wallet" className="mt-6 focus-visible:outline-none">
          {settings.error && !settings.data ? (
            <ErrorState error={settings.error} onRetry={() => void settings.reload()} />
          ) : !settings.data ? (
            <LoadingBlock rows={3} />
          ) : (
            <CreditsGroup settings={settings.data} onSaved={(latest) => { settings.setData(latest); void overview.reload(); }} canEdit={canEdit} />
          )}
        </Tabs.Content>

        <Tabs.Content value="engagement" className="mt-6 focus-visible:outline-none">
          {canSeeInvites && (
            <Segmented
              value={giftsView}
              onChange={(view) => patchQ({ view })}
              className="mb-5"
              options={[
                { value: 'settings', label: t('console.plans.giftsSettings') },
                { value: 'invites', label: t('console.plans.giftsInvites') },
              ]}
            />
          )}
          {giftsView === 'invites' ? (
            <InvitesLog status={q.status} inviter={q.inviter} onFilter={(patch) => patchQ(patch)} />
          ) : settings.error && !settings.data ? (
            <ErrorState error={settings.error} onRetry={() => void settings.reload()} />
          ) : !settings.data ? (
            <LoadingBlock rows={3} />
          ) : (
            <EngagementGroup settings={settings.data} onSaved={(latest) => settings.setData(latest)} canEdit={canEdit} />
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
