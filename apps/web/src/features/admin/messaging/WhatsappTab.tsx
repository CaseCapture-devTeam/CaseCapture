import { FieldBlock, FormFields } from '@/ui/formField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, MessageCircle, Save, TriangleAlert } from 'lucide-react';
import { WHATSAPP_VARIABLES, isWhatsappOnlyBuiltin, renderWhatsappTemplate, type WhatsappItemDto, type WhatsappListResponse } from '@casecapture/shared';
import { Badge, Button, EmptyState, Segmented, Textarea, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../api';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { formatNumber, relativeDays } from '../format';
import { governorateLabel, specialtyLabel } from '../labels';
import { segmentIdForParam } from '../messagingLogic';
import { DataTable, type Column } from '../ui/DataTable';
import { FilterBar, SelectField } from '../ui/FilterBar';
import { Section } from '../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader, usePagedList } from '../ui/hooks';
import { insertVariable, sameTemplate, templateIsValid, templateProblems, whatsappHref, whatsappMessage, type Template } from '../whatsappLogic';

type Meta = Pick<WhatsappListResponse, 'segment' | 'template' | 'templateSaved' | 'recentDays'>;

const SAMPLE_VARS = { name: 'Dr Mona Ali', firstName: 'Mona', casesLeft: '3', planEnds: '2026-10-09', inviteLink: 'https://app.casecapture.example/register' };

/**
 * WhatsApp outreach lists: pick a segment, see the dentists in it who have a phone number, and tap a button that opens WhatsApp with
 * the message already written. Nothing is sent by the app and nothing can be exported. After messaging someone, mark them as contacted:
 * the mark shows who did it and when, so two people never write to the same dentist, and a warning shows dentists contacted from
 * another list lately. Dentists who asked not to be contacted on WhatsApp are never listed.
 */
export function WhatsappTab({ lang, listParam, onListChange }: { lang: string; listParam: string; onListChange: (id: string) => void }) {
  const { t } = useTranslation();
  const segments = useLoader(() => adminApi.messaging.segments.list(), []);
  const all = useMemo(() => [...(segments.data?.builtin ?? []), ...(segments.data?.custom ?? [])], [segments.data]);
  const selected = useMemo(() => segmentIdForParam(listParam, all) ?? all.find((s) => s.id === listParam)?.id ?? '', [listParam, all]);

  if (segments.error && !segments.data) return <ErrorState error={segments.error} onRetry={() => void segments.reload()} />;
  if (!segments.data) return <LoadingBlock rows={3} />;

  const options = [
    { value: '', label: t('console.messaging.whatsapp.choose') },
    ...segments.data.builtin.map((s) => ({
      value: s.id,
      label: isWhatsappOnlyBuiltin(s.builtinId) ? `${t(`console.insights.opp.${s.builtinId}.title`)} (${t('console.messaging.whatsapp.notInApp')})` : t(`console.insights.opp.${s.builtinId}.title`, { defaultValue: s.name }),
    })),
    ...segments.data.custom.map((s) => ({ value: s.id, label: s.name })),
  ];

  return (
    <div className="flex flex-col gap-5">
      <Callout>{t('console.messaging.whatsapp.intro')}</Callout>
      <SelectField label={t('console.messaging.whatsapp.list')} value={selected} onChange={onListChange} options={options} className="max-w-md" />
      {selected ? <WhatsappList key={selected} segmentId={selected} lang={lang} /> : <EmptyState icon={<MessageCircle className="size-6" aria-hidden />} title={t('console.messaging.whatsapp.emptyTitle')} body={t('console.messaging.whatsapp.emptyBody')} />}
    </div>
  );
}

function WhatsappList({ segmentId, lang }: { segmentId: string; lang: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<'all' | 'not_contacted'>('all');
  const [meta, setMeta] = useState<Meta | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [marking, setMarking] = useState<string | null>(null);

  const paged = usePagedList<WhatsappItemDto>(
    async (cursor) => {
      const r = await adminApi.messaging.whatsapp.list({ segmentId, filter, cursor, limit: 25 });
      if (!cursor) {
        setMeta({ segment: r.segment, template: r.template, templateSaved: r.templateSaved, recentDays: r.recentDays });
        setTotal(r.total);
      }
      return r;
    },
    (i) => i.userId,
    [segmentId, filter],
  );
  const n = (v: number) => formatNumber(v, lang);

  const mark = async (item: WhatsappItemDto) => {
    setMarking(item.userId);
    try {
      const r = await adminApi.messaging.whatsapp.contacted(segmentId, item.userId);
      paged.setItems((cur) => cur.map((x) => (x.userId === item.userId ? { ...x, contacted: r.contacted } : x)));
      toast(r.created ? t('console.messaging.whatsapp.marked') : t('console.messaging.whatsapp.alreadyMarked', { name: r.contacted.by?.name ?? '' }), { tone: r.created ? 'ok' : 'default' });
    } catch (e) {
      toast(saveErrorText(t, e), { tone: 'error' });
    } finally {
      setMarking(null);
    }
  };

  const template: Template | null = useMemo(() => (meta ? { ...meta.template } : null), [meta]);
  const reason = meta ? (meta.segment.builtinId ? t(`console.insights.opp.${meta.segment.builtinId}.title`, { defaultValue: meta.segment.name }) : meta.segment.name) : '';

  const columns: Column<WhatsappItemDto>[] = [
    {
      id: 'name',
      header: t('console.messaging.whatsapp.col.name'),
      card: 'title',
      cell: (i) => (
        <div className="min-w-0">
          <p className="max-w-[14rem] truncate font-semibold text-ink">{i.name}</p>
          <p className="mt-0.5 text-[12.5px] text-ink-3" dir="ltr" style={{ unicodeBidi: 'plaintext' }}>
            {i.phone}
          </p>
        </div>
      ),
    },
    { id: 'specialty', header: t('console.messaging.whatsapp.col.specialty'), cell: (i) => <span className="text-ink-2">{specialtyLabel(i.specialty, lang)}</span> },
    { id: 'governorate', header: t('console.messaging.whatsapp.col.governorate'), cell: (i) => <span className="text-ink-2">{governorateLabel(t, i.governorate)}</span> },
    { id: 'active', header: t('console.messaging.whatsapp.col.active'), cell: (i) => <span className="whitespace-nowrap text-ink-2">{i.lastActiveAt ? relativeDays(i.lastActiveAt, lang) : t('console.messaging.whatsapp.never')}</span> },
    { id: 'why', header: t('console.messaging.whatsapp.col.why'), cell: () => <span className="text-ink-2">{reason}</span> },
    {
      id: 'contact',
      header: t('console.messaging.whatsapp.col.contact'),
      cell: (i) => {
        const message = template ? whatsappMessage(template, i.vars) : '';
        return (
          <div className="flex min-w-[12rem] flex-col items-start gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={template ? whatsappHref(i.phone, message) : undefined}
                aria-disabled={!template || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-[10px] bg-ok px-3.5 text-[13.5px] font-semibold text-white shadow-sm hover:brightness-105"
                aria-label={t('console.messaging.whatsapp.openChat', { name: i.name })}
              >
                <MessageCircle className="size-4" aria-hidden />
                {t('console.messaging.whatsapp.button')}
              </a>
              {i.contacted ? (
                <Badge tone="ok">
                  <Check className="size-3" aria-hidden />
                  {t('console.messaging.whatsapp.contacted')}
                </Badge>
              ) : (
                <Button variant="secondary" loading={marking === i.userId} onClick={() => void mark(i)} aria-label={t('console.messaging.whatsapp.markFor', { name: i.name })}>
                  {t('console.messaging.whatsapp.mark')}
                </Button>
              )}
            </div>
            {i.contacted && (
              <p className="text-[12.5px] text-ink-3" data-contacted>
                {t('console.messaging.whatsapp.contactedBy', { when: relativeDays(i.contacted.at, lang), name: i.contacted.by?.name ?? t('console.messaging.whatsapp.someone') })}
              </p>
            )}
            {i.recent && (
              <p className="inline-flex items-start gap-1.5 rounded-lg bg-warn-soft px-2 py-1 text-[12.5px] font-medium text-warn" data-recent role="note">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {t('console.messaging.whatsapp.recent', { when: relativeDays(i.recent.at, lang), list: i.recent.list })}
              </p>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {meta && template && <TemplateEditor key={segmentId} segmentId={segmentId} saved={meta.templateSaved} initial={template} sample={paged.items[0]?.vars} onSaved={(tpl, saved) => setMeta({ ...meta, template: tpl, templateSaved: saved })} />}

      <FilterBar activeCount={filter !== 'all' ? 1 : 0} onClear={() => setFilter('all')}>
        <SelectField
          label={t('console.messaging.whatsapp.show')}
          value={filter}
          onChange={(v) => setFilter(v === 'not_contacted' ? 'not_contacted' : 'all')}
          options={[
            { value: 'all', label: t('console.messaging.whatsapp.showAll') },
            { value: 'not_contacted', label: t('console.messaging.whatsapp.showNew') },
          ]}
        />
        {total !== null && (
          <p className="self-end pb-2 text-[13.5px] font-semibold text-ink-2" role="status">
            {t('console.messaging.whatsapp.total', { count: total, n: n(total) })}
          </p>
        )}
      </FilterBar>
      {meta && meta.recentDays > 0 && <p className="-mt-2 text-[12.5px] text-ink-3">{t('console.messaging.whatsapp.recentNote', { count: meta.recentDays, n: n(meta.recentDays) })}</p>}

      <DataTable
        columns={columns}
        rows={paged.items}
        rowKey={(i) => i.userId}
        caption={t('console.messaging.whatsapp.caption')}
        loading={paged.loading}
        error={paged.error}
        onRetry={() => void paged.reload()}
        empty={<EmptyState icon={<MessageCircle className="size-6" aria-hidden />} title={t('console.messaging.whatsapp.noneTitle')} body={filter === 'not_contacted' ? t('console.messaging.whatsapp.noneNewBody') : t('console.messaging.whatsapp.noneBody')} />}
        footer={
          paged.hasMore ? (
            <div className="flex justify-center border-t border-line p-3">
              <Button variant="secondary" loading={paged.loadingMore} onClick={() => void paged.loadMore()}>
                {t('console.messaging.whatsapp.loadMore')}
              </Button>
            </div>
          ) : null
        }
      />
    </div>
  );
}

/* ------------------------------ the message ------------------------------ */

function TemplateEditor({ segmentId, saved, initial, sample, onSaved }: { segmentId: string; saved: boolean; initial: Template; sample?: WhatsappItemDto['vars']; onSaved: (t: Template, saved: boolean) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<Template>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<'en' | 'ar'>('en');
  const enRef = useRef<HTMLTextAreaElement>(null);
  const arRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(initial), [initial]);

  const problems = templateProblems(draft);
  const valid = templateIsValid(draft);
  const dirty = !sameTemplate(draft, initial) || !saved;
  const preview = renderWhatsappTemplate(draft.language === 'ar' ? draft.templateAr : draft.templateEn, sample ?? SAMPLE_VARS);

  const put = (variable: string) => {
    const el = active === 'en' ? enRef.current : arRef.current;
    const key = active === 'en' ? 'templateEn' : 'templateAr';
    const sel = el ? { start: el.selectionStart ?? draft[key].length, end: el.selectionEnd ?? draft[key].length } : null;
    const next = insertVariable(draft[key], variable, sel);
    setDraft({ ...draft, [key]: next.text });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.messaging.whatsapp.saveTemplate(segmentId, draft);
      toast(t('console.messaging.whatsapp.templateSaved'), { tone: 'ok' });
      onSaved(draft, true);
    } catch (e) {
      const f = fieldErrorsOf(e);
      setError(Object.values(f)[0] ? fieldErrorText(t, Object.values(f)[0]!) : saveErrorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const unknownLine = (names: string[]) =>
    names.length > 0 && (
      <p role="alert" className="text-[12.5px] font-medium text-danger" data-unknown-variable>
        {t('console.messaging.whatsapp.unknownVariable', { names: names.map((x) => `{{${x}}}`).join(', ') })}
      </p>
    );

  return (
    <Section title={t('console.messaging.whatsapp.templateTitle')} description={t('console.messaging.whatsapp.templateDesc')} actions={saved ? <Badge tone="ok">{t('console.messaging.whatsapp.templateSavedBadge')}</Badge> : <Badge>{t('console.messaging.whatsapp.templateDefaultBadge')}</Badge>}>
      <div className="flex flex-col gap-4" data-template-editor>
        <FormFields max={2}>
          <FieldBlock label={t('console.messaging.whatsapp.templateEn')} htmlFor="wa-template-en">
            <Textarea id="wa-template-en" ref={enRef} lang="en" dir="ltr" value={draft.templateEn} maxLength={900} onFocus={() => setActive('en')} onChange={(e) => setDraft({ ...draft, templateEn: e.target.value })} aria-invalid={problems.unknown.en.length > 0 || problems.empty.includes('en') || undefined} />
            {unknownLine(problems.unknown.en)}
          </FieldBlock>
          <FieldBlock label={t('console.messaging.whatsapp.templateAr')} htmlFor="wa-template-ar">
            <Textarea id="wa-template-ar" ref={arRef} lang="ar" dir="rtl" value={draft.templateAr} maxLength={900} onFocus={() => setActive('ar')} onChange={(e) => setDraft({ ...draft, templateAr: e.target.value })} aria-invalid={problems.unknown.ar.length > 0 || problems.empty.includes('ar') || undefined} />
            {unknownLine(problems.unknown.ar)}
          </FieldBlock>
        </FormFields>
        {(problems.empty.length > 0 || problems.tooLong.length > 0) && (
          <p role="alert" className="text-[12.5px] font-medium text-danger">
            {fieldErrorText(t, 'template_invalid')}
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-semibold text-ink-3">{t('console.messaging.whatsapp.variables')}</span>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('console.messaging.whatsapp.variables')}>
            {WHATSAPP_VARIABLES.map((v) => (
              <button key={v} type="button" onClick={() => put(v)} title={t(`console.messaging.whatsapp.var.${v}`)} className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-3 font-mono text-[12.5px] text-ink-2 transition-colors duration-150 hover:bg-surface-2">
                {`{{${v}}}`}
              </button>
            ))}
          </div>
          <p className="text-[12.5px] text-ink-3">{t('console.messaging.whatsapp.variablesHint')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13px] font-semibold text-ink-2">{t('console.messaging.whatsapp.language')}</span>
          <Segmented
            value={draft.language}
            onChange={(language) => setDraft({ ...draft, language })}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ar', label: 'العربية' },
            ]}
          />
          <span className="text-[12.5px] text-ink-3">{t('console.messaging.whatsapp.languageHint')}</span>
        </div>

        <div className="rounded-xl border border-line bg-surface-2/60 p-3.5" data-template-preview>
          <p className="text-[12px] font-semibold text-ink-3">{t('console.messaging.whatsapp.preview')}</p>
          <p className="mt-1.5 whitespace-pre-line text-[14px] leading-relaxed text-ink" dir={draft.language === 'ar' ? 'rtl' : 'ltr'} lang={draft.language}>
            {preview}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={busy} disabled={!valid || !dirty} icon={<Save className="size-4" aria-hidden />} onClick={() => void save()}>
            {t('console.messaging.whatsapp.saveTemplate')}
          </Button>
          {error && (
            <p role="alert" className={cx('text-[13px] font-medium text-danger')}>
              {error}
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}
