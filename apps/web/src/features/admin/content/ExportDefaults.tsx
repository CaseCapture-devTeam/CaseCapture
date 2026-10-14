import { FieldBlock, FormFields } from '@/ui/formField';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';
import { CONTENT_LIMITS, type ExportAccessKind, type ExportDefaults as Defaults } from '@casecapture/shared';
import { Section } from '../ui/Section';
import { Callout } from '../ui/States';
import { catalogOptions, defaultsLockedForPlan, type DefaultField } from './accessLogic';
import { setDefaults } from './docOps';
import { useEditor } from './editorStore';
import { ContentSelect, IssueLine, TextField } from './ui';
import { issueMap } from './paths';

type SelectField = DefaultField | 'transition';

/** The order the selects appear in, and the catalogue each one draws from. */
const FIELDS: { field: SelectField; kind: ExportAccessKind | 'transitions' }[] = [
  { field: 'theme', kind: 'themes' },
  { field: 'design', kind: 'designs' },
  { field: 'arrange', kind: 'arranges' },
  { field: 'bgfx', kind: 'backgrounds' },
  { field: 'ifont', kind: 'fonts' },
  { field: 'istyle', kind: 'webStyles' },
  { field: 'motion', kind: 'motions' },
  { field: 'transition', kind: 'transitions' },
];

/** `/admin/content/defaults`: what a new case starts with for exports, and the watermark line. */
export default function ExportDefaults() {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const issues = useEditor((s) => s.issues);
  const edit = useEditor((s) => s.edit);
  const map = useMemo(() => issueMap(issues), [issues]);
  if (!doc) return null;

  const d = doc.exportDefaults;
  const patch = (p: Partial<Defaults>) => edit((x) => setDefaults(x, p));
  const locked = defaultsLockedForPlan(doc, 'trial');
  const lockedText = locked.map((f) => t(`console.content.defaults.${f}`)).join(', ');

  return (
    <div className="flex flex-col gap-5">
      {locked.length > 0 && (
        <Callout tone="warn" className="flex items-start gap-2">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{t('console.content.defaults.lockedWarning', { fields: lockedText })}</span>
        </Callout>
      )}

      <Section title={t('console.content.defaults.designs')} description={t('console.content.defaults.designsHint')}>
        <FormFields max={3}>
          {FIELDS.map(({ field, kind }) => {
            const id = `default-${field}`;
            const isLocked = field !== 'transition' && (locked as string[]).includes(field);
            const known = catalogOptions(kind);
            const value = d[field];
            const code = map[`exportDefaults.${field}`];
            return (
              <FieldBlock key={field} label={t(`console.content.defaults.${field}`)} htmlFor={id} hint={isLocked ? undefined : t(`console.content.defaults.${field}Hint`)}>
                <ContentSelect id={id} data-path={`exportDefaults.${field}`} value={value} aria-invalid={!!code || undefined} className={code ? '!border-danger' : undefined} onChange={(e) => patch({ [field]: e.target.value } as Partial<Defaults>)}>
                  {!known.some((o) => o.id === value) && <option value={value}>{value || '—'}</option>}
                  {known.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </ContentSelect>
                {isLocked && (
                  <p className="flex items-start gap-1.5 text-[12.5px] font-medium text-warn">
                    <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {t('console.content.defaults.lockedForTrial')}
                  </p>
                )}
                <IssueLine code={code} />
              </FieldBlock>
            );
          })}
          <FieldBlock label={t('console.content.defaults.lang')} htmlFor="default-lang" hint={t('console.content.defaults.langHint')}>
            <ContentSelect id="default-lang" data-path="exportDefaults.lang" value={d.lang} onChange={(e) => patch({ lang: e.target.value === 'ar' ? 'ar' : 'en' })}>
              <option value="en">English</option>
              <option value="ar">العربية</option>
            </ContentSelect>
            <IssueLine code={map['exportDefaults.lang']} />
          </FieldBlock>
        </FormFields>
      </Section>

      <Section title={t('console.content.defaults.watermark')} description={t('console.content.defaults.watermarkHint')}>
        <div data-path="exportDefaults.watermarkText" className="grid gap-4 sm:grid-cols-2">
          <TextField id="wm-en" label={t('console.content.defaults.watermarkEn')} value={d.watermarkText.en} onChange={(v) => patch({ watermarkText: { ...d.watermarkText, en: v } })} path="exportDefaults.watermarkText.en" issues={map} maxLen={CONTENT_LIMITS.chip} dir="ltr" />
          <TextField id="wm-ar" label={t('console.content.defaults.watermarkAr')} value={d.watermarkText.ar} onChange={(v) => patch({ watermarkText: { ...d.watermarkText, ar: v } })} path="exportDefaults.watermarkText.ar" issues={map} maxLen={CONTENT_LIMITS.chip} dir="rtl" />
        </div>
        <IssueLine code={map['exportDefaults.watermarkText']} />
        <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-hidden>
          {(['en', 'ar'] as const).map((l) => (
            <div key={l} dir={l === 'ar' ? 'rtl' : 'ltr'} className="rounded-xl border border-dashed border-line bg-surface-2 px-4 py-3 text-center text-[12.5px] font-medium text-ink-3">
              {d.watermarkText[l] || '—'}
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
