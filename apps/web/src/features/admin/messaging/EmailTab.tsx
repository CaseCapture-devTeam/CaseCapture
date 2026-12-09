import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, Lock, Mail, Save, TriangleAlert } from 'lucide-react';
import { EMAIL_POSTAL_MAX, type EmailStatusResponse } from '@casecapture/shared';
import { Badge, Button, Field, Input, Switch, Textarea, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { buildEmailSettings, settingsFormChanged, settingsFormOf, type EmailSettingsForm } from '../emailLogic';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatNumber } from '../format';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';

/** Shown on every email screen while the global switch is off. */
export function EmailLockedBanner() {
  const { t } = useTranslation();
  return (
    <Callout tone="warn" className="flex items-start gap-2.5">
      <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span data-email-locked>{t('console.messaging.email.locked')}</span>
    </Callout>
  );
}

/**
 * The "Email" tab: whether email campaigns may send at all (the global switch), the sender line every marketing email must carry, and the
 * limits. Everyone with messaging access sees it; only the owner can change it. Email starts switched off: it needs a domain and a mail key.
 */
export function EmailTab({ lang, isOwner, onNewEmail }: { lang: string; isOwner: boolean; onNewEmail: () => void }) {
  const status = useLoader(() => adminApi.messaging.email.status(), []);
  if (status.error && !status.data) return <ErrorState error={status.error} onRetry={() => void status.reload()} />;
  if (!status.data) return <LoadingBlock rows={3} />;
  return <EmailSettingsView status={status.data} lang={lang} isOwner={isOwner} onSaved={() => void status.reload()} onNewEmail={onNewEmail} />;
}

function EmailSettingsView({ status, lang, isOwner, onSaved, onNewEmail }: { status: EmailStatusResponse; lang: string; isOwner: boolean; onSaved: () => void; onNewEmail: () => void }) {
  const { t } = useTranslation();
  const { settings } = status;
  const [form, setForm] = useState<EmailSettingsForm>(settingsFormOf(settings));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(settingsFormOf(settings)), [settings]);
  const dirty = settingsFormChanged(form, settings);
  const canEdit = isOwner && status.canEdit;
  const n = (v: number) => formatNumber(v, lang);

  const save = async () => {
    const built = buildEmailSettings(form);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await adminApi.messaging.email.saveSettings(built.body);
      toast(t('console.messaging.email.settings.saved'), { tone: 'ok' });
      onSaved();
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      toast(saveErrorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const err = (key: string) =>
    errors[key] ? (
      <p role="alert" className="text-[12.5px] font-medium text-danger">
        {fieldErrorText(t, errors[key]!)}
      </p>
    ) : null;
  const numberField = (key: 'emailBatchSize' | 'emailDailyCeiling', label: string, hint: string) => (
    <Field label={label} htmlFor={`email-${key}`} hint={hint}>
      <Input id={`email-${key}`} inputMode="numeric" disabled={!canEdit} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value.replace(/\D/g, '') })} aria-invalid={errors[key] ? true : undefined} className={cx('tnum', errors[key] && '!border-danger')} />
      {err(key)}
    </Field>
  );

  return (
    <div className="flex flex-col gap-5">
      {!settings.emailEnabled && <EmailLockedBanner />}

      <Section
        title={t('console.messaging.email.settings.title')}
        description={t('console.messaging.email.settings.desc')}
        actions={
          <Button variant="secondary" icon={<Mail className="size-4" aria-hidden />} onClick={onNewEmail}>
            {t('console.messaging.email.newEmail')}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Switch id="email-enabled" checked={form.emailEnabled} disabled={!canEdit} onChange={(v) => setForm({ ...form, emailEnabled: v })} label={t('console.messaging.email.settings.switchLabel')} />
            <Badge tone={settings.emailEnabled ? 'ok' : 'neutral'}>{settings.emailEnabled ? t('console.messaging.email.settings.on') : t('console.messaging.email.settings.off')}</Badge>
          </div>

          <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink-2" data-mail-status>
            {status.mailReady ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />}
            <span>{status.mailReady ? t('console.messaging.email.settings.mailReady') : t('console.messaging.email.settings.mailNotReady')}</span>
          </p>

          <div className="grid gap-4 sm:grid-cols-2">
            {numberField('emailBatchSize', t('console.messaging.email.settings.batch'), t('console.messaging.email.settings.batchHint'))}
            {numberField('emailDailyCeiling', t('console.messaging.email.settings.ceiling'), t('console.messaging.email.settings.ceilingHint'))}
          </div>
          <p className="-mt-2 text-[12.5px] text-ink-3" data-sent-today>
            {t('console.messaging.email.send.today', { n: n(status.sentLast24h), max: n(settings.emailDailyCeiling) })}
          </p>

          <Field label={t('console.messaging.email.settings.postal')} htmlFor="email-postal" hint={t('console.messaging.email.settings.postalHint')}>
            <Textarea id="email-postal" rows={3} disabled={!canEdit} maxLength={EMAIL_POSTAL_MAX} value={form.emailPostalLine} onChange={(e) => setForm({ ...form, emailPostalLine: e.target.value })} aria-invalid={errors.emailPostalLine ? true : undefined} className={cx(errors.emailPostalLine && '!border-danger')} />
            {err('emailPostalLine')}
          </Field>
          <Field label={t('console.messaging.email.settings.replyTo')} htmlFor="email-reply" hint={t('console.messaging.email.settings.replyToHint')}>
            <Input id="email-reply" type="email" dir="ltr" disabled={!canEdit} value={form.emailReplyTo} onChange={(e) => setForm({ ...form, emailReplyTo: e.target.value })} aria-invalid={errors.emailReplyTo ? true : undefined} className={cx('rtl:text-right', errors.emailReplyTo && '!border-danger')} />
            {err('emailReplyTo')}
          </Field>

          {canEdit ? (
            <div>
              <Button variant="primary" loading={busy} disabled={!dirty} icon={<Save className="size-4" aria-hidden />} onClick={() => void save()}>
                {t('common.save')}
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-ink-3">{t('console.messaging.email.settings.ownerOnly')}</p>
          )}
        </div>
      </Section>

      <Section title={t('console.messaging.email.checklist.title')} description={t('console.messaging.email.checklist.desc')}>
        <ol className="m-0 flex list-decimal flex-col gap-2 ps-5 text-[14px] leading-relaxed text-ink-2">
          {(['step1', 'step2', 'step3', 'step4'] as const).map((k) => (
            <li key={k}>{t(`console.messaging.email.checklist.${k}`)}</li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
