import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { adminApi } from '../api';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { PricesCheapest } from './PricesCheapest';
import { PricesGuide, PricesWhy } from './PricesWhy';
import { PricesIncome } from './PricesIncome';
import { PricesLadder, PricesResearch } from './PricesResearch';
import { PricesNow } from './PricesNow';
import { bookFrom } from './pricingMath';

/**
 * Part 5 of the Marketing page: the prices. What is saved now (live from Settings and Plans), which way is cheapest for a given number of cases,
 * the price of one case step by step, what dentists already pay elsewhere, an income guess against the 100 paying dentists target, and how Egypt pays.
 * Nothing here is saved: it only reads the settings and the plans the console already has.
 */
export function Prices({ lang }: { lang: string }) {
  const { t } = useTranslation();
  const settings = useLoader(() => adminApi.settings.get(), []);
  const plans = useLoader(() => adminApi.plans.list(), []);
  const book = useMemo(() => (settings.data && plans.data ? bookFrom(settings.data.credits, plans.data) : null), [settings.data, plans.data]);

  const retry = () => {
    void settings.reload();
    void plans.reload();
  };
  const error = settings.error ?? plans.error;

  if (!book) {
    if (error) return <ErrorState error={error} onRetry={retry} />;
    return (
      <div data-marketing-part="prices" aria-busy="true" aria-label={t('console.marketing.prices.loading')}>
        <LoadingBlock rows={4} />
      </div>
    );
  }
  const data = settings.data!;
  return (
    <div className="flex flex-col gap-6" data-marketing-part="prices">
      <PricesNow book={book} credits={data.credits} trialCases={data.trial.cases} plans={plans.data!} lang={lang} />
      <PricesCheapest book={book} lang={lang} />
      <PricesLadder book={book} lang={lang} />
      <PricesResearch book={book} lang={lang} />
      <PricesIncome book={book} lang={lang} />
      <PricesWhy />
      <PricesGuide />
    </div>
  );
}
