import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check } from 'lucide-react';
import type { SpecialtyContent } from '@casecapture/shared';
import { Card, Segmented, cx } from '@/ui/primitives';
import { specialtyFromContent } from '@/features/content/merge';
import { Section } from '../ui/Section';
import { IconTile } from './ui';
import { widgetName } from './photoOps';

/** A read-only chip, the way the dentist's app draws a suggestion. */
function Chip({ children }: { children: ReactNode }) {
  return <li className="inline-flex min-h-8 items-center rounded-full border border-line bg-surface px-3 text-[13px] font-medium text-ink-2">{children}</li>;
}

function Chips({ items, empty }: { items: readonly string[]; empty: string }) {
  if (items.length === 0) return <p className="text-[13px] text-ink-3">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((c, i) => (
        <Chip key={`${c}-${i}`}>{c}</Chip>
      ))}
    </ul>
  );
}

function Block({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-[13px] font-bold text-ink-2">{title}</h4>
      {children}
    </div>
  );
}

/** How the dentist sees this specialty: the card in the "new case" list, then the suggestions of each step. */
export function PreviewTab({ sp }: { sp: SpecialtyContent }) {
  const { t, i18n } = useTranslation();
  const [lang, setLang] = useState<'en' | 'ar'>(i18n.language === 'ar' ? 'ar' : 'en');
  const s = useMemo(() => specialtyFromContent(sp), [sp]);
  const name = lang === 'ar' ? s.nameAr || s.name : s.name;
  const desc = lang === 'ar' ? s.descAr || s.desc : s.desc;
  const empty = t('console.content.preview.none');

  return (
    <Section
      title={t('console.content.preview.title')}
      description={t('console.content.preview.hint')}
      actions={<Segmented size="sm" value={lang} onChange={setLang} options={[{ value: 'en', label: 'EN' }, { value: 'ar', label: 'AR' }]} />}
    >
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-6">
        <div className={cx('flex items-center gap-3 rounded-2xl border p-3.5 sm:max-w-md', sp.enabled ? 'border-line bg-surface' : 'border-dashed border-line bg-surface-2 opacity-70')}>
          <IconTile icon={s.icon} id={s.id} size="lg" />
          <div className="min-w-0">
            <div className="truncate text-[16px] font-bold text-ink">{name}</div>
            <div className="line-clamp-2 text-[13px] text-ink-3">{desc}</div>
          </div>
        </div>
        {!sp.enabled && <p className="-mt-3 text-[12.5px] text-warn">{t('console.content.preview.disabled')}</p>}

        <Block title={s.titles.problem}>
          {s.problem.length === 0 ? (
            <p className="text-[13px] text-ink-3">{empty}</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {s.problem.map((c, i) => (
                <Card key={i} className="p-3.5">
                  <div className="mb-2 text-[13.5px] font-semibold text-ink">{c.label || t('console.content.preview.freeText')}</div>
                  <Chips items={c.presets} empty={empty} />
                </Card>
              ))}
            </div>
          )}
        </Block>

        <Block title={s.titles.steps}>
          <div className="grid gap-4 md:grid-cols-2">
            {s.steps.map((c, i) => (
              <Card key={i} className="p-3.5">
                <div className="mb-2 text-[13.5px] font-semibold text-ink">{c.label}</div>
                <Chips items={c.presets} empty={empty} />
              </Card>
            ))}
          </div>
        </Block>

        <Block title={s.titles.plan}>
          {s.plan.length === 0 ? (
            <p className="text-[13px] text-ink-3">{empty}</p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {s.plan.map((r, i) => (
                <Card key={i} className="flex flex-col gap-2.5 p-3.5">
                  <div className="text-[13.5px] font-semibold text-ink">{r.label}</div>
                  <Chips items={r.presets} empty={empty} />
                  {(r.why?.length ?? 0) > 0 && (
                    <div>
                      <div className="mb-1 text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-3">{t('console.content.plan.why')}</div>
                      <Chips items={r.why ?? []} empty={empty} />
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </Block>

        <div className="grid gap-6 md:grid-cols-2">
          <Block title={t('console.content.findings.title')}>
            <Chips items={s.findings} empty={empty} />
          </Block>
          <Block title={t('console.content.complaints.title')}>
            <Chips items={s.cc} empty={empty} />
          </Block>
        </div>

        <Block title={t('console.content.caseTypes.title')}>
          <Chips items={s.caseTypes} empty={empty} />
        </Block>

        <Block title={t('console.content.photos.categories')}>
          <ul className="grid gap-3 md:grid-cols-2">
            {s.photoCats.map((c) => (
              <li key={c.id} className="rounded-xl border border-line p-3">
                <div className="mb-1.5 flex items-center gap-2 text-[13.5px] font-semibold text-ink">
                  <Camera className="size-4 text-ink-3" aria-hidden />
                  {c.label}
                </div>
                <ul className="flex flex-col gap-1 text-[13px] text-ink-2">
                  {s.shots
                    .filter((x) => x.cat === c.id)
                    .map((x, i) => (
                      <li key={`${x.label}-${i}`} className="flex items-center gap-2">
                        <Check className="size-3.5 text-ink-3" aria-hidden />
                        {x.label}
                      </li>
                    ))}
                </ul>
              </li>
            ))}
          </ul>
        </Block>

        <Block title={t('console.content.widgets.title')}>
          <Chips items={s.widgets.map((w) => widgetName(w, lang))} empty={empty} />
        </Block>
      </div>
    </Section>
  );
}
