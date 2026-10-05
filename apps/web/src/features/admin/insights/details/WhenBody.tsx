import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/ui/primitives';
import { formatNumber } from '../../format';
import { busiest, hourRange, weekdayNames } from '../../insightsLogic';
import { HeatGrid } from '../../ui/HeatGrid';
import { FoldIntro, scopeRange, type RangeSec } from '../common';

/** Cases created and exported by weekday and hour. */
export function WhenBody({ data, lang, rangeText }: RangeSec) {
  const { t } = useTranslation();
  const { grid } = data.activity;
  const short = useMemo(() => weekdayNames(lang, 'short'), [lang]);
  const long = useMemo(() => weekdayNames(lang, 'long'), [lang]);
  const best = busiest(grid);
  const rows = short.map((label, i) => ({ key: String(i), label }));
  const cols = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: h % 3 === 0 ? formatNumber(h, lang) : '' }));
  return (
    <>
      <FoldIntro description={t('console.insights.hours.subtitle')} scope={scopeRange(t, rangeText, data.range)} />
      {best.weekday !== null && best.hour !== null && (
        <div className="mb-3 flex flex-wrap gap-2">
          <Badge tone="accent">
            {t('console.insights.hours.busiestDay')}: {long[best.weekday]}
          </Badge>
          <Badge tone="accent">
            {t('console.insights.hours.busiestHour')}: {hourRange(best.hour, lang)}
          </Badge>
        </div>
      )}
      <p className="m-0 mb-2 text-[12.5px] font-medium text-ink-3">{t('console.insights.hours.hourLabel')}</p>
      <HeatGrid
        rows={rows}
        cols={cols}
        values={grid}
        cellWidth={22}
        cellHeight={26}
        labelWidth={64}
        title={t('console.insights.hours.title')}
        description={t('console.insights.hours.desc')}
        describe={(r, c, v) => t('console.insights.hours.tip', { day: long[r], hours: hourRange(c, lang), events: t('console.insights.unit.events', { count: v ?? 0, n: formatNumber(v ?? 0, lang) }) })}
      />
    </>
  );
}
