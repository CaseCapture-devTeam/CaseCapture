import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { formatEgp, formatNumber, formatPercent } from '../format';
import { governorateLabel, specialtyLabel } from '../labels';
import { busiest, hourRange, knownGovernorates, monthMoney, phoneShare, plansShare, week4, weekdayNames, topFeaturesByUses } from '../insightsLogic';
import type { RangeSec } from './common';
import { BackBody } from './details/BackBody';
import { GroupsBody } from './details/GroupsBody';
import { MoneyBody } from './details/MoneyBody';
import { PlacesBody } from './details/PlacesBody';
import { UseBody } from './details/UseBody';
import { WhenBody } from './details/WhenBody';
import { SectionFold, SectionFoldGroup } from '@/ui/fold';
import { FOLD_IDS, FOLDS_KEY, usePersistedList, type FoldId } from './storage';

/** One line per fold, written from the data, so the owner can often read the answer without opening it. */
export function foldSummaries(data: RangeSec['data'], t: TFunction, lang: string): Record<FoldId, string> {
  const f = (key: string, options?: Record<string, unknown>) => t(`console.insights.fold.${key}`, options);
  const pct = (share: number) => formatPercent(share * 100, lang);

  const money = monthMoney(data.revenue);
  const plans = plansShare(data.revenue.totals);

  const w4 = week4(data.retention.cohorts);

  const used = topFeaturesByUses(data.featureAdoption.items, 2);
  const featureName = (id: string) => t(`console.insights.features.${id}`);

  const places: string[] = [];
  const topSpecialty = data.specialties.items[0];
  if (topSpecialty) places.push(specialtyLabel(topSpecialty.specialty, lang));
  const gov = knownGovernorates(data.geography).items;
  if (gov[0] && gov[1]) places.push(f('places.two', { first: governorateLabel(t, gov[0].code), second: governorateLabel(t, gov[1].code) }));
  else if (gov[0]) places.push(governorateLabel(t, gov[0].code));
  const phones = phoneShare(data.devices);
  if (phones !== null) places.push(f('places.phones', { percent: pct(phones) }));

  const busy = busiest(data.activity.grid);
  const days = weekdayNames(lang, 'long');

  const groups = data.opportunities.filter((o) => o.count > 0).map((o) => f('groups.item', { n: formatNumber(o.count, lang), name: f(`groups.short.${o.id}`) }));

  return {
    money: plans === null ? f('money.summaryShort', { amount: formatEgp(money.thisMonth, lang) }) : f('money.summary', { amount: formatEgp(money.thisMonth, lang), percent: pct(plans) }),
    back: w4.share === null ? f('back.summaryNone') : f('back.summary', { percent: pct(w4.share) }),
    use: used.length >= 2 ? f('use.summary', { first: featureName(used[0]!.feature), second: featureName(used[1]!.feature) }) : used.length === 1 ? f('use.summaryOne', { first: featureName(used[0]!.feature) }) : f('use.summaryNone'),
    places: places.length > 0 ? places.join(' · ') : f('places.summaryNone'),
    when: busy.weekday !== null && busy.hour !== null ? f('when.summary', { day: days[busy.weekday], hours: hourRange(busy.hour, lang) }) : f('when.summaryNone'),
    groups: groups.length > 0 ? groups.join(' · ') : f('groups.none'),
  };
}

/** Everything else, in closed cards: a title and one line each; open one to see the charts. What is open is remembered in this browser. */
export function Details({ data, lang, rangeText, permissions }: RangeSec & { permissions: readonly string[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = usePersistedList<FoldId>(FOLDS_KEY, FOLD_IDS, ['money']);
  const toggle = (id: FoldId) => setOpen(open.includes(id) ? open.filter((x) => x !== id) : [...open, id]);
  const summary = foldSummaries(data, t, lang);
  const sec = { data, lang, rangeText };

  const folds: Array<{ id: FoldId; body: () => ReactNode }> = [
    { id: 'money', body: () => <MoneyBody data={data} lang={lang} /> },
    { id: 'back', body: () => <BackBody data={data} lang={lang} /> },
    { id: 'use', body: () => <UseBody {...sec} /> },
    { id: 'places', body: () => <PlacesBody {...sec} /> },
    { id: 'when', body: () => <WhenBody {...sec} /> },
    { id: 'groups', body: () => <GroupsBody opportunities={data.opportunities} lang={lang} permissions={permissions} /> },
  ];

  return (
    <section aria-labelledby="insights-more-details" className="flex flex-col gap-3">
      <h2 id="insights-more-details" className="m-0 mt-2 text-[13px] font-bold uppercase tracking-[0.06em] text-ink-3">
        {t('console.insights.fold.heading')}
      </h2>
      <SectionFoldGroup>
        {folds.map(({ id, body }) => (
          <SectionFold key={id} variant="row" level={3} title={t(`console.insights.fold.${id}.title`)} summary={summary[id]} open={open.includes(id)} onOpenChange={() => toggle(id)} bodyClassName="border-t border-line px-4 pb-4 pt-4 sm:px-5" data={{ root: { 'data-fold': id } }}>
            {body()}
          </SectionFold>
        ))}
      </SectionFoldGroup>
    </section>
  );
}
