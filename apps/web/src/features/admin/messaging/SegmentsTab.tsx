import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { OPPORTUNITY_IDS, SEGMENT_FIELDS, isWhatsappOnlyBuiltin, type SegmentDto, type SegmentRule } from '@casecapture/shared';
import { Badge, Button, EmptyState, Field, IconButton, Input, Textarea, cx } from '@/ui/primitives';
import { Dialog, Menu, confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatNumber } from '../format';
import { builderProblems, canAddRow, initialBuilder, toBuilder, toRule, type BuilderState } from '../messagingLogic';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { PreviewPanel } from './PreviewPanel';
import { RuleBuilder } from './RuleBuilder';
import { usePreview } from './usePreview';
import { messagingNewLink } from './links';
import { useAdmin } from '../access';
import { canUseWhatsapp, whatsappListLink } from '../whatsappLogic';

/** The six groups of the Insights page (read-only, with live counts) and the owner's own saved segments. */
export function SegmentsTab({ lang, onChanged }: { lang: string; onChanged?: () => void }) {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useLoader(() => adminApi.messaging.segments.list(), []);
  const canWhatsapp = canUseWhatsapp(useAdmin((st) => st.me?.permissions));
  const [editing, setEditing] = useState<SegmentDto | 'new' | null>(null);
  const n = (v: number) => formatNumber(v, lang);

  const remove = async (s: SegmentDto) => {
    const ok = await confirmDialog({ title: t('console.messaging.segments.deleteTitle', { name: s.name }), body: t('console.messaging.segments.deleteBody'), confirmLabel: t('console.messaging.segments.delete'), danger: true });
    if (!ok) return;
    try {
      await adminApi.messaging.segments.remove(s.id);
      toast(t('console.messaging.done.segmentDeleted'), { tone: 'ok' });
      void reload();
      onChanged?.();
    } catch (e) {
      toast(saveErrorText(t, e), { tone: 'error' });
    }
  };

  if (error && !data) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <LoadingBlock rows={3} />;

  return (
    <div className="flex flex-col gap-6">
      <Section title={t('console.messaging.segments.builtinTitle')} description={t('console.messaging.segments.builtinDesc')} actions={<Badge>{t('console.messaging.segments.readOnly')}</Badge>}>
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
          {data.builtin.map((s) => (
            <li key={s.id} className="flex flex-col rounded-[var(--radius)] border border-line bg-surface p-4" data-segment-builtin={s.builtinId}>
              <h3 className="text-[14.5px] font-semibold text-ink">{t(`console.insights.opp.${s.builtinId}.title`, { defaultValue: s.name })}</h3>
              <p className="mt-2 text-[24px] font-bold leading-tight text-ink tnum">{t('console.insights.unit.dentists', { count: s.count, n: n(s.count) })}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">{t(`console.insights.opp.${s.builtinId}.hint`, { defaultValue: '' })}</p>
              <div className="mt-auto pt-3">
                {isWhatsappOnlyBuiltin(s.builtinId) ? (
                  // These dentists do not open the app: a message inside it would never reach them. WhatsApp is the way.
                  <>
                    <Badge tone="neutral">{t('console.messaging.autopilot.whatsappOnlyBadge')}</Badge>
                    {canWhatsapp && (
                      <Link to={whatsappListLink(s.builtinId!)} className="ms-2 inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-[14px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-2">
                        {t('console.messaging.autopilot.openWhatsapp')}
                      </Link>
                    )}
                  </>
                ) : (
                  <Link to={messagingNewLink(s.builtinId!)} className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-[14px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-2">
                    {t('console.messaging.segments.messageThem')}
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12.5px] text-ink-3">{t('console.messaging.segments.countsNote', { n: formatNumber(OPPORTUNITY_IDS.length, lang) })}</p>
      </Section>

      <Section
        title={t('console.messaging.segments.customTitle')}
        description={t('console.messaging.segments.customDesc')}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing('new')}>
            {t('console.messaging.segments.new')}
          </Button>
        }
      >
        {data.custom.length === 0 ? (
          <EmptyState title={t('console.messaging.segments.emptyTitle')} body={t('console.messaging.segments.emptyBody')} />
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
            {data.custom.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-segment-custom={s.id}>
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-[14.5px] font-semibold text-ink">{s.name}</p>
                  <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-3">{s.description || ruleSummary(s.rule, lang)}</p>
                </div>
                <p className="text-[14px] font-semibold text-ink tnum">{t('console.insights.unit.dentists', { count: s.count, n: n(s.count) })}</p>
                <Link to={messagingNewLink(s.id)} className="inline-flex min-h-11 items-center rounded-xl border border-line px-3.5 text-[13.5px] font-semibold text-ink hover:bg-surface-2">
                  {t('console.messaging.segments.messageThem')}
                </Link>
                <Menu
                  trigger={
                    <IconButton label={t('console.messaging.segments.actions', { name: s.name })}>
                      <MoreHorizontal className="size-[18px]" aria-hidden />
                    </IconButton>
                  }
                  items={[
                    { label: t('console.messaging.segments.edit'), icon: <Pencil />, onSelect: () => setEditing(s) },
                    { label: t('console.messaging.segments.delete'), icon: <Trash2 />, danger: true, separatorBefore: true, onSelect: () => remove(s) },
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
        {loading && data && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.insights.refreshing')}</p>}
      </Section>

      {editing && (
        <SegmentEditor
          key={editing === 'new' ? 'new' : editing.id}
          segment={editing === 'new' ? null : editing}
          lang={lang}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

/** "Governorate is Cairo · Level is gold": a short plain line for a saved rule, in the console's language. */
export function ruleSummary(rule: SegmentRule, lang: string): string {
  const list = 'all' in rule ? rule.all : rule.any;
  const joiner = 'all' in rule ? ' · ' : ' / ';
  return list
    .map((node) => ('field' in node ? SEGMENT_FIELDS[node.field].label[lang === 'ar' ? 'ar' : 'en'] : '( … )'))
    .join(joiner);
}

function SegmentEditor({ segment, lang, onClose, onSaved }: { segment: SegmentDto | null; lang: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(segment?.name ?? '');
  const [description, setDescription] = useState(segment?.description ?? '');
  const [state, setState] = useState<BuilderState>(() => (segment ? toBuilder(segment.rule) : initialBuilder()));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const problems = useMemo(() => builderProblems(state), [state]);
  const rule = useMemo(() => (problems.length === 0 ? toRule(state) : null), [state, problems]);
  const preview = usePreview(rule ? { rule } : null);
  const nameMissing = name.trim().length === 0;
  const ruleError = Object.entries(errors).find(([key]) => key === 'rule' || key.startsWith('rule.'))?.[1];

  const save = async () => {
    setTouched(true);
    if (busy || nameMissing || !rule) return;
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      const body = { name: name.trim(), description: description.trim() || undefined, rule };
      if (segment) await adminApi.messaging.segments.patch(segment.id, { name: body.name, description: description.trim() || null, rule });
      else await adminApi.messaging.segments.create(body);
      toast(t('console.messaging.done.segmentSaved'), { tone: 'ok' });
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
      size="lg"
      title={segment ? t('console.messaging.segments.editTitle') : t('console.messaging.segments.newTitle')}
      description={t('console.messaging.segments.editDesc')}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!rule} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={t('console.messaging.segments.name')} htmlFor="segment-name">
          <Input id="segment-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-invalid={(touched && nameMissing) || !!errors.name || undefined} className={cx((touched && nameMissing) || errors.name ? '!border-danger' : undefined)} autoFocus />
          {((touched && nameMissing) || errors.name) && (
            <p role="alert" className="text-[12.5px] font-medium text-danger">
              {fieldErrorText(t, errors.name ?? 'name_invalid')}
            </p>
          )}
        </Field>
        <Field label={t('console.messaging.segments.description')} htmlFor="segment-desc" hint={t('console.messaging.segments.descriptionHint')}>
          <Textarea id="segment-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className="min-h-16" />
        </Field>
        <div>
          <h3 className="mb-2 text-[14px] font-bold text-ink">{t('console.messaging.segments.rule')}</h3>
          <RuleBuilder state={state} onChange={setState} lang={lang} />
          {ruleError && <p role="alert" className="mt-2 text-[12.5px] font-medium text-danger">{fieldErrorText(t, ruleError)}</p>}
          {problems.includes('too_many_values') ? (
            <p role="alert" className="mt-2 text-[12.5px] font-medium text-danger">
              {fieldErrorText(t, 'too_many_values')}
            </p>
          ) : (
            problems.length > 0 && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.messaging.builder.needOne')}</p>
          )}
          {!canAddRow(state) && <p className="mt-2 text-[12.5px] text-ink-3">{t('console.messaging.builder.full')}</p>}
        </div>
        <PreviewPanel state={preview} lang={lang} />
        <div role="alert" aria-live="assertive">
          {formError && <Callout tone="danger">{formError}</Callout>}
        </div>
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {t('common.save')}
        </button>
      </form>
    </Dialog>
  );
}
