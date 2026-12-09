import { useTranslation } from 'react-i18next';
import { Pencil, TriangleAlert } from 'lucide-react';
import type { HostingPrices } from '@casecapture/shared';
import type { ReactNode } from 'react';
import { Button, cx } from '@/ui/primitives';
import { formatNumber, formatDay } from '../format';
import { HOSTING_IDS, SCALE_POINTS, type HostingFigure, type HostingId, type UsageCosts } from './usageCost';
import { formatMoney } from './usageFormat';

/** One row of a card: a label and a figure (or a short phrase). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-line py-2.5 last:border-b-0">
      <dt className="min-w-[12ch] text-[13.5px] text-ink-2">{label}</dt>
      <dd className="m-0 min-w-0 max-w-full text-end text-[14px] font-bold text-ink tnum">{children}</dd>
    </div>
  );
}

function HostingCard({ id, figure, recommended, costs, prices, lang }: { id: HostingId; figure: HostingFigure; recommended: boolean; costs: UsageCosts; prices: HostingPrices; lang: string }) {
  const { t } = useTranslation();
  const money = (v: number | null) =>
    v === null ? (
      <span className="font-medium text-ink-3" title={t('console.usage.hosting.unknown')}>
        —<span className="sr-only">{t('console.usage.hosting.unknown')}</span>
      </span>
    ) : (
      <>
        {formatMoney(v, figure.currency, lang)}
        {figure.fixed && <span className="ms-1.5 text-[12px] font-medium text-ink-3">{t('console.usage.hosting.fixed')}</span>}
      </>
    );
  const at = (target: number, value: number | null) => (
    <Row key={target} label={t('console.usage.hosting.at', { n: formatNumber(target, lang) })}>
      {money(value)}
    </Row>
  );
  return (
    <article data-hosting={id} data-recommended={recommended || undefined} className={cx('relative flex min-w-0 flex-col rounded-[var(--radius)] border bg-surface p-4 sm:p-5', recommended ? 'border-2 border-accent' : 'border-line')}>
      {recommended && <span className="absolute -top-3 start-4 rounded-full bg-ok-soft px-2.5 py-0.5 text-[12px] font-bold text-ok">{t('console.usage.hosting.recommended')}</span>}
      <h3 className="m-0 text-[17px] font-bold tracking-[-0.01em] text-ink">{t(`console.usage.hosting.${id}.name`)}</h3>
      <p className="m-0 mt-0.5 text-[13.5px] text-ink-3">{t(`console.usage.hosting.${id}.tagline`)}</p>
      <p className="m-0 mt-3 text-[12px] font-bold uppercase tracking-[0.06em] text-ink-3">{t('console.usage.hosting.aMonth')}</p>
      <dl className="m-0 mt-1">
        <Row label={t('console.usage.hosting.now', { count: costs.activeDentists, n: formatNumber(costs.activeDentists, lang) })}>{money(figure.now)}</Row>
        {at(SCALE_POINTS[0], figure.at1000)}
        {at(SCALE_POINTS[1], figure.at5000)}
        <Row label={t('console.usage.hosting.move')}>{t(`console.usage.hosting.${id}.move`)}</Row>
        <Row label={t('console.usage.hosting.care')}>{t(`console.usage.hosting.${id}.care`)}</Row>
      </dl>
      <p className="m-0 mt-3 text-[13px] leading-relaxed text-ink-2">
        <span className="font-semibold text-ink">{t('console.usage.hosting.includes')}: </span>
        {t(`console.usage.hosting.${id}.includes`, { tb: formatNumber(prices.server.includedTb, lang) })}
      </p>
      <p className="m-0 mt-2.5 flex gap-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <span>{t(`console.usage.hosting.${id}.risk`)}</span>
      </p>
    </article>
  );
}

/** "The same usage on three kinds of hosting": three cards with the monthly figures from the owner's price list, and the button that opens the price list. */
export function HostingCards({ figures, recommended, costs, prices, lang, onEditPrices }: { figures: HostingFigure[]; recommended: HostingId | null; costs: UsageCosts; prices: HostingPrices; lang: string; onEditPrices?: () => void }) {
  const { t } = useTranslation();
  return (
    <section id="usage-hosting" aria-labelledby="usage-hosting-title" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="usage-hosting-title" className="m-0 text-[16px] font-bold tracking-[-0.01em] text-ink">
            {t('console.usage.hosting.title')}
          </h2>
          <p className="m-0 mt-0.5 text-[13.5px] text-ink-3">{prices.checkedAt ? t('console.usage.hosting.checked', { date: formatDay(`${prices.checkedAt}T12:00:00Z`, lang) }) : t('console.usage.hosting.unchecked')}</p>
        </div>
        {onEditPrices && (
          <Button variant="secondary" className="min-h-11" icon={<Pencil className="size-4" aria-hidden />} onClick={onEditPrices}>
            {t('console.usage.hosting.editPrices')}
          </Button>
        )}
      </div>
      <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
        {HOSTING_IDS.map((id) => (
          <HostingCard key={id} id={id} figure={figures.find((f) => f.id === id)!} recommended={recommended === id} costs={costs} prices={prices} lang={lang} />
        ))}
      </div>
      <p className="m-0 text-[12.5px] leading-relaxed text-ink-3">{t('console.usage.hosting.note')}</p>
    </section>
  );
}

