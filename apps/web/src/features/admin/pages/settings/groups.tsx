import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ImageUp, Info, Plus, Trash2, X } from 'lucide-react';
import { DEFAULT_GLOBAL_FEATURES, TOPUP_AMOUNTS_MAX, type CreditsTier, type EngagementSettings, type GlobalFeatures, type LegalInput, type LicenceFormat, type SettingsResponse } from '@casecapture/shared';
import { Button, Card, Checkbox, Field, IconButton, Input, Segmented, Switch, Textarea, cx } from '@/ui/primitives';
import { SectionFold } from '@/ui/fold';
import { FieldBlock, FormFields } from '@/ui/formField';
import { toast } from '@/ui/overlays';
import { Markdown } from '@/features/legal/markdown';
import { adminApi } from '../../api';
import { errorText, fieldErrorText } from '../../errors';
import { formatEgp } from '../../format';
import { MAX_TIERS, moveTier, normalizeTiers, tierProblem, tierSummary } from '../../creditsLogic';
import { MoneyInput } from '../../ui/MoneyInput';
import { Section } from '../../ui/Section';
import { Callout } from '../../ui/States';
import { SaveBar, useGroupForm } from './useGroupForm';
import { engagementProblems, nextLevel } from './engagementLogic';
import { PaymentsAutoSection } from './PaymentsAuto';

interface GroupProps {
  settings: SettingsResponse;
  /** Replace the page's copy of the settings with the server's latest answer. */
  onSaved: (s: SettingsResponse) => void;
  /** May this person change settings (`settings.edit`)? Without it every field is read-only. */
  canEdit: boolean;
}

/* ------------------------------ small building blocks ------------------------------ */

function ErrorLine({ code }: { code?: string }) {
  const { t } = useTranslation();
  return code ? (
    <p role="alert" className="text-[12.5px] font-medium text-danger">
      {fieldErrorText(t, code)}
    </p>
  ) : null;
}

function TextRow({
  label,
  value,
  onChange,
  error,
  hint,
  ltr,
  rtl,
  disabled,
  placeholder,
  multiline,
  maxLength,
  id,
  rows,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  ltr?: boolean;
  rtl?: boolean;
  disabled?: boolean;
  placeholder?: string;
  multiline?: boolean;
  maxLength?: number;
  id: string;
  rows?: number;
}) {
  const { t } = useTranslation();
  const common = {
    id,
    value,
    disabled,
    placeholder,
    maxLength,
    'aria-invalid': error ? true : undefined,
    dir: ltr ? 'ltr' : rtl ? 'rtl' : undefined,
  } as const;
  return (
    <FieldBlock label={label} htmlFor={id} hint={hint} message={error ? fieldErrorText(t, error) : undefined} status={maxLength ? <span className="shrink-0 text-[12px] font-normal text-ink-3 tnum">{value.length}/{maxLength}</span> : undefined} wide={multiline}>
      {multiline ? (
        <Textarea {...common} rows={rows} onChange={(e) => onChange(e.target.value)} className={cx(error && '!border-danger', ltr && 'rtl:text-right')} />
      ) : (
        <Input {...common} onChange={(e) => onChange(e.target.value)} className={cx(error && '!border-danger', ltr && 'rtl:text-right')} />
      )}
    </FieldBlock>
  );
}

function SwitchRow({ label, description, checked, onChange, disabled, id }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; id: string }) {
  return (
    <div className={cx('flex items-start justify-between gap-4 py-3.5', disabled && 'opacity-60')}>
      <div className="min-w-0">
        <label htmlFor={id} className="block cursor-pointer text-[14.5px] font-semibold text-ink">
          {label}
        </label>
        {description && <p className="mt-0.5 max-w-[60ch] text-[13.5px] leading-relaxed text-ink-3">{description}</p>}
      </div>
      <span className={cx(disabled && 'pointer-events-none')}>
        <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />
      </span>
    </div>
  );
}

const ViewOnly = ({ show }: { show: boolean }) => {
  const { t } = useTranslation();
  return show ? <Callout>{t('console.settings.viewOnly')}</Callout> : null;
};

/* ------------------------------ Payments ------------------------------ */

export function PaymentsGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t } = useTranslation();
  const source = settings.payments;
  const form = useGroupForm(
    source,
    async (d) => {
      const { qrUrl: _qrUrl, ...instapay } = d.instapay;
      void _qrUrl;
      const res = await adminApi.settings.put('payments', { ...d, instapay });
      onSaved(res);
      return res.payments;
    },
    t('console.settings.saved'),
  );
  const { draft, setDraft, errors } = form;
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const setInsta = (k: 'ipa' | 'link' | 'holder' | 'number', v: string) => setDraft((d) => ({ ...d, instapay: { ...d.instapay, [k]: v } }));
  const setVodafone = (k: 'number' | 'holder', v: string) => setDraft((d) => ({ ...d, vodafone_cash: { ...d.vodafone_cash, [k]: v } }));
  const showQr = draft.instapay.qrFileId !== null && !!draft.instapay.qrUrl;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const res = await adminApi.settings.uploadQr(file, file.name);
      // The image is saved on the server straight away; only the QR part of the settings changes here.
      onSaved({ ...settings, payments: res.settings });
      setDraft((d) => ({ ...d, instapay: { ...d.instapay, qrFileId: res.fileId, qrUrl: res.settings.instapay.qrUrl } }));
      toast(t('console.settings.qrUploaded'), { tone: 'ok' });
    } catch (e) {
      setUploadError(errorText(t, e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <PaymentsAutoSection canEdit={canEdit} />
      <Section title={t('console.settings.instapay')} description={t('console.settings.instapayHint')}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_240px]">
          <div className="flex flex-col gap-4">
            <TextRow id="ipa" label={t('console.settings.ipa')} value={draft.instapay.ipa} onChange={(v) => setInsta('ipa', v)} error={errors['instapay.ipa']} ltr disabled={!canEdit} maxLength={100} hint={t('console.settings.ipaHint')} />
            <TextRow id="inum" label={t('console.settings.instapayNumber')} value={draft.instapay.number} onChange={(v) => setInsta('number', v)} error={errors['instapay.number']} ltr disabled={!canEdit} placeholder="01012345678" hint={t('console.settings.instapayNumberHint')} />
            <TextRow id="ilink" label={t('console.settings.instapayLink')} value={draft.instapay.link} onChange={(v) => setInsta('link', v)} error={errors['instapay.link']} ltr disabled={!canEdit} placeholder="https://" hint={t('console.settings.instapayLinkHint')} />
            <TextRow id="iholder" label={t('console.settings.holder')} value={draft.instapay.holder} onChange={(v) => setInsta('holder', v)} error={errors['instapay.holder']} disabled={!canEdit} maxLength={100} />
          </div>
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink-2">{t('console.settings.qrImage')}</div>
            <div className="grid aspect-square w-full max-w-[240px] place-items-center overflow-hidden rounded-2xl border border-dashed border-line-strong bg-surface-2">
              {showQr ? <img src={draft.instapay.qrUrl ?? ''} alt={t('console.settings.qrAlt')} className="size-full object-contain" /> : <span className="px-4 text-center text-[13px] text-ink-3">{draft.instapay.qrFileId === null ? t('console.settings.noQr') : t('console.settings.qrPending')}</span>}
            </div>
            {canEdit && (
              <div className="mt-3 flex flex-wrap gap-2">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" id="qr-file" aria-label={t('console.settings.uploadQr')} onChange={(e) => void upload(e.target.files?.[0])} />
                <Button variant="secondary" loading={uploading} icon={<ImageUp className="size-4" aria-hidden />} onClick={() => fileRef.current?.click()}>
                  {draft.instapay.qrFileId ? t('console.settings.replaceQr') : t('console.settings.uploadQr')}
                </Button>
                {draft.instapay.qrFileId !== null && (
                  <Button variant="ghost" className="text-danger" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setDraft((d) => ({ ...d, instapay: { ...d.instapay, qrFileId: null, qrUrl: null } }))}>
                    {t('console.settings.removeQr')}
                  </Button>
                )}
              </div>
            )}
            <p className="mt-2 text-[12.5px] text-ink-3">{t('console.settings.qrHint')}</p>
            {(uploadError || errors['instapay.qrFileId']) && (
              <p role="alert" className="mt-1 text-[12.5px] font-medium text-danger">
                {uploadError ?? fieldErrorText(t, errors['instapay.qrFileId'])}
              </p>
            )}
          </div>
        </div>
      </Section>

      <Section title={t('console.settings.vodafone')} description={t('console.settings.vodafoneHint')}>
        <FormFields max={2}>
          <TextRow id="vnum" label={t('console.settings.vodafoneNumber')} value={draft.vodafone_cash.number} onChange={(v) => setVodafone('number', v)} error={errors['vodafone_cash.number']} ltr disabled={!canEdit} placeholder="01012345678" />
          <TextRow id="vholder" label={t('console.settings.holder')} value={draft.vodafone_cash.holder} onChange={(v) => setVodafone('holder', v)} error={errors['vodafone_cash.holder']} disabled={!canEdit} maxLength={100} />
        </FormFields>
      </Section>

      <Section title={t('console.settings.paymentNotes')} description={t('console.settings.paymentNotesHint')}>
        <FormFields max={2}>
          <TextRow id="note-en" label={t('console.settings.noteEn')} value={draft.note_en} onChange={(v) => setDraft((d) => ({ ...d, note_en: v }))} error={errors.note_en} ltr multiline rows={4} maxLength={1000} disabled={!canEdit} />
          <TextRow id="note-ar" label={t('console.settings.noteAr')} value={draft.note_ar} onChange={(v) => setDraft((d) => ({ ...d, note_ar: v }))} error={errors.note_ar} rtl multiline rows={4} maxLength={1000} disabled={!canEdit} />
        </FormFields>
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Trial & limits ------------------------------ */

const FORMATS: LicenceFormat[] = ['pptx', 'pdf', 'html'];

/** The owner types seconds; the server keeps milliseconds. An empty box is NaN (the server answers pulse_invalid); a half-typed or missing value shows as empty. */
const pulseSecondsOf = (ms: unknown): number | string => (typeof ms === 'number' && Number.isFinite(ms) ? ms / 1000 : '');
const pulseMsOf = (v: string): number => (v.trim() === '' ? Number.NaN : Math.round(Number(v) * 1000));

export function TrialGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t } = useTranslation();
  const source = { trial: settings.trial, rules: settings.rules };
  const form = useGroupForm(
    source,
    async (d) => {
      let latest = settings;
      if (JSON.stringify(d.trial) !== JSON.stringify(settings.trial)) latest = await adminApi.settings.put('trial', d.trial);
      if (JSON.stringify(d.rules) !== JSON.stringify(settings.rules)) latest = await adminApi.settings.put('rules', d.rules);
      onSaved(latest);
      return { trial: latest.trial, rules: latest.rules };
    },
    t('console.settings.saved'),
  );
  const { draft, setDraft, errors } = form;
  const setTrial = (patch: Partial<typeof draft.trial>) => setDraft((d) => ({ ...d, trial: { ...d.trial, ...patch } }));
  const setFeatures = (patch: Partial<typeof draft.trial.features>) => setDraft((d) => ({ ...d, trial: { ...d.trial, features: { ...d.trial.features, ...patch } } }));
  const toggleFormat = (f: LicenceFormat) => setFeatures({ formats: draft.trial.features.formats.includes(f) ? draft.trial.features.formats.filter((x) => x !== f) : [...draft.trial.features.formats, f] });
  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));

  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.trialTitle')} description={t('console.settings.trialHint')}>
        <div className="flex flex-col gap-5">
          <Field label={t('console.settings.trialCases')} htmlFor="trial-cases" hint={t('console.settings.trialCasesHint')} className="max-w-56">
            <Input id="trial-cases" type="number" min={0} max={1000} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.trial.cases) ? '' : draft.trial.cases} onChange={(e) => setTrial({ cases: num(e.target.value) })} className={cx(errors['cases'] && '!border-danger')} />
            <ErrorLine code={errors.cases} />
          </Field>
          <fieldset className="rounded-xl border border-line p-3.5">
            <legend className="px-1 text-[14px] font-semibold text-ink">{t('console.settings.trialFeatures')}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {FORMATS.map((f) => (
                <Checkbox key={f} checked={draft.trial.features.formats.includes(f)} onChange={() => canEdit && toggleFormat(f)}>
                  {t(`exportPage.${f}`)}
                </Checkbox>
              ))}
            </div>
            <ErrorLine code={errors['features.formats']} />
            <div className="mt-2 divide-y divide-line">
              <SwitchRow id="tf-wm" label={t('console.settings.trialWatermark')} checked={draft.trial.features.watermark} onChange={(v) => setFeatures({ watermark: v })} disabled={!canEdit} />
              <SwitchRow id="tf-br" label={t('console.settings.trialBranding')} checked={draft.trial.features.branding} onChange={(v) => setFeatures({ branding: v })} disabled={!canEdit} />
              <SwitchRow id="tf-tp" label={t('plans.templates')} checked={draft.trial.features.templates} onChange={(v) => setFeatures({ templates: v })} disabled={!canEdit} />
              <SwitchRow id="tf-dr" label={t('plans.driveBackup')} checked={draft.trial.features.driveBackup} onChange={(v) => setFeatures({ driveBackup: v })} disabled={!canEdit} />
            </div>
          </fieldset>
        </div>
      </Section>

      <Section title={t('console.settings.rulesTitle')} description={t('console.settings.rulesHint')}>
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink-2" id="count-rule-label">
              {t('console.settings.countRule')}
            </div>
            <div className={cx(!canEdit && 'pointer-events-none opacity-60')} aria-labelledby="count-rule-label">
              <Segmented
                size="lg"
                value={draft.rules.countRule}
                onChange={(v) => setDraft((d) => ({ ...d, rules: { ...d.rules, countRule: v } }))}
                options={[
                  { value: 'export', label: t('console.settings.countExport') },
                  { value: 'create', label: t('console.settings.countCreate') },
                ]}
              />
            </div>
            <p className="mt-2 max-w-[68ch] text-[13.5px] leading-relaxed text-ink-3">{t(draft.rules.countRule === 'export' ? 'console.settings.countExportHelp' : 'console.settings.countCreateHelp')}</p>
            <ErrorLine code={errors.countRule} />
          </div>
          <Field label={t('console.settings.graceDays')} htmlFor="grace" hint={t('console.settings.graceHint')} className="max-w-56">
            <Input id="grace" type="number" min={1} max={60} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.rules.offlineGraceDays) ? '' : draft.rules.offlineGraceDays} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, offlineGraceDays: num(e.target.value) } }))} className={cx(errors.offlineGraceDays && '!border-danger')} />
            <ErrorLine code={errors.offlineGraceDays} />
          </Field>
          <Field label={t('console.settings.pulseSeconds')} htmlFor="pulse-seconds" hint={t('console.settings.pulseHint')} className="max-w-56">
            <Input id="pulse-seconds" type="number" min={5} max={600} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={pulseSecondsOf(draft.rules.pulseEveryMs)} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, pulseEveryMs: pulseMsOf(e.target.value) } }))} className={cx(errors.pulseEveryMs && '!border-danger')} />
            <ErrorLine code={errors.pulseEveryMs} />
          </Field>
          <Field label={t('console.settings.patientPagesMax')} htmlFor="patient-pages-max" hint={t('console.settings.patientPagesMaxHint')} className="max-w-56">
            <Input id="patient-pages-max" type="number" min={1} max={500} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.patientPagesMax === 'number' && Number.isFinite(draft.rules.patientPagesMax) ? draft.rules.patientPagesMax : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, patientPagesMax: num(e.target.value) } }))} className={cx(errors.patientPagesMax && '!border-danger')} />
            <ErrorLine code={errors.patientPagesMax} />
          </Field>
          <Field label={t('console.settings.patientPageFree')} htmlFor="patient-page-free" hint={t('console.settings.patientPageFreeHint')} className="max-w-56">
            <Input id="patient-page-free" type="number" min={0} max={20} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.patientPageFree === 'number' && Number.isFinite(draft.rules.patientPageFree) ? draft.rules.patientPageFree : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, patientPageFree: num(e.target.value) } }))} className={cx(errors.patientPageFree && '!border-danger')} />
            <ErrorLine code={errors.patientPageFree} />
          </Field>
          <Field label={t('console.settings.patientEngineFree')} htmlFor="patient-engine-free" hint={t('console.settings.patientEngineFreeHint')} className="max-w-56">
            <Input id="patient-engine-free" type="number" min={0} max={20} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.patientEngineFree === 'number' && Number.isFinite(draft.rules.patientEngineFree) ? draft.rules.patientEngineFree : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, patientEngineFree: num(e.target.value) } }))} className={cx(errors.patientEngineFree && '!border-danger')} />
            <ErrorLine code={errors.patientEngineFree} />
          </Field>
          <Field label={t('console.settings.teamCaseFree')} htmlFor="team-case-free" hint={t('console.settings.teamCaseFreeHint')} className="max-w-56">
            <Input id="team-case-free" type="number" min={0} max={20} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.teamCaseFree === 'number' && Number.isFinite(draft.rules.teamCaseFree) ? draft.rules.teamCaseFree : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, teamCaseFree: num(e.target.value) } }))} className={cx(errors.teamCaseFree && '!border-danger')} />
            <ErrorLine code={errors.teamCaseFree} />
          </Field>
          <Field label={t('console.settings.videoFree')} htmlFor="video-free" hint={t('console.settings.videoFreeHint')} className="max-w-56">
            <Input id="video-free" type="number" min={0} max={20} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.videoFree === 'number' && Number.isFinite(draft.rules.videoFree) ? draft.rules.videoFree : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, videoFree: num(e.target.value) } }))} className={cx(errors.videoFree && '!border-danger')} />
            <ErrorLine code={errors.videoFree} />
          </Field>
          <Field label={t('console.settings.shareLinksTrial')} htmlFor="share-links-trial" hint={t('console.settings.shareLinksTrialHint')} className="max-w-56">
            <Input id="share-links-trial" type="number" min={1} max={200} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.shareLinksTrial === 'number' && Number.isFinite(draft.rules.shareLinksTrial) ? draft.rules.shareLinksTrial : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, shareLinksTrial: num(e.target.value) } }))} className={cx(errors.shareLinksTrial && '!border-danger')} />
            <ErrorLine code={errors.shareLinksTrial} />
          </Field>
          <Field label={t('console.settings.shareLinksWallet')} htmlFor="share-links-wallet" hint={t('console.settings.shareLinksWalletHint')} className="max-w-56">
            <Input id="share-links-wallet" type="number" min={1} max={200} step={1} inputMode="numeric" dir="ltr" disabled={!canEdit} value={typeof draft.rules.shareLinksWallet === 'number' && Number.isFinite(draft.rules.shareLinksWallet) ? draft.rules.shareLinksWallet : ''} onChange={(e) => setDraft((d) => ({ ...d, rules: { ...d.rules, shareLinksWallet: num(e.target.value) } }))} className={cx(errors.shareLinksWallet && '!border-danger')} />
            <ErrorLine code={errors.shareLinksWallet} />
          </Field>
        </div>
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Features ------------------------------ */

const FEATURE_KEYS: (keyof GlobalFeatures)[] = ['ocr', 'htmlExport', 'templates', 'backup', 'driveBackup', 'journey', 'patientPage', 'teams', 'cycle', 'portfolio', 'portfolioIndexable', 'syncNotes'];

/** The feature switches. Needs only the switches themselves, so a role that may only look at them (the Developer) can be shown this screen without any other setting. */
export function FeaturesGroup({ settings, onSaved, canEdit }: Pick<GroupProps, 'onSaved' | 'canEdit'> & { settings: Pick<SettingsResponse, 'features'> }) {
  const { t } = useTranslation();
  const form = useGroupForm(settings.features, async (d) => {
    const res = await adminApi.settings.put('features', d);
    onSaved(res);
    return res.features;
  }, t('console.settings.saved'));
  const { draft, setDraft } = form;
  // Only a switch that is on by default and was turned off is worth a warning (team cases start off and stay off until they are ready).
  const isOn = (k: keyof GlobalFeatures): boolean => draft[k] ?? DEFAULT_GLOBAL_FEATURES[k] ?? false;
  const off = FEATURE_KEYS.filter((k) => DEFAULT_GLOBAL_FEATURES[k] && !isOn(k));
  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.featuresTitle')} description={t('console.settings.featuresHint')}>
        <div className="divide-y divide-line">
          {FEATURE_KEYS.map((k) => (
            <SwitchRow key={k} id={`gf-${k}`} label={t(`console.settings.feature.${k}`)} description={t(`console.settings.featureHelp.${k}`)} checked={isOn(k)} onChange={(v) => setDraft((d) => ({ ...d, [k]: v }))} disabled={!canEdit} />
          ))}
        </div>
      </Section>
      {off.length > 0 && <Callout tone="warn">{t('console.settings.featuresOffWarning', { list: off.map((k) => t(`console.settings.feature.${k}`)).join(', ') })}</Callout>}
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Registration ------------------------------ */

export function RegistrationGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t } = useTranslation();
  const form = useGroupForm(settings.registration, async (d) => {
    const res = await adminApi.settings.put('registration', d);
    onSaved(res);
    return res.registration;
  }, t('console.settings.saved'));
  const { draft, setDraft } = form;
  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.registrationTitle')} description={t('console.settings.registrationHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="reg-open" label={t('console.settings.regOpen')} description={t('console.settings.regOpenHelp')} checked={draft.open} onChange={(v) => setDraft((d) => ({ ...d, open: v }))} disabled={!canEdit} />
          <SwitchRow id="reg-verify" label={t('console.settings.regVerify')} description={t('console.settings.regVerifyHelp')} checked={draft.emailVerificationRequired} onChange={(v) => setDraft((d) => ({ ...d, emailVerificationRequired: v }))} disabled={!canEdit} />
        </div>
      </Section>
      {!draft.open && <Callout tone="warn">{t('console.settings.regClosedWarning')}</Callout>}
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Support ------------------------------ */

export function SupportGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t, i18n } = useTranslation();
  const form = useGroupForm(settings.support, async (d) => {
    const res = await adminApi.settings.put('support', d);
    onSaved(res);
    return res.support;
  }, t('console.settings.saved'));
  const { draft, setDraft, errors } = form;
  const chat = draft.chat;
  const setChat = (patch: Partial<typeof chat>) => setDraft((d) => ({ ...d, chat: { ...d.chat, ...patch } }));
  const setHours = (patch: Partial<typeof chat.hours>) => setChat({ hours: { ...chat.hours, ...patch } });
  const chatError = (prefix: string) => Object.entries(errors).find(([path]) => path === prefix || path.startsWith(prefix + '.'))?.[1];
  // Sunday = 0 ... Saturday = 6 (2024-01-07 was a Sunday)
  const dayName = (d: number) => new Date(2024, 0, 7 + d).toLocaleDateString(i18n.language, { weekday: 'long' });
  const toggleDay = (d: number) => setHours({ days: chat.hours.days.includes(d) ? chat.hours.days.filter((x) => x !== d) : [...chat.hours.days, d].sort() });
  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.chatTitle')} description={t('console.settings.chatHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="chat-enabled" label={t('console.settings.chatEnabled')} description={t('console.settings.chatEnabledHelp')} checked={chat.enabled} onChange={(v) => setChat({ enabled: v })} disabled={!canEdit} />
        </div>
        <div className="mt-4 flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2" disabled={!canEdit}>
            <legend className="text-[13px] font-semibold text-ink-2">{t('console.settings.chatDays')}</legend>
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                <label
                  key={d}
                  className={cx(
                    'inline-flex min-h-11 cursor-pointer select-none items-center gap-2 rounded-xl border px-3 text-[13.5px] font-semibold transition-colors duration-150',
                    chat.hours.days.includes(d) ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                    !canEdit && 'opacity-60',
                  )}
                >
                  <input type="checkbox" className="sr-only" checked={chat.hours.days.includes(d)} onChange={() => toggleDay(d)} />
                  {dayName(d)}
                </label>
              ))}
            </div>
            <ErrorLine code={chatError('chat.hours.days')} />
          </fieldset>
          <FormFields max={4}>
            <FieldBlock label={t('console.settings.chatFrom')} htmlFor="chat-from">
              <Input id="chat-from" type="time" dir="ltr" value={chat.hours.from} disabled={!canEdit} onChange={(e) => setHours({ from: e.target.value })} aria-invalid={chatError('chat.hours.from') ? true : undefined} className={cx('rtl:text-right', chatError('chat.hours.from') && '!border-danger')} />
              <ErrorLine code={chatError('chat.hours.from')} />
            </FieldBlock>
            <FieldBlock label={t('console.settings.chatTo')} htmlFor="chat-to">
              <Input id="chat-to" type="time" dir="ltr" value={chat.hours.to} disabled={!canEdit} onChange={(e) => setHours({ to: e.target.value })} aria-invalid={chatError('chat.hours.to') ? true : undefined} className={cx('rtl:text-right', chatError('chat.hours.to') && '!border-danger')} />
              <ErrorLine code={chatError('chat.hours.to')} />
            </FieldBlock>
            <FieldBlock label={t('console.settings.chatReplyMinutes')} htmlFor="chat-reply" hint={chatError('chat.replyMinutes') ? undefined : t('console.settings.chatReplyHint')} wide>
              <Input id="chat-reply" type="number" inputMode="numeric" min={1} max={1440} dir="ltr" value={Number.isFinite(chat.replyMinutes) ? chat.replyMinutes : ''} disabled={!canEdit} onChange={(e) => setChat({ replyMinutes: e.target.value === '' ? Number.NaN : Number(e.target.value) })} aria-invalid={chatError('chat.replyMinutes') ? true : undefined} className={cx('rtl:text-right', chatError('chat.replyMinutes') && '!border-danger')} />
              <ErrorLine code={chatError('chat.replyMinutes')} />
            </FieldBlock>
          </FormFields>
          <TextRow id="chat-tz" label={t('console.settings.chatTz')} value={chat.tz} onChange={(v) => setChat({ tz: v })} error={chatError('chat.tz')} ltr disabled={!canEdit} hint={t('console.settings.chatTzHint')} placeholder="Africa/Cairo" />
        </div>
      </Section>
      <Section title={t('console.settings.supportTitle')} description={t('console.settings.supportHint')}>
        <FormFields max={2}>
          <TextRow id="sup-wa" label={t('console.settings.supportWhatsapp')} value={draft.whatsapp} onChange={(v) => setDraft((d) => ({ ...d, whatsapp: v }))} error={errors.whatsapp} ltr disabled={!canEdit} placeholder="01012345678" hint={t('console.settings.supportWhatsappHint')} />
          <TextRow id="sup-email" label={t('console.settings.supportEmail')} value={draft.email} onChange={(v) => setDraft((d) => ({ ...d, email: v }))} error={errors.email} ltr disabled={!canEdit} placeholder="support@example.com" />
        </FormFields>
      </Section>
      <Section title={t('console.settings.helpText')} description={t('console.settings.helpTextHint')}>
        <FormFields max={2}>
          <TextRow id="help-en" label={t('console.settings.helpEn')} value={draft.helpEn} onChange={(v) => setDraft((d) => ({ ...d, helpEn: v }))} error={errors.helpEn} ltr multiline rows={6} maxLength={5000} disabled={!canEdit} />
          <TextRow id="help-ar" label={t('console.settings.helpAr')} value={draft.helpAr} onChange={(v) => setDraft((d) => ({ ...d, helpAr: v }))} error={errors.helpAr} rtl multiline rows={6} maxLength={5000} disabled={!canEdit} />
        </FormFields>
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Legal ------------------------------ */

type LegalDoc = 'terms' | 'privacy';
type LegalLang = 'en' | 'ar';
const LEGAL_KEY: Record<LegalDoc, Record<LegalLang, keyof LegalInput>> = { terms: { en: 'termsEn', ar: 'termsAr' }, privacy: { en: 'privacyEn', ar: 'privacyAr' } };

export function LegalGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t } = useTranslation();
  const { version, ...input } = settings.legal;
  const form = useGroupForm<LegalInput>(input, async (d) => {
    const res = await adminApi.settings.put('legal', d);
    onSaved(res);
    const { version: _v, ...text } = res.legal;
    void _v;
    return text;
  }, t('console.settings.savedLegal'));
  const { draft, setDraft, errors } = form;
  const [doc, setDoc] = useState<LegalDoc>('terms');
  const [lang, setLang] = useState<LegalLang>('en');
  const key = LEGAL_KEY[doc][lang];
  const changed = (Object.keys(input) as (keyof LegalInput)[]).some((k) => draft[k] !== input[k]);
  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section
        title={t('console.settings.legalTitle')}
        description={t('console.settings.legalHint')}
        actions={<span className="rounded-full bg-surface-2 px-2.5 py-1 text-[12.5px] font-semibold text-ink-2 tnum">{t('console.settings.legalVersion', { version })}</span>}
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented value={doc} onChange={setDoc} options={[{ value: 'terms', label: t('console.settings.terms') }, { value: 'privacy', label: t('console.settings.privacy') }]} />
          <Segmented value={lang} onChange={setLang} options={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'العربية' }]} />
        </div>
        {changed && (
          <Callout tone="warn" className="mb-4">
            <span className="inline-flex items-start gap-2">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('console.settings.legalBump', { next: version + 1 })}
            </span>
          </Callout>
        )}
        <div className="grid gap-4 xl:grid-cols-2">
          <Field label={t('console.settings.legalEditor')} htmlFor="legal-text" hint={t('console.settings.legalMarkdownHint')}>
            <Textarea
              id="legal-text"
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              value={draft[key]}
              disabled={!canEdit}
              maxLength={50000}
              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
              className={cx('min-h-[420px] font-mono text-[13.5px] leading-relaxed', errors[key] && '!border-danger')}
              aria-invalid={!!errors[key] || undefined}
            />
            <ErrorLine code={errors[key]} />
          </Field>
          <div>
            <div className="mb-1.5 text-[13px] font-semibold text-ink-2">{t('console.settings.legalPreview')}</div>
            <Card className="scroll-thin max-h-[480px] overflow-y-auto p-5">
              {draft[key].trim() ? <Markdown source={draft[key]} dir={lang === 'ar' ? 'rtl' : 'ltr'} /> : <p className="text-[14px] text-ink-3">{t('console.settings.legalEmpty')}</p>}
            </Card>
          </div>
        </div>
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Maintenance ------------------------------ */

export function MaintenanceGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t, i18n } = useTranslation();
  const form = useGroupForm(settings.maintenance, async (d) => {
    const res = await adminApi.settings.put('maintenance', d);
    onSaved(res);
    return res.maintenance;
  }, t('console.settings.saved'));
  const { draft, setDraft, errors } = form;
  const sample = (i18n.language === 'ar' ? draft.messageAr || draft.messageEn : draft.messageEn || draft.messageAr) || t('appConfig.maintenanceDefault');
  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.maintenanceTitle')} description={t('console.settings.maintenanceHint')}>
        <SwitchRow id="mt-active" label={t('console.settings.maintenanceActive')} description={t('console.settings.maintenanceActiveHelp')} checked={draft.active} onChange={(v) => setDraft((d) => ({ ...d, active: v }))} disabled={!canEdit} />
        <FormFields max={2}>
          <TextRow id="mt-en" label={t('console.settings.messageEn')} value={draft.messageEn} onChange={(v) => setDraft((d) => ({ ...d, messageEn: v }))} error={errors.messageEn} ltr multiline rows={3} maxLength={500} disabled={!canEdit} />
          <TextRow id="mt-ar" label={t('console.settings.messageAr')} value={draft.messageAr} onChange={(v) => setDraft((d) => ({ ...d, messageAr: v }))} error={errors.messageAr} rtl multiline rows={3} maxLength={500} disabled={!canEdit} />
        </FormFields>
      </Section>
      <Section title={t('console.settings.maintenancePreview')}>
        <div className={cx('rounded-xl border border-line bg-warn-soft px-4 py-2.5 text-[13.5px] font-medium text-ink', !draft.active && 'opacity-50')}>
          {sample}
        </div>
        {!draft.active && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.settings.maintenanceOffNote')}</p>}
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}

/* ------------------------------ Credits (pay as you go) ------------------------------ */

/** A collapsed "Advanced" block (the shared fold): the title row is a button with aria-expanded; the content is not rendered until opened. */
function Disclosure({ title, hint, defaultOpen = false, children }: { title: string; hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <SectionFold variant="plain" level={3} defaultOpen={defaultOpen} title={title} {...(hint ? { summary: hint } : {})} className="rounded-[var(--radius)] border border-line bg-surface" buttonClassName="min-h-12 px-4 py-2.5" bodyClassName="flex flex-col gap-5 border-t border-line p-4">
      {children}
    </SectionFold>
  );
}

/** The owner's suggested recharge amounts as removable chips, with a box to add one (kept sorted, no repeats, at most six). */
function AmountChips({ amounts, onChange, canEdit, lang, error }: { amounts: number[]; onChange: (next: number[]) => void; canEdit: boolean; lang: string; error?: string }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<number | null>(null);
  const add = () => {
    if (adding === null || adding <= 0 || amounts.includes(adding)) return;
    onChange([...amounts, adding].sort((a, b) => a - b));
    setAdding(null);
  };
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-wrap gap-2" aria-label={t('console.settings.amountsTitle')}>
        {amounts.map((a) => (
          <li key={a} className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-surface-2 ps-4 pe-1 text-[14.5px] font-semibold text-ink tnum">
            {formatEgp(a, lang)}
            {canEdit && (
              <IconButton label={t('console.settings.amountRemove')} onClick={() => onChange(amounts.filter((x) => x !== a))}>
                <X className="size-4" aria-hidden />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-3">
          <MoneyInput id="cr-amount-add" label={t('console.settings.amountAdd')} value={adding} className="w-44" onChange={setAdding} />
          <Button variant="secondary" disabled={adding === null || amounts.length >= TOPUP_AMOUNTS_MAX} icon={<Plus className="size-4" aria-hidden />} onClick={add}>
            {t('console.settings.amountAdd')}
          </Button>
        </div>
      )}
      <ErrorLine code={error} />
    </div>
  );
}

/* ------------------------------ Gifts & invites (trial size, invite reward, celebrations, loyalty levels) ------------------------------ */

const REFERRAL_TRIGGER_OPTIONS = ['register', 'first_export', 'first_payment'] as const;

/** When is the invite reward paid? One of three, each with a one-line explanation (the sign-up one carries a warning). */
function TriggerRadios({ value, onChange, disabled, dim }: { value: EngagementSettings['referrals']['trigger']; onChange: (v: EngagementSettings['referrals']['trigger']) => void; disabled?: boolean; dim?: boolean }) {
  const { t } = useTranslation();
  return (
    <fieldset className={cx('mt-4 rounded-xl border border-line p-3.5', dim && 'opacity-70')} disabled={disabled}>
      <legend className="px-1 text-[14px] font-semibold text-ink">{t('console.settings.triggerTitle')}</legend>
      <div className="flex flex-col gap-1" role="radiogroup" aria-label={t('console.settings.triggerTitle')}>
        {REFERRAL_TRIGGER_OPTIONS.map((opt) => (
          <label key={opt} htmlFor={`ref-trigger-${opt}`} className={cx('flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-surface-2', disabled && 'cursor-default hover:bg-transparent')}>
            <input id={`ref-trigger-${opt}`} type="radio" name="ref-trigger" value={opt} checked={value === opt} disabled={disabled} onChange={() => onChange(opt)} className="mt-0.5 size-5 shrink-0 accent-accent" />
            <span className="min-w-0">
              <span className="block text-[14.5px] font-semibold text-ink">{t(`console.settings.trigger_${opt}`)}</span>
              <span className="mt-0.5 block text-[13.5px] leading-snug text-ink-3">{t(`console.settings.trigger_${opt}_help`)}</span>
              {opt === 'register' && <span className="mt-1 block text-[13px] font-medium leading-snug text-warn">{t('console.settings.triggerRegisterWarning')}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function EngagementGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t } = useTranslation();
  // The free-trial size lives in the 'trial' settings group (Settings > Trial shows the same value). This form reads and writes it
  // through the same API, then saves the gifts-and-invites group; the page's copy of the settings is replaced by the last answer.
  const source = { eng: settings.engagement, trialCases: settings.trial.cases };
  const form = useGroupForm(
    source,
    async (d) => {
      let latest = settings;
      if (d.trialCases !== settings.trial.cases) latest = await adminApi.settings.put('trial', { ...settings.trial, cases: d.trialCases });
      if (JSON.stringify(d.eng) !== JSON.stringify(settings.engagement)) latest = await adminApi.settings.put('engagement', d.eng);
      onSaved(latest);
      return { eng: latest.engagement, trialCases: latest.trial.cases };
    },
    t('console.settings.saved'),
  );
  const { draft: full, setDraft: setFull, errors } = form;
  const draft = full.eng;
  const setDraft = (u: (d: EngagementSettings) => EngagementSettings) => setFull((f) => ({ ...f, eng: u(f.eng) }));
  const setLevels = (patch: Partial<EngagementSettings['levels']>) => setDraft((d) => ({ ...d, levels: { ...d.levels, ...patch } }));
  const setTier = (i: number, patch: Partial<EngagementSettings['levels']['tiers'][number]>) => setLevels({ tiers: draft.levels.tiers.map((x, k) => (k === i ? { ...x, ...patch } : x)) });
  const setReferrals = (patch: Partial<EngagementSettings['referrals']>) => setDraft((d) => ({ ...d, referrals: { ...d.referrals, ...patch } }));
  const whole = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
  const referralError = Object.keys(errors).find((k) => k.startsWith('referrals'));
  const levelError = Object.keys(errors).find((k) => k.startsWith('levels'));
  const setStreak = (patch: Partial<EngagementSettings['streak']>) => setDraft((d) => ({ ...d, streak: { ...d.streak, ...patch } }));
  const setWeekly = (patch: Partial<EngagementSettings['weeklyGoal']>) => setDraft((d) => ({ ...d, weeklyGoal: { ...d.weeklyGoal, ...patch } }));
  // Wrong numbers are named while typing (the server checks again). Saving waits until they are fixed.
  const problems = engagementProblems(draft);
  const firstProblem = problems.levels ?? problems.streak ?? problems.weeklyGoal;
  const guarded = { ...form, formError: form.formError ?? (firstProblem && form.dirty ? fieldErrorText(t, firstProblem) : null), submit: async () => (firstProblem ? undefined : form.submit()) };
  const added = nextLevel(draft.levels.tiers);

  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.giftTrialTitle')} description={t('console.settings.giftTrialHint')}>
        <Field label={t('console.settings.giftTrialCases')} htmlFor="gift-trial-cases" hint={t('console.settings.giftTrialCasesHint')} className="max-w-72">
          <Input
            id="gift-trial-cases"
            type="number"
            min={0}
            max={1000}
            inputMode="numeric"
            dir="ltr"
            disabled={!canEdit}
            value={Number.isNaN(full.trialCases) ? '' : full.trialCases}
            onChange={(e) => setFull((f) => ({ ...f, trialCases: whole(e.target.value) }))}
            className={cx(errors['cases'] && '!border-danger')}
          />
          <ErrorLine code={errors['cases']} />
        </Field>
      </Section>

      <Section title={t('console.settings.engagementTitle')} description={t('console.settings.engagementHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="eng-celebrations" label={t('console.settings.celebrations')} description={t('console.settings.celebrationsHelp')} checked={draft.celebrations} onChange={(v) => setDraft((d) => ({ ...d, celebrations: v }))} disabled={!canEdit} />
          <SwitchRow id="eng-levels" label={t('console.settings.levelsEnabled')} description={t('console.settings.levelsEnabledHelp')} checked={draft.levels.enabled} onChange={(v) => setLevels({ enabled: v })} disabled={!canEdit} />
          <SwitchRow id="eng-checklist" label={t('console.settings.checklistSwitch')} description={t('console.settings.checklistHelp')} checked={draft.checklist} onChange={(v) => setDraft((d) => ({ ...d, checklist: v }))} disabled={!canEdit} />
          <SwitchRow id="eng-summary" label={t('console.settings.summarySwitch')} description={t('console.settings.summaryHelp')} checked={draft.monthlySummary} onChange={(v) => setDraft((d) => ({ ...d, monthlySummary: v }))} disabled={!canEdit} />
        </div>
      </Section>

      <Section title={t('console.settings.referralsTitle')} description={t('console.settings.referralsHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="eng-referrals" label={t('console.settings.referralsEnabled')} description={t('console.settings.referralsEnabledHelp')} checked={draft.referrals.enabled} onChange={(v) => setReferrals({ enabled: v })} disabled={!canEdit} />
        </div>
        <TriggerRadios value={draft.referrals.trigger} onChange={(trigger) => setReferrals({ trigger })} disabled={!canEdit} dim={!draft.referrals.enabled} />
        <FormFields max={2} className={cx('mt-4', !draft.referrals.enabled && 'opacity-70')}>
          <FieldBlock label={t('console.settings.referralInviter')} htmlFor="ref-inviter">
            <Input id="ref-inviter" type="number" min={0} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.referrals.inviterCredits) ? '' : draft.referrals.inviterCredits} onChange={(e) => setReferrals({ inviterCredits: whole(e.target.value) })} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.referralInvitee')} htmlFor="ref-invitee">
            <Input id="ref-invitee" type="number" min={0} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.referrals.inviteeCredits) ? '' : draft.referrals.inviteeCredits} onChange={(e) => setReferrals({ inviteeCredits: whole(e.target.value) })} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.referralSharer')} htmlFor="ref-sharer" hint={t('console.settings.referralSharerHelp')} wide>
            <Input id="ref-sharer" type="number" min={0} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.referrals.shareCredits) ? '' : draft.referrals.shareCredits} onChange={(e) => setReferrals({ shareCredits: whole(e.target.value) })} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.referralMonthlyCap')} htmlFor="ref-cap" hint={t('console.settings.referralMonthlyCapHelp')} wide>
            <Input id="ref-cap" type="number" min={0} max={1000} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.referrals.monthlyCap) ? '' : draft.referrals.monthlyCap} onChange={(e) => setReferrals({ monthlyCap: whole(e.target.value) })} />
          </FieldBlock>
        </FormFields>
        <p className="mt-2 text-[13px] text-ink-3">{t('console.settings.referralNote', { context: draft.referrals.trigger })}</p>
        <ErrorLine code={referralError ? 'referral_invalid' : undefined} />
      </Section>

      <Section title={t('console.settings.levelsTitle')} description={t('console.settings.levelsHint')}>
        <ul className="flex flex-col gap-3">
          {draft.levels.tiers.map((tier, i) => (
            <li key={tier.id} className={cx('rounded-xl border border-line p-3.5', !draft.levels.enabled && 'opacity-70')}>
              <div className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold text-ink-3">
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-ink-2">{tier.id}</span>
                {i === 0 && <span>{t('console.settings.levelDefaultTag')}</span>}
                {canEdit && i > 0 && (
                  <span className="ms-auto">
                    <IconButton label={t('console.settings.levelRemove', { name: tier.name.en || tier.id })} onClick={() => setLevels({ tiers: draft.levels.tiers.filter((_, k) => k !== i) })}>
                      <Trash2 className="size-4" aria-hidden />
                    </IconButton>
                  </span>
                )}
              </div>
              <FormFields max={4}>
                <FieldBlock label={t('console.settings.levelName', { lang: 'EN' })} htmlFor={`lv-en-${tier.id}`}>
                  <Input id={`lv-en-${tier.id}`} dir="ltr" disabled={!canEdit} maxLength={30} value={tier.name.en} onChange={(e) => setTier(i, { name: { ...tier.name, en: e.target.value } })} className="rtl:text-right" />
                </FieldBlock>
                <FieldBlock label={t('console.settings.levelName', { lang: 'AR' })} htmlFor={`lv-ar-${tier.id}`}>
                  <Input id={`lv-ar-${tier.id}`} dir="rtl" disabled={!canEdit} maxLength={30} value={tier.name.ar} onChange={(e) => setTier(i, { name: { ...tier.name, ar: e.target.value } })} />
                </FieldBlock>
                <FieldBlock label={t('console.settings.levelMin')} htmlFor={`lv-min-${tier.id}`}>
                  <Input id={`lv-min-${tier.id}`} type="number" min={0} inputMode="numeric" dir="ltr" disabled={!canEdit || i === 0} value={Number.isNaN(tier.minCases) ? '' : tier.minCases} onChange={(e) => setTier(i, { minCases: whole(e.target.value) })} />
                </FieldBlock>
                <FieldBlock label={t('console.settings.levelGift')} htmlFor={`lv-gift-${tier.id}`}>
                  <Input id={`lv-gift-${tier.id}`} type="number" min={0} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(tier.giftCredits) ? '' : tier.giftCredits} onChange={(e) => setTier(i, { giftCredits: whole(e.target.value) })} />
                </FieldBlock>
              </FormFields>
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={!added} icon={<Plus className="size-4" aria-hidden />} onClick={() => added && setLevels({ tiers: [...draft.levels.tiers, added] })}>
              {t('console.settings.levelAdd')}
            </Button>
            <span className="text-[13px] text-ink-3">{added ? t('console.settings.levelAddHint', { count: draft.levels.tiers.length, max: 5 }) : t('console.settings.levelMax', { max: 5 })}</span>
          </div>
        )}
        <ErrorLine code={levelError ? 'level_invalid' : problems.levels} />
      </Section>

      <Section title={t('console.settings.streakTitle')} description={t('console.settings.streakHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="eng-streak" label={t('console.settings.streakEnabled')} description={t('console.settings.streakEnabledHelp')} checked={draft.streak.enabled} onChange={(v) => setStreak({ enabled: v })} disabled={!canEdit} />
        </div>
        <FormFields max={2} className={cx('mt-4', !draft.streak.enabled && 'opacity-70')}>
          <FieldBlock label={t('console.settings.streakEvery')} htmlFor="streak-weeks" hint={t('console.settings.streakEveryHelp')}>
            <Input id="streak-weeks" type="number" min={2} max={12} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.streak.everyWeeks) ? '' : draft.streak.everyWeeks} onChange={(e) => setStreak({ everyWeeks: whole(e.target.value) })} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.streakGift')} htmlFor="streak-gift" hint={t('console.settings.giftCasesHelp')}>
            <Input id="streak-gift" type="number" min={0} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.streak.giftCredits) ? '' : draft.streak.giftCredits} onChange={(e) => setStreak({ giftCredits: whole(e.target.value) })} />
          </FieldBlock>
        </FormFields>
        <p className="mt-3 text-[13.5px] font-medium text-ink-2" id="streak-cost">
          {draft.streak.giftCredits > 0 && !problems.streak ? t('console.settings.streakCost', { count: draft.streak.giftCredits, weeks: draft.streak.everyWeeks }) : t('console.settings.streakCostNone')}
        </p>
        <p className="mt-1 text-[13px] text-ink-3">{t('console.settings.rewardsCountNote')}</p>
        <ErrorLine code={Object.keys(errors).some((k) => k.startsWith('streak')) ? 'streak_invalid' : problems.streak} />
      </Section>

      <Section title={t('console.settings.weeklyTitle')} description={t('console.settings.weeklyHint')}>
        <div className="divide-y divide-line">
          <SwitchRow id="eng-weekly" label={t('console.settings.weeklyEnabled')} description={t('console.settings.weeklyEnabledHelp')} checked={draft.weeklyGoal.enabled} onChange={(v) => setWeekly({ enabled: v })} disabled={!canEdit} />
        </div>
        <FormFields max={2} className={cx('mt-4', !draft.weeklyGoal.enabled && 'opacity-70')}>
          <FieldBlock label={t('console.settings.weeklyCases')} htmlFor="weekly-cases" hint={t('console.settings.weeklyCasesHelp')}>
            <Input id="weekly-cases" type="number" min={1} max={50} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.weeklyGoal.cases) ? '' : draft.weeklyGoal.cases} onChange={(e) => setWeekly({ cases: whole(e.target.value) })} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.weeklyGift')} htmlFor="weekly-gift" hint={t('console.settings.weeklyGiftHelp')}>
            <Input id="weekly-gift" type="number" min={0} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.weeklyGoal.giftCredits) ? '' : draft.weeklyGoal.giftCredits} onChange={(e) => setWeekly({ giftCredits: whole(e.target.value) })} />
          </FieldBlock>
        </FormFields>
        <p className="mt-3 text-[13.5px] font-medium text-ink-2" id="weekly-cost">
          {draft.weeklyGoal.giftCredits > 0 && !problems.weeklyGoal ? t('console.settings.weeklyCost', { count: draft.weeklyGoal.giftCredits, cases: draft.weeklyGoal.cases }) : t('console.settings.weeklyCostNone')}
        </p>
        <p className="mt-1 text-[13px] text-ink-3">{t('console.settings.rewardsCountNote')}</p>
        <ErrorLine code={Object.keys(errors).some((k) => k.startsWith('weeklyGoal')) ? 'weekly_goal_invalid' : problems.weeklyGoal} />
      </Section>
      <SaveBar form={guarded} disabled={!canEdit} />
    </div>
  );
}

export function CreditsGroup({ settings, onSaved, canEdit }: GroupProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const form = useGroupForm(
    settings.credits,
    async (d) => {
      const latest = await adminApi.settings.put('credits', { ...d, tiers: normalizeTiers(d.tiers), topupAmounts: [...new Set(d.topupAmounts)].sort((a, b) => a - b) });
      onSaved(latest);
      return latest.credits;
    },
    t('console.settings.saved'),
  );
  const { draft, setDraft, errors } = form;
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const num = (v: string) => (v.trim() === '' ? Number.NaN : Number(v));
  const setTier = (i: number, patch: Partial<CreditsTier>) => set({ tiers: draft.tiers.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  const problem = tierProblem(draft.tiers);

  return (
    <div className="flex flex-col gap-5">
      <ViewOnly show={!canEdit} />
      <Section title={t('console.settings.creditsTitle')} description={t('console.settings.creditsHint')}>
        <div className="flex flex-col gap-5">
          <div className="divide-y divide-line">
            <SwitchRow id="cr-enabled" label={t('console.settings.creditsEnabled')} description={t('console.settings.creditsEnabledHelp')} checked={draft.enabled} onChange={(v) => set({ enabled: v })} disabled={!canEdit} />
          </div>
          <FormFields max={2}>
            <MoneyInput id="cr-price" label={t('console.settings.creditsPrice')} hint={t('console.settings.creditsPriceHint')} value={draft.pricePerCase} disabled={!canEdit} error={errors.pricePerCase ? fieldErrorText(t, errors.pricePerCase) : undefined} onChange={(v) => set({ pricePerCase: v ?? 0 })} />
            <MoneyInput id="cr-min" label={t('console.settings.creditsMin')} hint={t('console.settings.creditsMinHint')} value={draft.minTopup} disabled={!canEdit} error={errors.minTopup ? fieldErrorText(t, errors.minTopup) : undefined} onChange={(v) => set({ minTopup: v ?? 0 })} />
          </FormFields>
        </div>
      </Section>

      <Section title={t('console.settings.amountsTitle')} description={t('console.settings.amountsHint')}>
        <AmountChips amounts={draft.topupAmounts} canEdit={canEdit} lang={lang} error={errors.topupAmounts} onChange={(topupAmounts) => set({ topupAmounts })} />
      </Section>

      <Disclosure title={t('console.settings.advancedTitle')} hint={t('console.settings.advancedHint')} defaultOpen={draft.tiers.length > 0}>
      <Section title={t('console.settings.tiersTitle')} description={t('console.settings.tiersHint')}>
        <div className="flex flex-col gap-3">
          {draft.tiers.length === 0 && <p className="text-[13.5px] text-ink-3">{t('console.settings.tiersEmpty')}</p>}
          <ul className="flex flex-col gap-3">
            {draft.tiers.map((tier, i) => {
              const s = tierSummary(tier);
              return (
                <li key={i} className="rounded-xl border border-line p-3.5">
                  <div className="flex flex-wrap items-end gap-3">
                    <MoneyInput id={`tier-pay-${i}`} label={t('console.settings.tierPay')} value={tier.pay || null} disabled={!canEdit} className="min-w-40 flex-1" onChange={(v) => setTier(i, { pay: v ?? 0 })} />
                    <MoneyInput id={`tier-bonus-${i}`} label={t('console.settings.tierBonus')} value={tier.bonus} disabled={!canEdit} className="min-w-40 flex-1" onChange={(v) => setTier(i, { bonus: v ?? 0 })} />
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <IconButton label={t('console.settings.tierUp')} disabled={i === 0} onClick={() => set({ tiers: moveTier(draft.tiers, i, -1) })}>
                          <ArrowUp className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton label={t('console.settings.tierDown')} disabled={i === draft.tiers.length - 1} onClick={() => set({ tiers: moveTier(draft.tiers, i, 1) })}>
                          <ArrowDown className="size-4" aria-hidden />
                        </IconButton>
                        <IconButton label={t('console.settings.tierRemove')} onClick={() => set({ tiers: draft.tiers.filter((_, k) => k !== i) })}>
                          <Trash2 className="size-4" aria-hidden />
                        </IconButton>
                      </div>
                    )}
                  </div>
                  <p className="mt-2.5 text-[13.5px] font-medium text-ink-2" aria-live="polite">
                    {s.pay > 0
                      ? t('console.settings.tierPreview', { pay: formatEgp(s.pay, lang), get: formatEgp(s.get, lang), percent: s.percent })
                      : t('console.settings.tierPreviewEmpty')}
                  </p>
                </li>
              );
            })}
          </ul>
          {problem && (
            <p role="status" className="flex items-start gap-1.5 text-[13px] font-medium text-warn">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t(`console.settings.tierProblem.${problem}`)}
            </p>
          )}
          <ErrorLine code={errors.tiers} />
          {Object.entries(errors).some(([k]) => k.startsWith('tiers.')) && <ErrorLine code="tier_invalid" />}
          {canEdit && (
            <Button variant="secondary" className="self-start" disabled={draft.tiers.length >= MAX_TIERS} icon={<Plus className="size-4" aria-hidden />} onClick={() => set({ tiers: [...draft.tiers, { pay: 0, bonus: 0 }] })}>
              {t('console.settings.tierAdd')}
            </Button>
          )}
        </div>
      </Section>
      </Disclosure>

      <Section title={t('console.settings.reuseTitle')} description={t('console.settings.reuseHint')}>
        <FormFields max={2}>
          <FieldBlock label={t('console.settings.windowDays')} htmlFor="cr-window" hint={t('console.settings.windowDaysHint')}>
            <Input id="cr-window" type="number" min={1} max={365} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.freeWindowDays) ? '' : draft.freeWindowDays} onChange={(e) => set({ freeWindowDays: num(e.target.value) })} className={cx(errors.freeWindowDays && '!border-danger')} />
            <ErrorLine code={errors.freeWindowDays} />
          </FieldBlock>
          <FieldBlock label={t('console.settings.photoThreshold')} htmlFor="cr-photos" hint={t('console.settings.photoThresholdHint')}>
            <Input id="cr-photos" type="number" min={1} max={100} inputMode="numeric" dir="ltr" disabled={!canEdit} value={Number.isNaN(draft.photoChangeThresholdPct) ? '' : draft.photoChangeThresholdPct} onChange={(e) => set({ photoChangeThresholdPct: num(e.target.value) })} className={cx(errors.photoChangeThresholdPct && '!border-danger')} />
            <ErrorLine code={errors.photoChangeThresholdPct} />
          </FieldBlock>
        </FormFields>
      </Section>
      <SaveBar form={form} disabled={!canEdit} />
    </div>
  );
}
