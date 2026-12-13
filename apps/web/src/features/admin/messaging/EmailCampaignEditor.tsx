import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Lock, Mail, MailCheck, Save, Send, Users } from 'lucide-react';
import { EMAIL_BODY_MAX, EMAIL_BUTTON_LABEL_MAX, EMAIL_SUBJECT_MAX, type CampaignDto } from '@casecapture/shared';
import { Button, Card, Field, Input, Segmented, Switch, Textarea, cx, inputCls } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { buildEmailBody, emailFormFromCampaign, emptyEmailForm, previewEmail, type EmailForm } from '../emailLogic';
import { errorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatNumber } from '../format';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock, Skeleton } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { StatusBadge, segmentName } from './CampaignsTab';
import { EmailLockedBanner } from './EmailTab';
import { EmailSendPanel } from './EmailSendPanel';

const SELECT = cx(inputCls, 'h-11 appearance-auto py-0 pe-2');
const ERROR_CODES = new Set(['subject_invalid', 'body_invalid', 'label_invalid', 'url_invalid', 'name_invalid', 'segment_invalid', 'content_invalid']);

/** One field with its label and the sentence for whatever is wrong with it (the email's own sentences: its limits differ from a banner's). */
function F({ label, hint, id, error, children, className }: { label: ReactNode; hint?: ReactNode; id: string; error?: string; children: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return (
    <Field label={label} hint={hint} htmlFor={id} className={className}>
      {children}
      {error && (
        <p role="alert" id={`${id}-err`} className="text-[12.5px] font-medium text-danger">
          {t(`console.messaging.email.err.${ERROR_CODES.has(error) ? error : 'invalid'}`)}
        </p>
      )}
    </Field>
  );
}
const bad = (error?: string) => (error ? { 'aria-invalid': true as const, className: '!border-danger' } : {});

/**
 * The email campaign form: who gets it (with the count of dentists who can actually receive it), the message in English and Arabic as plain
 * text, an optional button, and a live preview of the real email. A draft can be saved any time; "Send a test to me" mails the saved email to
 * the signed-in person only. Starting the campaign is separate from sending it: once it is started, the sending panel below appears.
 */
export function EmailCampaignEditor({ id, initial, lang, onClose }: { id: string | null; initial?: CampaignDto; lang: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<CampaignDto | null>(initial ?? null);
  const [form, setForm] = useState<EmailForm | null>(id ? (initial ? emailFormFromCampaign(initial) : null) : emptyEmailForm());
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');

  const status = useLoader(() => adminApi.messaging.email.status(), []);
  const segments = useLoader(() => adminApi.messaging.segments.list(), []);
  const loaded = useLoader(async () => (id && !initial ? adminApi.messaging.campaigns.get(id) : null), [id]);
  const segmentId = form?.segmentId ?? null;
  const audience = useLoader(async () => (form ? adminApi.messaging.email.audience(segmentId) : null), [form === null, segmentId]);

  useEffect(() => {
    if (loaded.data) {
      setCurrent(loaded.data);
      setForm(emailFormFromCampaign(loaded.data));
    }
  }, [loaded.data]);

  const placeholders = useMemo(() => ({ subject: t('console.messaging.email.form.previewSubject'), body: t('console.messaging.email.form.previewBody') }), [t]);
  const postal = status.data?.settings.emailPostalLine ?? '';
  const preview = useMemo(() => (form ? previewEmail(form, postal, placeholders) : null), [form, postal, placeholders]);

  if (id && loaded.error && !loaded.data && !current) return <ErrorState error={loaded.error} onRetry={() => void loaded.reload()} />;
  if (!form || !preview || (id && !current && loaded.loading)) return <LoadingBlock rows={4} />;

  const n = (v: number) => formatNumber(v, lang);
  const campaignStatus = current?.status ?? 'draft';
  const locked = campaignStatus === 'active' || campaignStatus === 'ended';
  const enabled = status.data?.settings.emailEnabled ?? false;
  const built = buildEmailBody(form);
  const errors: Record<string, string> = { ...(touched && !built.ok ? built.errors : {}), ...serverErrors };
  const set = <K extends keyof EmailForm>(key: K, value: EmailForm[K]) => {
    setForm({ ...form, [key]: value });
    setServerErrors({});
  };

  /** Create the draft, or save the edits; returns the saved campaign (null when something is wrong). */
  const save = async (): Promise<CampaignDto | null> => {
    setTouched(true);
    setFormError(null);
    setServerErrors({});
    if (!built.ok) return null;
    setBusy(true);
    try {
      let saved: CampaignDto;
      if (current) {
        const { kind: _kind, ...patch } = built.body;
        saved = await adminApi.messaging.campaigns.patch(current.id, patch);
      } else {
        saved = await adminApi.messaging.campaigns.create(built.body);
      }
      setCurrent(saved);
      setForm(emailFormFromCampaign(saved));
      return saved;
    } catch (e) {
      setServerErrors(fieldErrorsOf(e));
      setFormError(saveErrorText(t, e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    if (await save()) toast(t('console.messaging.done.saved'), { tone: 'ok' });
  };

  const sendTest = async () => {
    const saved = locked ? current : await save();
    if (!saved) return;
    setBusy(true);
    try {
      const r = await adminApi.messaging.email.test(saved.id);
      toast(r.delivered ? t('console.messaging.email.form.testSent', { to: r.to }) : t('console.messaging.email.form.testLogged'), { tone: r.delivered ? 'ok' : 'default' });
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const askActivate = async () => {
    if (locked || !enabled) return;
    if (await save()) setConfirmActivate(true);
  };

  const eligible = audience.data;
  const audienceLine = eligible ? t('console.messaging.email.form.eligibleLine', { n: n(eligible.eligible), total: n(eligible.total) }) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={onClose}>
            {t('console.messaging.form.back')}
          </Button>
          <h2 className="truncate text-[20px] font-bold tracking-[-0.01em] text-ink">{current ? current.name : t('console.messaging.email.form.titleNew')}</h2>
          {current && <StatusBadge status={current.status} />}
        </div>
      </div>

      {status.data && !enabled && <EmailLockedBanner />}

      {locked && (
        <Callout tone="warn">
          {campaignStatus === 'active' ? t('console.messaging.email.form.lockedActive') : t('console.messaging.form.lockedEnded')}
          {campaignStatus === 'active' && current && (
            <>
              {' '}
              <button
                type="button"
                className="font-bold underline"
                onClick={async () => {
                  try {
                    setCurrent(await adminApi.messaging.campaigns.pause(current.id));
                    toast(t('console.messaging.done.paused'), { tone: 'ok' });
                  } catch (e) {
                    toast(saveErrorText(t, e), { tone: 'error' });
                  }
                }}
              >
                {t('console.messaging.action.pause')}
              </button>
            </>
          )}
        </Callout>
      )}

      {current && status.data && campaignStatus !== 'draft' && <EmailSendPanel key={current.id} campaign={current} status={status.data} lang={lang} onChanged={() => void status.reload()} />}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_440px]">
        <form
          className="flex min-w-0 flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void saveDraft();
          }}
        >
          <fieldset disabled={locked || busy} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            <Section title={t('console.messaging.form.basics')}>
              <F id="e-name" label={t('console.messaging.form.name')} hint={t('console.messaging.form.nameHint')} error={errors.name}>
                <Input id="e-name" value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} {...bad(errors.name)} />
              </F>
            </Section>

            <Section title={t('console.messaging.form.audience')} description={t('console.messaging.email.form.audienceDesc')}>
              <div className="flex flex-col gap-3">
                <F id="e-segment" label={t('console.messaging.form.segment')} error={errors.segmentId}>
                  <select id="e-segment" value={form.segmentId ?? ''} onChange={(e) => set('segmentId', e.target.value || null)} className={SELECT}>
                    <option value="">{t('console.messaging.everyone')}</option>
                    {(segments.data?.builtin.length ?? 0) > 0 && (
                      <optgroup label={t('console.messaging.form.builtinGroup')}>
                        {segments.data!.builtin.map((s) => (
                          // An email reaches dentists who never open the app, so every ready-made group can be chosen here.
                          <option key={s.id} value={s.id}>
                            {s.builtinId ? t(`console.insights.opp.${s.builtinId}.title`, { defaultValue: s.name }) : s.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {(segments.data?.custom.length ?? 0) > 0 && (
                      <optgroup label={t('console.messaging.form.customGroup')}>
                        {segments.data!.custom.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </F>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3.5" data-email-audience aria-busy={audience.loading || undefined}>
                  <div className="flex items-start gap-2.5" role="status" aria-live="polite">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
                      <Users className="size-[18px]" aria-hidden />
                    </span>
                    {audienceLine ? (
                      <p className={cx('pt-1.5 text-[14px] font-semibold leading-snug text-ink', audience.loading && 'opacity-50')}>{audienceLine}</p>
                    ) : audience.error ? (
                      <p className="pt-1.5 text-[13px] font-medium text-danger">{errorText(t, audience.error)}</p>
                    ) : (
                      <Skeleton className="mt-2 h-5 w-64" />
                    )}
                  </div>
                  {current && segmentId !== (current.segment?.id ?? null) && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.messaging.email.form.unsavedGroup', { segment: segmentName(current, t) })}</p>}
                </div>
              </div>
            </Section>

            <Section title={t('console.messaging.email.form.message')} description={t('console.messaging.email.form.messageDesc')}>
              <div className="flex flex-col gap-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <F id="e-subject-en" label={t('console.messaging.email.form.subjectEn')} error={errors['content.subjectEn']}>
                    <Input id="e-subject-en" lang="en" dir="ltr" value={form.subjectEn} maxLength={EMAIL_SUBJECT_MAX} onChange={(e) => set('subjectEn', e.target.value)} {...bad(errors['content.subjectEn'])} />
                  </F>
                  <F id="e-subject-ar" label={t('console.messaging.email.form.subjectAr')} error={errors['content.subjectAr']}>
                    <Input id="e-subject-ar" lang="ar" dir="rtl" value={form.subjectAr} maxLength={EMAIL_SUBJECT_MAX} onChange={(e) => set('subjectAr', e.target.value)} {...bad(errors['content.subjectAr'])} />
                  </F>
                  <F id="e-body-en" label={t('console.messaging.email.form.bodyEn')} error={errors['content.bodyEn']} hint={t('console.messaging.form.chars', { n: n(form.bodyEn.length), max: n(EMAIL_BODY_MAX) })}>
                    <Textarea id="e-body-en" lang="en" dir="ltr" rows={8} value={form.bodyEn} maxLength={EMAIL_BODY_MAX} onChange={(e) => set('bodyEn', e.target.value)} {...bad(errors['content.bodyEn'])} />
                  </F>
                  <F id="e-body-ar" label={t('console.messaging.email.form.bodyAr')} error={errors['content.bodyAr']} hint={t('console.messaging.form.chars', { n: n(form.bodyAr.length), max: n(EMAIL_BODY_MAX) })}>
                    <Textarea id="e-body-ar" lang="ar" dir="rtl" rows={8} value={form.bodyAr} maxLength={EMAIL_BODY_MAX} onChange={(e) => set('bodyAr', e.target.value)} {...bad(errors['content.bodyAr'])} />
                  </F>
                </div>
                <p className="text-[12.5px] text-ink-3">{t('console.messaging.email.form.plainHint')}</p>
              </div>
            </Section>

            <Section title={t('console.messaging.form.button')} description={t('console.messaging.email.form.buttonDesc')}>
              <div className="flex flex-col gap-4">
                <Switch id="e-button" checked={form.buttonOn} onChange={(v) => set('buttonOn', v)} label={t('console.messaging.email.form.addButton')} />
                {form.buttonOn && (
                  <>
                    <div className="grid gap-4 md:grid-cols-2">
                      <F id="e-label-en" label={t('console.messaging.form.labelEn')} error={errors['content.button.labelEn']}>
                        <Input id="e-label-en" lang="en" dir="ltr" value={form.labelEn} maxLength={EMAIL_BUTTON_LABEL_MAX} onChange={(e) => set('labelEn', e.target.value)} {...bad(errors['content.button.labelEn'])} />
                      </F>
                      <F id="e-label-ar" label={t('console.messaging.form.labelAr')} error={errors['content.button.labelAr']}>
                        <Input id="e-label-ar" lang="ar" dir="rtl" value={form.labelAr} maxLength={EMAIL_BUTTON_LABEL_MAX} onChange={(e) => set('labelAr', e.target.value)} {...bad(errors['content.button.labelAr'])} />
                      </F>
                    </div>
                    <F id="e-url" label={t('console.messaging.form.url')} hint={t('console.messaging.form.urlHint')} error={errors['content.button.url']}>
                      <Input id="e-url" dir="ltr" inputMode="url" placeholder="https://" value={form.url} maxLength={500} onChange={(e) => set('url', e.target.value)} {...bad(errors['content.button.url'])} className="rtl:text-right" />
                    </F>
                  </>
                )}
              </div>
            </Section>
          </fieldset>

          <div role="alert" aria-live="assertive">
            {formError && <Callout tone="danger">{formError}</Callout>}
            {touched && !built.ok && !formError && <Callout tone="danger">{t('console.errors.fixFields')}</Callout>}
          </div>

          <Card className="sticky bottom-3 z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-3 border-line-strong px-4 py-3 shadow-lg">
            <p className="text-[13.5px] text-ink-2">{t('console.messaging.email.form.footer')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={busy} disabled={locked} icon={<Save className="size-4" aria-hidden />} onClick={() => void saveDraft()}>
                {t('console.messaging.form.saveDraft')}
              </Button>
              <Button variant="secondary" disabled={busy} icon={<MailCheck className="size-4" aria-hidden />} onClick={() => void sendTest()}>
                {t('console.messaging.email.form.testSend')}
              </Button>
              <Button variant="primary" disabled={locked || busy || !enabled} icon={enabled ? <Send className="size-4" aria-hidden /> : <Lock className="size-4" aria-hidden />} onClick={() => void askActivate()}>
                {campaignStatus === 'paused' ? t('console.messaging.action.resume') : t('console.messaging.action.activate')}
              </Button>
            </div>
          </Card>
        </form>

        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
          <Section
            title={t('console.messaging.email.form.previewSection')}
            description={t('console.messaging.email.form.previewDesc')}
            actions={
              <Segmented
                size="sm"
                value={width}
                onChange={setWidth}
                options={[
                  { value: 'desktop', label: t('console.messaging.email.form.previewDesktop') },
                  { value: 'mobile', label: t('console.messaging.email.form.previewMobile') },
                ]}
              />
            }
          >
            <p className="mb-2 flex items-start gap-2 text-[13px] text-ink-2" data-email-subject>
              <Mail className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />
              <span className="min-w-0 break-words font-semibold">{preview.subject}</span>
            </p>
            <div className="overflow-x-auto rounded-xl border border-line bg-surface-2/40 p-2" data-email-frame-box>
              {/* The preview is the real email in a locked box: no scripts, no links followed, no access to this page (sandbox with no permissions). */}
              <iframe
                title={t('console.messaging.email.form.previewFrame')}
                sandbox=""
                srcDoc={preview.html}
                referrerPolicy="no-referrer"
                data-width={width}
                className={cx('mx-auto block h-[560px] rounded-lg border-0 bg-white', width === 'mobile' ? 'w-[375px] max-w-full' : 'w-full')}
              />
            </div>
          </Section>
        </div>
      </div>

      {confirmActivate && current && (
        <ConfirmWithReason
          open
          onOpenChange={setConfirmActivate}
          reason="none"
          title={t('console.messaging.confirm.activateTitle', { name: current.name })}
          description={t('console.messaging.email.form.activateBody', { segment: segmentName(current, t) })}
          confirmLabel={t('console.messaging.action.activate')}
          onConfirm={async () => {
            // Staying on the page: the sending panel appears right under the title.
            setCurrent(await adminApi.messaging.campaigns.activate(current.id));
            toast(t('console.messaging.done.activated'), { tone: 'ok' });
          }}
        />
      )}
    </div>
  );
}
