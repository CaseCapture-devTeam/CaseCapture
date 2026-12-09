import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Lightbulb, TrendingUp, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { Section } from '../ui/Section';
import { linkBtn } from '../insights/OpportunityActions';
import { formatNumber, formatPercent } from '../format';
import type { SayTone, UsageConclusion } from './usageSay';
import { formatBytes, formatMoney, formatUsd } from './usageFormat';

const TONE_ICON: Record<SayTone, typeof TriangleAlert> = { fix: TriangleAlert, keep: TrendingUp, grow: Lightbulb };
const TONE_CLASS: Record<SayTone, string> = { fix: 'bg-danger-soft text-danger', keep: 'bg-ok-soft text-ok', grow: 'bg-accent-soft text-accent-text' };

/** The words of one conclusion, in the language in use. Money and numbers go through the page's own formats. */
export function sayText(c: UsageConclusion, t: TFunction, lang: string): { title: string; body: string } {
  const p = c.params;
  const n = formatNumber(p.count ?? 0, lang);
  const values = {
    count: p.count ?? p.months ?? 0,
    n: p.months !== undefined ? formatNumber(p.months, lang) : n,
    percent: p.percent !== undefined ? formatPercent(p.percent, lang) : '',
    feature: p.feature ? t(`console.usage.features.${p.feature}`) : '',
    gb: p.gb !== undefined ? formatBytes(p.gb * 1_000_000_000, lang) : '',
    free: p.freeGb !== undefined ? formatNumber(p.freeGb, lang) : '',
    usd: p.usd !== undefined ? formatUsd(p.usd, lang) : '',
    name: p.hosting ? t(`console.usage.hosting.${p.hosting}.name`) : '',
    price: p.price !== undefined && p.hosting ? formatMoney(p.price, p.hosting === 'server' ? 'EUR' : 'USD', lang) : '',
    cloudflare: p.cloudflareUsd !== undefined ? formatUsd(p.cloudflareUsd, lang) : '',
    times: p.times !== undefined ? formatNumber(p.times, lang) : '',
  };
  return { title: t(`console.usage.say.${c.id}.title`, values), body: t(`console.usage.say.${c.id}.body`, values) };
}

/** "What the numbers say": a few sentences the page writes from the meter, each with its tone icon and (where there is something to do) one button. */
export function SaySection({
  conclusions,
  lang,
  permissions,
  rangeLabel,
  onShowDentists,
  onShowHosting,
}: {
  conclusions: UsageConclusion[];
  lang: string;
  permissions: readonly string[];
  /** The small "30 days" tag in the corner. */
  rangeLabel: string;
  onShowDentists: (focus: 'top-cost' | 'heavy') => void;
  onShowHosting: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Section title={t('console.usage.say.title')} description={t('console.usage.say.subtitle')} actions={<span className="rounded-full bg-surface-2 px-2.5 py-1 text-[12px] font-semibold text-ink-2">{rangeLabel}</span>}>
      {conclusions.length === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-4 py-6 text-center text-[13.5px] text-ink-3">{t('console.usage.say.empty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {conclusions.map((c) => {
            const { title, body } = sayText(c, t, lang);
            const Icon = TONE_ICON[c.tone];
            const action = c.action;
            const btn = cx(linkBtn, 'border border-line text-ink hover:bg-surface-2');
            return (
              <li key={c.id} data-conclusion={c.id} data-tone={c.tone} className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
                <span className={cx('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', TONE_CLASS[c.tone])}>
                  <Icon className="size-4" aria-hidden />
                  <span className="sr-only">{t(`console.usage.say.tone.${c.tone}`)}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[14.5px] font-bold text-ink">{title}</p>
                  <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-ink-2">{body}</p>
                  {action.kind === 'dentists' && (
                    <div className="mt-2.5">
                      <button type="button" className={btn} onClick={() => onShowDentists(action.focus)}>
                        {t(`console.usage.say.action.${action.focus}`)}
                      </button>
                    </div>
                  )}
                  {action.kind === 'hosting' && (
                    <div className="mt-2.5">
                      <button type="button" className={btn} onClick={onShowHosting}>
                        {t('console.usage.say.action.hosting')}
                      </button>
                    </div>
                  )}
                  {action.kind === 'link' && permissions.includes(action.permission) && (
                    <div className="mt-2.5">
                      <Link to={action.to} className={btn}>
                        {t(action.labelKey)}
                      </Link>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
