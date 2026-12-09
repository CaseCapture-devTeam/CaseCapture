import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Gift, Lock, Megaphone, Save, Send } from 'lucide-react';
import { CTA_KINDS, isWhatsappOnlyBuiltin, type CampaignDto, type SegmentDto } from '@casecapture/shared';
import { Badge, Button, Card, Field, Input, Segmented, Switch, Textarea, cx, inputCls } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useMediaQuery } from '@/lib/hooks';
import { AnnouncementBanner, AnnouncementPopupPreview, PreviewFrame } from '@/features/announcements/views';
import { adminApi } from '../api';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatEgp, formatNumber } from '../format';
import { EVERYONE_RULE, buildCampaignBody, emptyCampaignForm, formFromCampaign, giftCost, previewAnnouncement, segmentIdForParam, type CampaignForm } from '../messagingLogic';
import { ConfirmWithReason } from '../ui/ConfirmWithReason';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { PreviewPanel } from './PreviewPanel';
import { usePreview } from './usePreview';
import { StatusBadge, segmentName } from './CampaignsTab';

const SELECT = cx(inputCls, 'h-11 appearance-auto py-0 pe-2');

/** One field with its label and the sentence for whatever is wrong with it (client check or the server's own answer). */
function F({ label, hint, id, error, children, className }: { label: ReactNode; hint?: ReactNode; id: string; error?: string; children: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return (
    <Field label={label} hint={hint} htmlFor={id} className={className}>
      {children}
      {error && (
        <p role="alert" id={`${id}-err`} className="text-[12.5px] font-medium text-danger">
          {fieldErrorText(t, error)}
        </p>
      )}
    </Field>
  );
}
const bad = (error?: string) => (error ? { 'aria-invalid': true as const, className: '!border-danger' } : {});

/**
 * The campaign form: audience, message in English and Arabic with a live preview of what the dentist sees, the button, the
 * schedule and, for a gift, the credits with a clear cost line. A draft can be saved at any time; activating asks first.
 * `?segment=<id or Insights opportunity id>` picks the audience (the Insights page links here).
 */
export function CampaignEditor({ id, initial, prefillSegment, lang, isOwner, onClose }: { id: string | null; initial?: CampaignDto; prefillSegment: string; lang: string; isOwner: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<CampaignDto | null>(initial ?? null);
  const [form, setForm] = useState<CampaignForm | null>(id ? (initial ? formFromCampaign(initial) : null) : emptyCampaignForm());
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [previewLang, setPreviewLang] = useState<'en' | 'ar'>(lang === 'ar' ? 'ar' : 'en');
  const wide = useMediaQuery('(min-width: 1024px)');

  const segments = useLoader(() => adminApi.messaging.segments.list(), []);
  const prices = useLoader(() => adminApi.messaging.campaigns.list({ status: 'draft' }), []);
  const loaded = useLoader(async () => (id && !initial ? adminApi.messaging.campaigns.get(id) : null), [id]);

  // An existing campaign fills the form once it arrives.
  useEffect(() => {
    if (loaded.data) {
      setCurrent(loaded.data);
      setForm(formFromCampaign(loaded.data));
    }
  }, [loaded.data]);

  // A new campaign from the Insights page (or a segment's "Message these dentists" link) starts with that audience chosen.
  const allSegments = useMemo(() => [...(segments.data?.builtin ?? []), ...(segments.data?.custom ?? [])], [segments.data]);
  useEffect(() => {
    if (id || !prefillSegment || !segments.data) return;
    const sid = segmentIdForParam(prefillSegment, allSegments) ?? allSegments.find((s) => s.id === prefillSegment)?.id ?? null;
    // (A group of dentists who do not open the app cannot be a campaign audience: nothing is chosen for it.)
    const picked = allSegments.find((s) => s.id === sid);
    if (sid && !isWhatsappOnlyBuiltin(picked?.builtinId)) setForm((f) => (f ? { ...f, segmentId: sid } : f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments.data, prefillSegment, id]);

  const audience = usePreview(form ? (form.segmentId ? { segmentId: form.segmentId } : { rule: EVERYONE_RULE }) : null, 150);

  if (id && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={() => void loaded.reload()} />;
  if (!form || (id && !current && loaded.loading)) return <LoadingBlock rows={4} />;

  const price = prices.data?.pricePerCase ?? 0;
  const status = current?.status ?? 'draft';
  const locked = status === 'active' || status === 'ended';
  const giftLocked = form.kind === 'gift' && !isOwner;
  const readOnly = locked || giftLocked;
  const built = buildCampaignBody(form);
  const errors: Record<string, string> = { ...(touched && !built.ok ? built.errors : {}), ...serverErrors };
  const set = <K extends keyof CampaignForm>(key: K, value: CampaignForm[K]) => {
    setForm({ ...form, [key]: value });
    setServerErrors((e) => (e[key] || e[`content.${String(key)}`] ? {} : e));
  };
  const count = audience.data?.count ?? null;
  const cost = form.kind === 'gift' ? giftCost(form, count, price) : null;
  const n = (v: number) => formatNumber(v, lang);
  const pa = previewAnnouncement(form, { title: t('console.messaging.form.previewTitle'), body: t('console.messaging.form.previewBody') });

  /** Create the draft, or save the edits; returns the saved campaign (or null when something is wrong). */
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
      setForm(formFromCampaign(saved));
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

  const askActivate = async () => {
    if (readOnly) return;
    // Save first (so what is activated is exactly what is on screen), then ask.
    if (await save()) setConfirmActivate(true);
  };

  const dateRow = (label: string, mode: 'now' | 'later' | 'never' | 'on', modeKey: 'startMode' | 'endMode', valueKey: 'startsAt' | 'endsAt', options: { value: string; label: string }[], err?: string) => (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-semibold text-ink-2">{label}</span>
      <Segmented value={mode} onChange={(v) => set(modeKey, v as never)} options={options as never} className="self-start" />
      {(mode === 'later' || mode === 'on') && (
        <F id={`f-${valueKey}`} label={t('console.messaging.form.dateTime')} error={err}>
          <input id={`f-${valueKey}`} type="datetime-local" value={form[valueKey]} disabled={readOnly} onChange={(e) => set(valueKey, e.target.value)} className={cx(inputCls, 'h-11 py-0', err && '!border-danger')} aria-invalid={err ? true : undefined} />
        </F>
      )}
    </div>
  );

  const preview = (
    <Section
      title={t('console.messaging.form.previewSection')}
      description={t('console.messaging.form.previewDesc')}
      actions={
        <Segmented
          size="sm"
          value={previewLang}
          onChange={setPreviewLang}
          options={[
            { value: 'en', label: 'EN', ariaLabel: t('console.messaging.form.previewEn') },
            { value: 'ar', label: 'ع', ariaLabel: t('console.messaging.form.previewAr') },
          ]}
        />
      }
    >
      <div data-campaign-preview>
        {form.display === 'banner' ? (
          <PreviewFrame>
            <AnnouncementBanner a={pa} lang={previewLang} canInvite />
            <div aria-hidden className="space-y-2 p-4">
              <div className="h-3 w-2/5 rounded bg-surface-3" />
              <div className="h-3 w-3/5 rounded bg-surface-2" />
              <div className="h-3 w-1/2 rounded bg-surface-2" />
            </div>
          </PreviewFrame>
        ) : (
          <div className="grid place-items-center rounded-xl bg-[rgb(8_12_18/0.55)] p-4">
            <AnnouncementPopupPreview a={pa} lang={previewLang} canInvite />
          </div>
        )}
      </div>
      <p className="mt-2 text-[12.5px] text-ink-3">{t('console.messaging.form.previewNote')}</p>
    </Section>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" icon={<ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />} onClick={onClose}>
            {t('console.messaging.form.back')}
          </Button>
          <h2 className="truncate text-[20px] font-bold tracking-[-0.01em] text-ink">{current ? current.name : t('console.messaging.form.titleNew')}</h2>
          {current && <StatusBadge status={current.status} />}
        </div>
      </div>

      {locked && (
        <Callout tone="warn">
          {status === 'active' ? t('console.messaging.form.lockedActive') : t('console.messaging.form.lockedEnded')}
          {status === 'active' && current && (
            <>
              {' '}
              <button
                type="button"
                className="font-bold underline"
                onClick={async () => {
                  try {
                    const paused = await adminApi.messaging.campaigns.pause(current.id);
                    setCurrent(paused);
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
      {giftLocked && !locked && (
        <Callout tone="warn">
          <Lock className="me-1.5 inline size-4 align-text-bottom" aria-hidden />
          {t('console.messaging.form.ownerOnly')}
        </Callout>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <form
          className="flex min-w-0 flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void saveDraft();
          }}
        >
          <fieldset disabled={readOnly || busy} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            <Section title={t('console.messaging.form.basics')}>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <span className="text-[13px] font-semibold text-ink-2">{t('console.messaging.form.kind')}</span>
                  <Segmented
                    value={form.kind}
                    onChange={(k) => {
                      // A different kind starts the gift fields again; an existing campaign keeps its kind.
                      // (Only the owner can start a gift, so for anyone else the Gift choice does nothing.)
                      if (current || (k === 'gift' && !isOwner)) return;
                      setForm({ ...form, kind: k, giftCredits: k === 'gift' ? (form.giftCredits === '0' ? '1' : form.giftCredits) : '0', maxRecipients: k === 'gift' && form.maxRecipients === '' ? '50' : form.maxRecipients });
                    }}
                    options={[
                      { value: 'announcement', label: t('console.messaging.kind.announcement') },
                      { value: 'gift', label: isOwner ? t('console.messaging.kind.gift') : <span className="inline-flex items-center gap-1.5"><Lock className="size-3.5" aria-hidden />{t('console.messaging.kind.gift')}</span>, ariaLabel: isOwner ? undefined : t('console.messaging.form.giftOwnerOnlyLabel') },
                    ]}
                    className="self-start"
                  />
                  <p className="text-[12.5px] text-ink-3">{form.kind === 'gift' || !isOwner ? t('console.messaging.form.kindGiftHint') : t('console.messaging.form.kindAnnouncementHint')}</p>
                </div>
                <F id="f-name" label={t('console.messaging.form.name')} hint={t('console.messaging.form.nameHint')} error={errors.name}>
                  <Input id="f-name" value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} {...bad(errors.name)} />
                </F>
              </div>
            </Section>

            <Section title={t('console.messaging.form.audience')} description={t('console.messaging.form.audienceDesc')}>
              <div className="flex flex-col gap-3">
                <F id="f-segment" label={t('console.messaging.form.segment')} error={errors.segmentId}>
                  <select id="f-segment" value={form.segmentId ?? ''} onChange={(e) => set('segmentId', e.target.value || null)} className={SELECT}>
                    <option value="">{t('console.messaging.everyone')}</option>
                    {(segments.data?.builtin.length ?? 0) > 0 && (
                      <optgroup label={t('console.messaging.form.builtinGroup')}>
                        {segments.data!.builtin.map((s) => (
                          // The groups of dentists who do not open the app cannot be reached in it: shown, but not choosable (WhatsApp lists are for them).
                          <option key={s.id} value={s.id} disabled={isWhatsappOnlyBuiltin(s.builtinId)}>
                            {segOptionLabel(s, t)}
                            {isWhatsappOnlyBuiltin(s.builtinId) ? ` (${t('console.messaging.whatsapp.notInApp')})` : ''}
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
                <PreviewPanel state={audience} lang={lang} showNames={false} />
              </div>
            </Section>

            <Section title={t('console.messaging.form.message')} description={t('console.messaging.form.messageDesc')}>
              <div className="flex flex-col gap-4">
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
                  <p className="text-[12.5px] text-ink-3">{form.display === 'banner' ? t('console.messaging.form.bannerHint') : t('console.messaging.form.popupHint')}</p>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <F id="f-title-en" label={t('console.messaging.form.titleEn')} error={errors['content.titleEn']}>
                    <Input id="f-title-en" lang="en" dir="ltr" value={form.titleEn} maxLength={80} onChange={(e) => set('titleEn', e.target.value)} {...bad(errors['content.titleEn'])} />
                  </F>
                  <F id="f-title-ar" label={t('console.messaging.form.titleAr')} error={errors['content.titleAr']}>
                    <Input id="f-title-ar" lang="ar" dir="rtl" value={form.titleAr} maxLength={80} onChange={(e) => set('titleAr', e.target.value)} {...bad(errors['content.titleAr'])} />
                  </F>
                  <F id="f-body-en" label={t('console.messaging.form.bodyEn')} error={errors['content.bodyEn']} hint={t('console.messaging.form.chars', { n: form.bodyEn.length, max: 600 })}>
                    <Textarea id="f-body-en" lang="en" dir="ltr" value={form.bodyEn} maxLength={600} onChange={(e) => set('bodyEn', e.target.value)} {...bad(errors['content.bodyEn'])} />
                  </F>
                  <F id="f-body-ar" label={t('console.messaging.form.bodyAr')} error={errors['content.bodyAr']} hint={t('console.messaging.form.chars', { n: form.bodyAr.length, max: 600 })}>
                    <Textarea id="f-body-ar" lang="ar" dir="rtl" value={form.bodyAr} maxLength={600} onChange={(e) => set('bodyAr', e.target.value)} {...bad(errors['content.bodyAr'])} />
                  </F>
                </div>
                <Switch id="f-dismissible" checked={form.dismissible} onChange={(v) => set('dismissible', v)} label={t('console.messaging.form.dismissible')} />
                <p className="-mt-2 text-[12.5px] text-ink-3">{form.dismissible ? t('console.messaging.form.dismissibleHint') : t('console.messaging.form.notDismissibleHint')}</p>
              </div>
            </Section>

            {!wide && preview}

            <Section title={t('console.messaging.form.button')} description={t('console.messaging.form.buttonDesc')}>
              <div className="flex flex-col gap-4">
                <F id="f-cta" label={t('console.messaging.form.ctaKind')} error={errors['content.cta.kind']}>
                  <select id="f-cta" value={form.ctaKind} onChange={(e) => set('ctaKind', e.target.value as CampaignForm['ctaKind'])} className={SELECT}>
                    <option value="none">{t('console.messaging.cta.none')}</option>
                    {CTA_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`console.messaging.cta.${k}`)}
                      </option>
                    ))}
                  </select>
                </F>
                {form.ctaKind !== 'none' && (
                  <>
                    <div className="grid gap-4 md:grid-cols-2">
                      <F id="f-label-en" label={t('console.messaging.form.labelEn')} hint={form.ctaKind === 'link' ? undefined : t('console.messaging.form.labelOptional')} error={errors['content.cta.labelEn']}>
                        <Input id="f-label-en" lang="en" dir="ltr" value={form.labelEn} maxLength={40} onChange={(e) => set('labelEn', e.target.value)} {...bad(errors['content.cta.labelEn'])} />
                      </F>
                      <F id="f-label-ar" label={t('console.messaging.form.labelAr')} error={errors['content.cta.labelAr']}>
                        <Input id="f-label-ar" lang="ar" dir="rtl" value={form.labelAr} maxLength={40} onChange={(e) => set('labelAr', e.target.value)} {...bad(errors['content.cta.labelAr'])} />
                      </F>
                    </div>
                    {form.ctaKind === 'link' && (
                      <F id="f-url" label={t('console.messaging.form.url')} hint={t('console.messaging.form.urlHint')} error={errors['content.cta.url']}>
                        <Input id="f-url" dir="ltr" inputMode="url" placeholder="https://" value={form.url} maxLength={500} onChange={(e) => set('url', e.target.value)} {...bad(errors['content.cta.url'])} className="rtl:text-right" />
                      </F>
                    )}
                  </>
                )}
              </div>
            </Section>

            {form.kind === 'gift' && (
              <Section title={t('console.messaging.form.gift')} description={t('console.messaging.form.giftDesc')} actions={<Badge tone="warn">{t('console.messaging.form.ownerBadge')}</Badge>}>
                <div className="flex flex-col gap-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <F id="f-credits" label={t('console.messaging.form.giftCredits')} hint={t('console.messaging.form.giftCreditsHint')} error={errors.giftCredits}>
                      <Input id="f-credits" inputMode="numeric" value={form.giftCredits} onChange={(e) => set('giftCredits', e.target.value.replace(/\D/g, ''))} {...bad(errors.giftCredits)} className="tnum" />
                    </F>
                    <F id="f-cap" label={t('console.messaging.form.cap')} hint={t('console.messaging.form.capHint')} error={errors.maxRecipients}>
                      <Input id="f-cap" inputMode="numeric" value={form.maxRecipients} onChange={(e) => set('maxRecipients', e.target.value.replace(/\D/g, ''))} {...bad(errors.maxRecipients)} className="tnum" />
                    </F>
                  </div>
                  <p className="flex items-start gap-2.5 rounded-xl bg-reward-soft px-3.5 py-3 text-[14px] font-semibold leading-snug text-reward-text" data-cost-line role="status" aria-live="polite">
                    <Gift className="mt-0.5 size-5 shrink-0" aria-hidden />
                    {cost
                      ? t('console.messaging.form.cost', { count: cost.recipients, dn: n(cost.recipients), cases: t('console.messaging.form.caseCount', { count: cost.credits, cn: n(cost.credits) }), amount: formatEgp(cost.piasters, lang) })
                      : price <= 0
                        ? t('console.messaging.form.costNoPrice')
                        : t('console.messaging.form.costUnknown')}
                  </p>
                </div>
              </Section>
            )}

            <Section title={t('console.messaging.form.schedule')} description={t('console.messaging.form.scheduleDesc')}>
              <div className="grid gap-5 md:grid-cols-2">
                {dateRow(
                  t('console.messaging.form.start'),
                  form.startMode,
                  'startMode',
                  'startsAt',
                  [
                    { value: 'now', label: t('console.messaging.form.startNow') },
                    { value: 'later', label: t('console.messaging.form.startLater') },
                  ],
                  errors.startsAt,
                )}
                {dateRow(
                  t('console.messaging.form.end'),
                  form.endMode,
                  'endMode',
                  'endsAt',
                  [
                    { value: 'never', label: t('console.messaging.form.endNever') },
                    { value: 'on', label: t('console.messaging.form.endOn') },
                  ],
                  errors.endsAt,
                )}
              </div>
            </Section>
          </fieldset>

          <div role="alert" aria-live="assertive">
            {formError && <Callout tone="danger">{formError}</Callout>}
            {touched && !built.ok && !formError && <Callout tone="danger">{t('console.errors.fixFields')}</Callout>}
          </div>

          <Card className="sticky bottom-3 z-[var(--z-sticky)] flex flex-wrap items-center justify-between gap-3 border-line-strong px-4 py-3 shadow-lg">
            <p className="text-[13.5px] text-ink-2">{t('console.messaging.form.footer')}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" loading={busy} disabled={readOnly} icon={<Save className="size-4" aria-hidden />} onClick={() => void saveDraft()}>
                {t('console.messaging.form.saveDraft')}
              </Button>
              <Button variant="primary" disabled={readOnly || busy} icon={<Send className="size-4" aria-hidden />} onClick={() => void askActivate()}>
                {status === 'paused' ? t('console.messaging.action.resume') : t('console.messaging.action.activate')}
              </Button>
            </div>
          </Card>
        </form>

        {wide && <div className="sticky top-4 flex min-w-0 flex-col gap-4">{preview}</div>}
      </div>

      {confirmActivate && current && (
        <ConfirmWithReason
          open
          onOpenChange={setConfirmActivate}
          reason="none"
          title={t('console.messaging.confirm.activateTitle', { name: current.name })}
          description={
            current.kind === 'gift'
              ? t('console.messaging.confirm.activateGift', {
                  count: current.maxRecipients ?? 0,
                  n: n(current.maxRecipients ?? 0),
                  credits: current.giftCredits,
                  amount: formatEgp(cost?.piasters ?? current.giftCredits * (current.maxRecipients ?? 0) * price, lang),
                  segment: segmentName(current, t),
                })
              : t('console.messaging.confirm.activateBody', { segment: segmentName(current, t) })
          }
          confirmLabel={t('console.messaging.action.activate')}
          onConfirm={async () => {
            await adminApi.messaging.campaigns.activate(current.id);
            toast(t('console.messaging.done.activated'), { tone: 'ok' });
            onClose();
          }}
        >
          <p className="flex items-center gap-2 text-[13.5px] text-ink-2">
            <Megaphone className="size-4 shrink-0 text-ink-3" aria-hidden />
            {t('console.messaging.confirm.how')}
          </p>
        </ConfirmWithReason>
      )}
    </div>
  );
}

function segOptionLabel(s: SegmentDto, t: ReturnType<typeof useTranslation>['t']): string {
  return s.builtinId ? t(`console.insights.opp.${s.builtinId}.title`, { defaultValue: s.name }) : s.name;
}
