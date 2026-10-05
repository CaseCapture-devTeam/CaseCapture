import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Lightbulb, TrendingUp, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatEgp, formatPercent } from '../format';
import { governorateLabel, specialtyLabel } from '../labels';
import { hourRange, weekdayNames } from '../insightsLogic';
import { Section } from '../ui/Section';
import { scopeRange, type RangeSec } from './common';
import { conclude, type Conclusion, type Tone } from './conclusions';
import { OpportunityButtons, linkBtn } from './OpportunityActions';

const TONE_ICON: Record<Tone, typeof TriangleAlert> = { fix: TriangleAlert, keep: TrendingUp, grow: Lightbulb };
const TONE_CLASS: Record<Tone, string> = { fix: 'bg-danger-soft text-danger', keep: 'bg-ok-soft text-ok', grow: 'bg-accent-soft text-accent-text' };

const PERCENTS = new Set(['percent', 'percentOfNew', 'shareOfDentists', 'shareOfExports', 'topShare']);
const MONEY = new Set(['thisMonth', 'lastMonth']);

/** The numbers and codes of a conclusion as words for the language: percents, money, places, specialties and times are all localised. */
export function sayValues(c: Conclusion, t: TFunction, lang: string): Record<string, string> {
  const days = weekdayNames(lang, 'long');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(c.params)) {
    if (PERCENTS.has(key)) out[key] = formatPercent(Number(value), lang);
    else if (MONEY.has(key)) out[key] = formatEgp(Number(value), lang);
    else if (key === 'specialty') out[key] = specialtyLabel(String(value), lang);
    else if (key === 'first' || key === 'second') out[key] = governorateLabel(t, String(value));
    else if (key === 'weekday') out[key] = days[Number(value)] ?? '';
    else if (key === 'hour') out.hours = hourRange(Number(value), lang);
    else if (key === 'topTrack') out[key] = t(`console.insights.revenue.${String(value)}`);
    else if (typeof value === 'number') out[key] = new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 1 }).format(value);
    else out[key] = String(value);
  }
  return out;
}

/** The sentence of one conclusion: its title and body. `sharingWorks` also lists the facts it could work out. */
export function sayText(c: Conclusion, t: TFunction, lang: string): { title: string; body: string } {
  const values = sayValues(c, t, lang);
  const title = t(`console.insights.say.${c.id}.title`, values);
  let body = t(`console.insights.say.${c.id}.body`, values);
  if (c.id === 'sharingWorks') {
    const facts = (['percent', 'perLink', 'oneIn'] as const)
      .filter((k) => values[k === 'percent' ? 'percentOfNew' : k] !== undefined)
      .map((k) => t(`console.insights.say.sharingWorks.${k}`, values));
    body = [...facts, body].join(' ');
  }
  return { title, body };
}

/** One sentence with its tone icon and its button (if the group it talks about has dentists and the person may act on it). */
export function ConclusionItem({ conclusion, count, permissions, lang }: { conclusion: Conclusion; count: number; permissions: readonly string[]; lang: string }) {
  const { t } = useTranslation();
  const { title, body } = sayText(conclusion, t, lang);
  const Icon = TONE_ICON[conclusion.tone];
  const action = conclusion.action;
  return (
    <li data-conclusion={conclusion.id} data-tone={conclusion.tone} className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
      <span className={cx('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', TONE_CLASS[conclusion.tone])}>
        <Icon className="size-4" aria-hidden />
        <span className="sr-only">{t(`console.insights.say.tone.${conclusion.tone}`)}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-[14.5px] font-bold text-ink">{title}</p>
        <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-ink-2">{body}</p>
        {action?.kind === 'opportunity' && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <OpportunityButtons id={action.id} count={count} permissions={permissions} />
          </div>
        )}
        {action?.kind === 'link' && permissions.includes(action.permission) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Link to={action.to} className={cx(linkBtn, 'border border-line text-ink hover:bg-surface-2')}>
              {t(action.labelKey)}
            </Link>
          </div>
        )}
      </div>
    </li>
  );
}

/** "What the numbers say": conclusions the page writes by itself from the answer, with a button where there is something to do. */
export function Conclusions({ data, lang, rangeText, permissions }: RangeSec & { permissions: readonly string[] }) {
  const { t } = useTranslation();
  const items = useMemo(() => conclude(data), [data]);
  const counts = new Map(data.opportunities.map((o) => [o.id, o.count]));
  return (
    <Section title={t('console.insights.say.title')} description={t('console.insights.say.subtitle')} actions={scopeRange(t, rangeText, data.range)}>
      {items.length === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.insights.say.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {items.map((c) => (
            <ConclusionItem key={c.id} conclusion={c} count={c.action?.kind === 'opportunity' ? (counts.get(c.action.id) ?? 0) : 0} permissions={permissions} lang={lang} />
          ))}
        </ul>
      )}
    </Section>
  );
}
