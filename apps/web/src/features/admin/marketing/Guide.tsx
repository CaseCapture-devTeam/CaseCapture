import { useTranslation } from 'react-i18next';
import { Lightbulb, TrendingUp, TriangleAlert } from 'lucide-react';
import type { AdminMarketingResponse } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { formatNumber } from '../format';
import { readGuide, type Reading, type Tone } from '../marketingLogic';
import { Section } from '../ui/Section';
import { egp, formatOne } from './common';

const TONE_ICON: Record<Tone, typeof TriangleAlert> = { fix: TriangleAlert, keep: TrendingUp, grow: Lightbulb };
const TONE_CLASS: Record<Tone, string> = { fix: 'bg-danger-soft text-danger', keep: 'bg-ok-soft text-ok', grow: 'bg-accent-soft text-accent-text' };

/** The numbers a reading quotes, written for the language in use: `...Pct` is a percent (0..100), `...Money` piasters, `ratio` one decimal, `channel` a channel's name. */
export function readingParams(r: Reading, lang: string, channelName: (c: never) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(r.params)) {
    if (key === 'channel') out[key] = channelName(value as never);
    else if (typeof value === 'string') out[key] = value;
    else if (key.endsWith('Pct')) out[key] = `${formatNumber(value, lang)}%`;
    else if (key.endsWith('Money')) out[key] = egp(value, lang);
    else if (key === 'ratio' || key === 'each') out[key] = formatOne(value, lang);
    else out[key] = formatNumber(value, lang);
  }
  return out;
}

/** The reading guide: plain sentences made from the numbers, each with what to do next. */
export function Guide({ data, lang, now }: { data: AdminMarketingResponse; lang: string; now: number }) {
  const { t } = useTranslation();
  const items = readGuide(data, now);
  const channelName = (c: string) => t(`console.marketing.channel.${c}`);
  return (
    <Section title={t('console.marketing.guide.title')} description={t('console.marketing.guide.subtitle')}>
      <ul className="m-0 flex list-none flex-col divide-y divide-line p-0" data-marketing="guide">
        {items.map((r) => {
          const Icon = TONE_ICON[r.tone];
          const params = readingParams(r, lang, channelName as (c: never) => string);
          return (
            <li key={r.id} data-reading={r.id} data-tone={r.tone} className="flex gap-3 py-3.5 first:pt-0 last:pb-0">
              <span className={cx('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', TONE_CLASS[r.tone])}>
                <Icon className="size-4" aria-hidden />
                <span className="sr-only">{t(`console.marketing.guide.tone.${r.tone}`)}</span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[14.5px] font-bold text-ink">{t(`console.marketing.say.${r.id}.title`, params)}</p>
                <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-ink-2">{t(`console.marketing.say.${r.id}.body`, params)}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
