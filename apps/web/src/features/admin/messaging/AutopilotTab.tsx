import { FieldBlock, FormFields } from '@/ui/formField';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Gift, MessageCircle, Pencil, RotateCcw, Save } from 'lucide-react';
import { AUTOPILOT_CTA_KINDS, AUTOPILOT_TEMPLATES, messagingSettingsSchema, type AutopilotKey, type AutopilotResponse, type AutopilotRuleDto, type MessagingSettings } from '@casecapture/shared';
import { Badge, Button, Field, Input, Segmented, Switch, Textarea, cx, inputCls } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { AnnouncementBanner, AnnouncementPopupPreview, PreviewFrame } from '@/features/announcements/views';
import { adminApi } from '../api';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatEgp, formatNumber } from '../format';
import { buildRulePatch, previewRule, ruleFormChanged, ruleFormFrom, ruleFormFromTemplate, ruleGiftCost, type RuleForm } from '../autopilotLogic';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { whatsappListLink } from '../whatsappLogic';

/**
 * Autopilot: the standing rules. Each card says in plain words "when ... -> show ...", has an on/off switch, an Edit button (text in
 * English and Arabic with the live preview, the button, how long to wait before showing it again, and - for the owner only - a gift with a
 * monthly limit) and what the rule did in the last 30 days. Everything starts switched off. The two groups of dentists who do not open the
 * app have no rule here: they are WhatsApp lists.
 */
export function AutopilotTab({ lang, isOwner, canWhatsapp }: { lang: string; isOwner: boolean; canWhatsapp: boolean }) {
  const { t } = useTranslation();
  const { data, error, reload } = useLoader(() => adminApi.messaging.autopilot.get(), []);
  const [editing, setEditing] = useState<AutopilotRuleDto | null>(null);
  const [confirmGift, setConfirmGift] = useState<AutopilotRuleDto | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const n = (v: number) => formatNumber(v, lang);

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <LoadingBlock rows={4} />;

  const apply = async (rule: AutopilotRuleDto, enabled: boolean) => {
    setBusy(rule.key);
    try {
      await adminApi.messaging.autopilot.patch(rule.key, { enabled });
      toast(enabled ? t('console.messaging.autopilot.switchedOn') : t('console.messaging.autopilot.switchedOff'), { tone: 'ok' });
      await reload();
    } catch (e) {
      toast(saveErrorText(t, e), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const toggle = (rule: AutopilotRuleDto, on: boolean) => {
    // Money is the owner's decision: switching ON a rule that gives a gift asks first, and is refused for anyone else.
    if (on && rule.giftCredits > 0) {
      if (!isOwner) return void toast(t('console.messaging.autopilot.ownerOnlyOn'), { tone: 'error' });
      return setConfirmGift(rule);
    }
    void apply(rule, on);
  };

  return (
    <div className="flex flex-col gap-6">
      <Callout>{t('console.messaging.autopilot.intro')}</Callout>

      <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 lg:grid-cols-2" data-autopilot-rules>
        {data.rules.map((rule) => (
          <RuleCard key={rule.key} rule={rule} lang={lang} data={data} busy={busy === rule.key} onToggle={(on) => toggle(rule, on)} onEdit={() => setEditing(rule)} n={n} />
        ))}
      </ul>

      <Section title={t('console.messaging.autopilot.whatsappOnlyTitle')} description={t('console.messaging.autopilot.whatsappOnlyBody')}>
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2" data-whatsapp-only>
          {data.whatsappOnly.map((w) => (
            <li key={w.id} className="flex flex-col rounded-[var(--radius)] border border-dashed border-line-strong bg-surface p-4" data-whatsapp-only-group={w.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14.5px] font-semibold text-ink">{t(`console.insights.opp.${w.id}.title`)}</h3>
                <Badge tone="neutral">{t('console.messaging.autopilot.whatsappOnlyBadge')}</Badge>
              </div>
              <p className="mt-1.5 text-[13px] text-ink-3">{t('console.messaging.autopilot.notInApp')}</p>
              <p className="mt-2 text-[22px] font-bold text-ink tnum">{t('console.insights.unit.dentists', { count: w.count, n: n(w.count) })}</p>
              {canWhatsapp && (
                <div className="mt-auto pt-3">
                  <Link to={whatsappListLink(w.id)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 text-[14px] font-semibold text-ink hover:bg-surface-2">
                    <MessageCircle className="size-4 text-ok" aria-hidden />
                    {t('console.messaging.autopilot.openWhatsapp')}
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Section>

      <LimitsCard settings={data.settings} onSaved={() => void reload()} />

      {editing && (
        <RuleEditor
          key={editing.key}
          rule={editing}
          lang={lang}
          isOwner={isOwner}
          pricePerCase={data.pricePerCase}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}

      {confirmGift && (
        <ConfirmWithReason
          open
          onOpenChange={(o) => !o && setConfirmGift(null)}
          reason="none"
          title={t('console.messaging.autopilot.confirmGiftTitle', { name: t(`console.messaging.autopilot.rule.${confirmGift.key}.title`) })}
          description={t('console.messaging.autopilot.confirmGiftBody', {
            credits: confirmGift.giftCredits,
            cap: n(confirmGift.monthlyGiftCap ?? 0),
            amount: formatEgp((ruleGiftCost({ giftCredits: String(confirmGift.giftCredits), monthlyGiftCap: String(confirmGift.monthlyGiftCap ?? 0) }, data.pricePerCase)?.monthlyMax ?? 0), lang),
          })}
          confirmLabel={t('console.messaging.autopilot.switchOn')}
          onConfirm={async () => {
            await adminApi.messaging.autopilot.patch(confirmGift.key, { enabled: true });
            toast(t('console.messaging.autopilot.switchedOn'), { tone: 'ok' });
            void reload();
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-[4.5rem]">
      <dt className="text-[12px] font-semibold text-ink-3">{label}</dt>
      <dd className="mt-0.5 text-[16px] font-bold text-ink tnum">{value}</dd>
    </div>
  );
}

function RuleCard({ rule, lang, data, busy, onToggle, onEdit, n }: { rule: AutopilotRuleDto; lang: string; data: AutopilotResponse; busy: boolean; onToggle: (on: boolean) => void; onEdit: () => void; n: (v: number) => string }) {
  const { t } = useTranslation();
  const invitesOff = rule.needsInvites && !data.referralsEnabled;
  const switchId = `autopilot-${rule.key}`;
  return (
    <li className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-autopilot-rule={rule.key} data-enabled={rule.enabled}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-ink">{t(`console.messaging.autopilot.rule.${rule.key}.title`)}</h3>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-2">
            <span className="font-semibold text-ink-3">{t('console.messaging.autopilot.when')} </span>
            {t(`console.messaging.autopilot.rule.${rule.key}.when`)}
          </p>
          <p className="mt-1 text-[13.5px] leading-relaxed text-ink-2">
            <span className="font-semibold text-ink-3">{t('console.messaging.autopilot.show')} </span>
            {t('console.messaging.autopilot.showLine', { display: t(`console.messaging.form.${rule.content.display === 'popup' ? 'popup' : 'banner'}`), title: lang === 'ar' ? rule.content.titleAr : rule.content.titleEn })}
          </p>
        </div>
        <Switch id={switchId} checked={rule.enabled} disabled={busy} onChange={onToggle} label={<span className="sr-only">{t('console.messaging.autopilot.switchLabel', { name: t(`console.messaging.autopilot.rule.${rule.key}.title`) })}</span>} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Badge tone={rule.enabled ? 'ok' : 'neutral'}>{rule.enabled ? t('console.messaging.autopilot.on') : t('console.messaging.autopilot.off')}</Badge>
        <Badge tone="neutral">{t('console.messaging.autopilot.audience', { count: rule.audienceCount, n: n(rule.audienceCount) })}</Badge>
        <Badge tone="neutral">{rule.giftCredits > 0 ? t('console.messaging.autopilot.onceEver') : t('console.messaging.autopilot.cooldown', { count: rule.cooldownDays, n: n(rule.cooldownDays) })}</Badge>
        {rule.giftCredits > 0 && (
          <Badge tone="warn">
            <Gift className="size-3" aria-hidden />
            {t('console.messaging.autopilot.giftBadge', { credits: rule.giftCredits, cap: n(rule.monthlyGiftCap ?? 0) })}
          </Badge>
        )}
        {rule.needsInvites && <Badge tone={invitesOff ? 'warn' : 'neutral'}>{invitesOff ? t('console.messaging.autopilot.invitesOff') : t('console.messaging.autopilot.needsInvites')}</Badge>}
        {!rule.isDefault && <Badge tone="accent">{t('console.messaging.autopilot.edited')}</Badge>}
      </div>

      <div className="mt-4 border-t border-line pt-3">
        <p className="text-[12px] font-semibold text-ink-3">{t('console.messaging.autopilot.last30')}</p>
        <dl className="m-0 mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
          <Stat label={t('console.messaging.col.delivered')} value={n(rule.stats.delivered)} />
          <Stat label={t('console.messaging.col.seen')} value={n(rule.stats.seen)} />
          <Stat label={t('console.messaging.col.clicked')} value={n(rule.stats.clicked)} />
          {rule.giftCredits > 0 && <Stat label={t('console.messaging.col.gifts')} value={`${n(rule.stats.gifted)} · ${formatEgp(rule.stats.giftTotal, lang)}`} />}
        </dl>
      </div>

      <div className="mt-4">
        <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={onEdit} aria-label={t('console.messaging.autopilot.editRule', { name: t(`console.messaging.autopilot.rule.${rule.key}.title`) })}>
          {t('console.messaging.autopilot.edit')}
        </Button>
      </div>
    </li>
  );
}

/* ------------------------------ limits ------------------------------ */

function LimitsCard({ settings, onSaved }: { settings: MessagingSettings; onSaved: () => void }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ frequencyHours: String(settings.frequencyHours), maxPopups: String(settings.maxPopups), maxBanners: String(settings.maxBanners), whatsappRecentDays: String(settings.whatsappRecentDays) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm({ frequencyHours: String(settings.frequencyHours), maxPopups: String(settings.maxPopups), maxBanners: String(settings.maxBanners), whatsappRecentDays: String(settings.whatsappRecentDays) }), [settings]);
  const dirty = Object.entries(form).some(([k, v]) => v !== String(settings[k as keyof MessagingSettings]));

  const save = async () => {
    const body = { frequencyHours: Number(form.frequencyHours), maxPopups: Number(form.maxPopups), maxBanners: Number(form.maxBanners), whatsappRecentDays: Number(form.whatsappRecentDays) };
    const parsed = messagingSettingsSchema.safeParse(body);
    if (!parsed.success || Object.values(form).some((v) => v.trim() === '')) {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(form)) if (v.trim() === '' || !messagingSettingsSchema.shape[k as keyof MessagingSettings].safeParse(Number(v)).success) next[k] = messagingSettingsSchema.shape[k as keyof MessagingSettings].safeParse(Number(v)).error?.issues[0]?.message ?? 'invalid';
      setErrors(next);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await adminApi.messaging.autopilot.saveSettings(parsed.data);
      toast(t('console.messaging.autopilot.limitsSaved'), { tone: 'ok' });
      onSaved();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      toast(saveErrorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const field = (key: keyof typeof form, label: string, hint?: string) => (
    <Field label={label} htmlFor={`limit-${key}`} hint={hint}>
      <Input id={`limit-${key}`} inputMode="numeric" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value.replace(/\D/g, '') })} aria-invalid={errors[key] ? true : undefined} className={cx('tnum', errors[key] && '!border-danger')} />
      {errors[key] && (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {fieldErrorText(t, errors[key]!)}
        </p>
      )}
    </Field>
  );
  return (
    <Section title={t('console.messaging.autopilot.limitsTitle')} description={t('console.messaging.autopilot.limitsDesc')}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-limits>
        {field('frequencyHours', t('console.messaging.autopilot.limitHours'))}
        {field('maxPopups', t('console.messaging.autopilot.limitPopups'))}
        {field('maxBanners', t('console.messaging.autopilot.limitBanners'))}
        {field('whatsappRecentDays', t('console.messaging.autopilot.limitRecent'), t('console.messaging.autopilot.limitRecentHint'))}
      </div>
      <div className="mt-4">
        <Button variant="primary" loading={busy} disabled={!dirty} icon={<Save className="size-4" aria-hidden />} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </div>
    </Section>
  );
}

/* ------------------------------ the editor ------------------------------ */

function RuleEditor({ rule, lang, isOwner, pricePerCase, onClose, onSaved }: { rule: AutopilotRuleDto; lang: string; isOwner: boolean; pricePerCase: number; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const original = ruleFormFrom(rule);
  const [form, setForm] = useState<RuleForm>(original);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [previewLang, setPreviewLang] = useState<'en' | 'ar'>(lang === 'ar' ? 'ar' : 'en');
  const key: AutopilotKey = rule.key;
  const built = buildRulePatch(form, { isOwner });
  const shown: Record<string, string> = { ...(touched && !built.ok ? built.errors : {}), ...errors };
  const set = <K extends keyof RuleForm>(k: K, v: RuleForm[K]) => {
    setForm({ ...form, [k]: v });
    setErrors({});
  };
  const cost = ruleGiftCost(form, pricePerCase);
  const pa = previewRule(form, { title: t('console.messaging.form.previewTitle'), body: t('console.messaging.form.previewBody') });
  const err = (path: string) =>
    shown[path] ? (
      <p role="alert" className="text-[12.5px] font-medium text-danger">
        {fieldErrorText(t, shown[path]!)}
      </p>
    ) : null;
  const bad = (path: string) => (shown[path] ? { 'aria-invalid': true as const, className: '!border-danger' } : {});

  const save = async () => {
    setTouched(true);
    setFormError(null);
    if (!built.ok) return;
    setBusy(true);
    try {
      await adminApi.messaging.autopilot.patch(key, built.body);
      toast(t('console.messaging.autopilot.saved'), { tone: 'ok' });
      onSaved();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setFormError(saveErrorText(t, e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      size="xl"
      title={t('console.messaging.autopilot.editorTitle', { name: t(`console.messaging.autopilot.rule.${key}.title`) })}
      description={t(`console.messaging.autopilot.rule.${key}.when`)}
      footer={
        <>
          <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} disabled={busy} onClick={() => setForm({ ...ruleFormFromTemplate(key), giftCredits: form.giftCredits, monthlyGiftCap: form.monthlyGiftCap })}>
            {t('console.messaging.autopilot.reset')}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ruleFormChanged(form, original)} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid items-start gap-5 pt-2 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-semibold text-ink-2">{t('console.messaging.form.display')}</span>
            <Segmented
              value={form.display}
              onChange={(d) => set('display', d)}
              options={[
                { value: 'banner', label: t('console.messaging.form.banner') },
                { value: 'popup', label: t('console.messaging.form.popup') },
              ]}
              className="self-start"
            />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t('console.messaging.form.titleEn')} htmlFor="rule-title-en">
              <Input id="rule-title-en" lang="en" dir="ltr" value={form.titleEn} maxLength={80} onChange={(e) => set('titleEn', e.target.value)} {...bad('content.titleEn')} />
              {err('content.titleEn')}
            </Field>
            <Field label={t('console.messaging.form.titleAr')} htmlFor="rule-title-ar">
              <Input id="rule-title-ar" lang="ar" dir="rtl" value={form.titleAr} maxLength={80} onChange={(e) => set('titleAr', e.target.value)} {...bad('content.titleAr')} />
              {err('content.titleAr')}
            </Field>
            <Field label={t('console.messaging.form.bodyEn')} htmlFor="rule-body-en">
              <Textarea id="rule-body-en" lang="en" dir="ltr" value={form.bodyEn} maxLength={600} onChange={(e) => set('bodyEn', e.target.value)} {...bad('content.bodyEn')} />
              {err('content.bodyEn')}
            </Field>
            <Field label={t('console.messaging.form.bodyAr')} htmlFor="rule-body-ar">
              <Textarea id="rule-body-ar" lang="ar" dir="rtl" value={form.bodyAr} maxLength={600} onChange={(e) => set('bodyAr', e.target.value)} {...bad('content.bodyAr')} />
              {err('content.bodyAr')}
            </Field>
          </div>
          <Switch id="rule-dismissible" checked={form.dismissible} onChange={(v) => set('dismissible', v)} label={t('console.messaging.form.dismissible')} />

          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t('console.messaging.form.ctaKind')} htmlFor="rule-cta">
              <select id="rule-cta" value={form.ctaKind} onChange={(e) => set('ctaKind', e.target.value as RuleForm['ctaKind'])} className={cx(inputCls, 'h-11 appearance-auto py-0 pe-2')}>
                <option value="none">{t('console.messaging.cta.none')}</option>
                {AUTOPILOT_CTA_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`console.messaging.cta.${k}`)}
                  </option>
                ))}
              </select>
            </Field>
            {form.ctaKind !== 'none' && (
              <>
                <Field label={t('console.messaging.form.labelEn')} htmlFor="rule-label-en" hint={t('console.messaging.form.labelOptional')}>
                  <Input id="rule-label-en" lang="en" dir="ltr" value={form.labelEn} maxLength={40} onChange={(e) => set('labelEn', e.target.value)} />
                </Field>
                <Field label={t('console.messaging.form.labelAr')} htmlFor="rule-label-ar">
                  <Input id="rule-label-ar" lang="ar" dir="rtl" value={form.labelAr} maxLength={40} onChange={(e) => set('labelAr', e.target.value)} />
                </Field>
              </>
            )}
          </div>

          <Field label={t('console.messaging.autopilot.cooldownLabel')} htmlFor="rule-cooldown" hint={rule.giftCredits > 0 || Number(form.giftCredits) > 0 ? t('console.messaging.autopilot.cooldownGiftHint') : t('console.messaging.autopilot.cooldownHint')}>
            <Input id="rule-cooldown" inputMode="numeric" value={form.cooldownDays} onChange={(e) => set('cooldownDays', e.target.value.replace(/\D/g, ''))} {...bad('cooldownDays')} className={cx('max-w-40 tnum', shown.cooldownDays && '!border-danger')} />
            {err('cooldownDays')}
          </Field>

          <fieldset className="m-0 rounded-xl border border-line p-3.5" data-gift-section>
            <legend className="px-1.5 text-[13.5px] font-bold text-ink">
              <Gift className="me-1.5 inline size-4 align-text-bottom text-reward-text" aria-hidden />
              {t('console.messaging.autopilot.giftTitle')}
            </legend>
            {isOwner ? (
              <div className="flex flex-col gap-3">
                <p className="text-[12.5px] text-ink-3">{t('console.messaging.autopilot.giftHint')}</p>
                <FormFields max={2}>
                  <FieldBlock label={t('console.messaging.form.giftCredits')} htmlFor="rule-gift" hint={t('console.messaging.form.giftCreditsHint')}>
                    <Input id="rule-gift" inputMode="numeric" value={form.giftCredits} onChange={(e) => set('giftCredits', e.target.value.replace(/\D/g, ''))} {...bad('giftCredits')} className={cx('tnum', shown.giftCredits && '!border-danger')} />
                    {err('giftCredits')}
                  </FieldBlock>
                  <FieldBlock label={t('console.messaging.autopilot.monthlyCap')} htmlFor="rule-cap" hint={t('console.messaging.autopilot.monthlyCapHint')}>
                    <Input id="rule-cap" inputMode="numeric" value={form.monthlyGiftCap} onChange={(e) => set('monthlyGiftCap', e.target.value.replace(/\D/g, ''))} {...bad('monthlyGiftCap')} className={cx('tnum', shown.monthlyGiftCap && '!border-danger')} />
                    {err('monthlyGiftCap')}
                  </FieldBlock>
                </FormFields>
                {Number(form.giftCredits) > 0 && (
                  <p className="flex items-start gap-2.5 rounded-xl bg-reward-soft px-3.5 py-3 text-[14px] font-semibold leading-snug text-reward-text" data-cost-line role="status" aria-live="polite">
                    <Gift className="mt-0.5 size-5 shrink-0" aria-hidden />
                    {cost
                      ? t('console.messaging.autopilot.cost', {
                          credits: cost.credits,
                          each: formatEgp(cost.perDentist, lang).replace(/\s/g, ' '),
                          cap: formatNumber(cost.cap, lang),
                          month: formatEgp(cost.monthlyMax, lang).replace(/\s/g, ' '),
                        })
                      : pricePerCase <= 0
                        ? t('console.messaging.form.costNoPrice')
                        : t('console.messaging.autopilot.costUnknown')}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[13px] text-ink-3">{rule.giftCredits > 0 ? t('console.messaging.autopilot.giftOwnerHas', { credits: rule.giftCredits, cap: formatNumber(rule.monthlyGiftCap ?? 0, lang) }) : t('console.messaging.autopilot.giftOwnerOnly')}</p>
            )}
          </fieldset>

          <div role="alert" aria-live="assertive">
            {formError && <Callout tone="danger">{formError}</Callout>}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-0" data-rule-preview>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-bold text-ink">{t('console.messaging.form.previewSection')}</h3>
            <Segmented
              size="sm"
              value={previewLang}
              onChange={setPreviewLang}
              options={[
                { value: 'en', label: 'EN', ariaLabel: t('console.messaging.form.previewEn') },
                { value: 'ar', label: 'ع', ariaLabel: t('console.messaging.form.previewAr') },
              ]}
            />
          </div>
          {form.display === 'banner' ? (
            <PreviewFrame>
              <AnnouncementBanner a={pa} lang={previewLang} canInvite />
              <div aria-hidden className="space-y-2 p-4">
                <div className="h-3 w-2/5 rounded bg-surface-3" />
                <div className="h-3 w-3/5 rounded bg-surface-2" />
              </div>
            </PreviewFrame>
          ) : (
            <div className="grid place-items-center rounded-xl bg-[rgb(8_12_18/0.55)] p-3">
              <AnnouncementPopupPreview a={pa} lang={previewLang} canInvite />
            </div>
          )}
          <p className="text-[12.5px] text-ink-3">{t('console.messaging.form.previewNote')}</p>
          <p className="text-[12.5px] text-ink-3">{t('console.messaging.autopilot.defaultNote', { title: AUTOPILOT_TEMPLATES[key].content.titleEn })}</p>
        </div>
      </div>
    </Dialog>
  );
}
