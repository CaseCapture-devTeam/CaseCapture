import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented } from '@/ui/primitives';
import { BarChart } from '../ui/BarChart';
import { Section } from '../ui/Section';
import { formatNumber } from '../format';
import type { UsageCosts } from './usageCost';
import { formatShare, formatUsd } from './usageFormat';

type View = 'requests' | 'cost';

/** "Where the load comes from": one bar per kind of work, by requests or by cost (the toggle). The bars carry their values as text and the chart has its own screen-reader table. */
export function LoadChart({ costs, lang }: { costs: UsageCosts; lang: string }) {
  const { t } = useTranslation();
  const [view, setView] = useState<View>('requests');
  const items = costs.byFeature
    .map((f) => ({ key: f.feature, label: t(`console.usage.features.${f.feature}`), value: view === 'requests' ? f.requests : f.monthly, hint: formatShare(view === 'requests' ? f.requestShare : f.share, lang) }))
    .filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value);
  return (
    <Section
      title={t('console.usage.load.title')}
      description={t('console.usage.load.subtitle')}
      actions={
        <Segmented
          size="md"
          value={view}
          onChange={setView}
          options={[
            { value: 'requests', label: t('console.usage.load.byRequests') },
            { value: 'cost', label: t('console.usage.load.byCost') },
          ]}
        />
      }
    >
      <BarChart
        items={items}
        title={view === 'requests' ? t('console.usage.load.chartRequests') : t('console.usage.load.chartCost')}
        description={t('console.usage.load.chartDescription')}
        lang={lang}
        format={view === 'requests' ? (v) => formatNumber(v, lang) : (v) => formatUsd(v, lang)}
      />
    </Section>
  );
}
