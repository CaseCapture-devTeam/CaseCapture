import { useTranslation } from 'react-i18next';
import { Scale, Server, UserCheck } from 'lucide-react';
import type { FinanceCurrency, FinanceMonthDto } from '@casecapture/shared';
import { Badge } from '@/ui/primitives';
import { formatNumber } from '../format';
import { breakEvenStatus, costPerActiveDentist, formatMoney } from '../financeLogic';
import { KpiCard } from '../ui/KpiCard';

const STATUS_TONE = { below: 'danger', close: 'warn', above: 'ok', unknown: 'neutral' } as const;

/** Three small figures with one-line meanings: what one paying dentist brings, what one active dentist costs, and where you break even. */
export function Figures({ month, currency, lang }: { month: FinanceMonthDto; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const usable = month.available;
  const money = (v: number) => formatMoney(v, currency, lang);
  const dash = '—';
  const brings = usable ? month.avgIncomePerPayer : null;
  const costs = usable ? costPerActiveDentist(month) : null;
  const breakEven = usable ? month.breakEvenDentists : null;
  const status = breakEvenStatus(month.payingDentists, breakEven);

  return (
    <section aria-label={t('console.finance.figures.brings.label')}>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[700px]:grid-cols-3">
        <li data-figure="brings">
          <KpiCard
            label={t('console.finance.figures.brings.label')}
            icon={<UserCheck />}
            tone="accent"
            value={brings === null ? dash : money(brings)}
            hint={brings === null ? (usable ? t('console.finance.figures.brings.none') : t('console.finance.tiles.noRate')) : t('console.finance.figures.brings.sub')}
          />
        </li>
        <li data-figure="costs">
          <KpiCard
            label={t('console.finance.figures.costs.label')}
            icon={<Server />}
            value={costs === null ? dash : money(costs)}
            hint={costs === null ? (usable ? t('console.finance.figures.costs.none') : t('console.finance.tiles.noRate')) : t('console.finance.figures.costs.sub')}
          />
        </li>
        <li data-figure="breakEven">
          <KpiCard
            label={t('console.finance.figures.breakEven.label')}
            icon={<Scale />}
            tone="ok"
            value={breakEven === null ? dash : t('console.finance.figures.breakEven.value', { count: breakEven, n: formatNumber(breakEven, lang) })}
            hint={
              breakEven === null ? (
                usable ? t('console.finance.figures.breakEven.none') : t('console.finance.tiles.noRate')
              ) : (
                <>
                  <span>{t('console.finance.figures.breakEven.have', { n: formatNumber(month.payingDentists, lang) })}</span>
                  <Badge tone={STATUS_TONE[status]}>{t(`console.finance.figures.breakEven.status.${status}`)}</Badge>
                </>
              )
            }
          />
        </li>
      </ul>
    </section>
  );
}
