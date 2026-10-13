import { useId, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { HardDrive, Info, PieChart, Server, UserRound } from 'lucide-react';
import { STORAGE_RUNWAY_LONG_MONTHS, type HostingPrices, type StorageRunway, type UsageStorage, type UsageSummary } from '@casecapture/shared';
import { ChangeBadge } from '../ui/ChangeBadge';
import { COST_PART_IDS, STORAGE_KINDS, partPrices, storageGb, type UsageCosts } from './usageCost';
import { formatBytes, formatShare, formatUsd, formatUsdPrice } from './usageFormat';
import { formatNumber } from '../format';

/** One of the four numbers at the top. A cost that rose is coloured as a warning (`inverse` on the badge). */
function Tile({ id, icon, label, value, sub, badge, info }: { id: string; icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; badge?: ReactNode; info?: { label: string; body: ReactNode } }) {
  const [open, setOpen] = useState(false);
  const panelId = `${useId()}-formula`;
  return (
    <li data-tile={id} className="flex min-h-[150px] min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text [&>svg]:size-[18px]" aria-hidden>
          {icon}
        </span>
        {info && (
          // 44 px to tap, pulled into the corner so the tile stays compact
          <button
            type="button"
            aria-label={info.label}
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((v) => !v)}
            className="-me-2 -mt-2 grid size-11 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink"
          >
            <Info className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="mt-1 text-[13px] font-semibold text-ink-3">{label}</div>
      <div className="mt-1 truncate text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
        {badge}
        {sub && <span>{sub}</span>}
      </div>
      {info && (
        <div id={panelId} hidden={!open} className="mt-3 rounded-lg bg-surface-2 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-2">
          {info.body}
        </div>
      )}
    </li>
  );
}

/** The formula behind the first tile: one line per part, "units x price = amount", then the total. */
function Formula({ costs, prices, lang }: { costs: UsageCosts; prices: HostingPrices; lang: string }) {
  const { t } = useTranslation();
  const price = partPrices(prices.cloudflare);
  const units = costs.units;
  const amounts = costs.parts;
  const lines: { key: string; label: string; formula: string; amount: number }[] = [
    { key: 'base', label: t('console.usage.formula.base'), formula: formatUsdPrice(prices.cloudflare.baseUsd, lang), amount: costs.baseMonthly },
    ...COST_PART_IDS.map((id) => ({
      key: id,
      label: t(`console.usage.formula.part.${id}`),
      formula: t('console.usage.formula.perM', { units: new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 }).format(units[id] / 1_000_000), price: formatUsdPrice(price[id], lang) }),
      amount: amounts[id],
    })),
    {
      key: 'files',
      label: t('console.usage.formula.files'),
      formula: t('console.usage.formula.perGb', { gb: new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 }).format(costs.storageGb), price: formatUsdPrice(prices.cloudflare.r2PerGb, lang) }),
      amount: costs.storageMonthly,
    },
  ];
  return (
    <>
      <p className="m-0">{t('console.usage.formula.intro', { count: costs.observedDays, n: formatNumber(costs.observedDays, lang) })}</p>
      <dl className="m-0 mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
        {lines.map((l) => (
          <div key={l.key} className="contents">
            <dt className="min-w-0">
              <span className="block font-semibold text-ink">{l.label}</span>
              <span className="block text-ink-3" dir="auto">
                {l.formula}
              </span>
            </dt>
            <dd className="m-0 self-center font-semibold text-ink tnum">{formatUsd(l.amount, lang)}</dd>
          </div>
        ))}
        <div className="contents">
          <dt className="mt-1 border-t border-line pt-1.5 font-bold text-ink">{t('console.usage.formula.total')}</dt>
          <dd className="m-0 mt-1 border-t border-line pt-1.5 font-bold text-ink tnum">{formatUsd(costs.totalMonthly, lang)}</dd>
        </div>
      </dl>
    </>
  );
}

/** The storage kind that holds the most, with its share of everything held. */
export function biggestStorage(storage: UsageStorage): { kind: (typeof STORAGE_KINDS)[number]; share: number } | null {
  const total = STORAGE_KINDS.reduce((sum, k) => sum + storage[k], 0);
  if (total <= 0) return null;
  const kind = [...STORAGE_KINDS].sort((a, b) => storage[b] - storage[a])[0]!;
  return { kind, share: storage[kind] / total };
}

/** The plain line under the files tile: how long the included storage lasts at the current growth. */
export function runwayText(t: TFunction, runway: StorageRunway, lang: string): string {
  const key = 'console.usage.tiles.files.runway';
  const value =
    runway.months === null
      ? t(`${key}.${runway.reason ?? 'few_days'}`)
      : runway.months <= 0
        ? t(`${key}.full`)
        : runway.months > STORAGE_RUNWAY_LONG_MONTHS
          ? t(`${key}.long`)
          : t(`${key}.months`, { count: runway.months, n: formatNumber(runway.months, lang) });
  return `${t(`${key}.label`)}: ${value}`;
}

export function UsageTiles({ summary, costs, prices, lang }: { summary: UsageSummary; costs: UsageCosts; prices: HostingPrices; lang: string }) {
  const { t } = useTranslation();
  const usd = (v: number) => formatUsd(v, lang);
  const top = costs.byFeature[0];
  const storage = biggestStorage(summary.storage.totals);
  const heldGb = storageGb(costs.storageBytes);
  const costLabel = t('console.usage.tiles.cost.label');

  return (
    <section aria-label={t('console.usage.title')}>
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[520px]:grid-cols-2 lg:grid-cols-4">
        <Tile
          id="cost"
          icon={<Server />}
          label={costLabel}
          value={usd(costs.totalMonthly)}
          sub={t('console.usage.tiles.cost.sub', { count: costs.activeDentists, n: formatNumber(costs.activeDentists, lang) })}
          badge={<ChangeBadge inverse current={costs.variableMonthly} previous={costs.previousVariableMonthly} previousText={usd(costs.previousVariableMonthly)} lang={lang} />}
          info={{ label: t('console.usage.tiles.cost.info', { label: costLabel }), body: <Formula costs={costs} prices={prices} lang={lang} /> }}
        />
        <Tile
          id="perDentist"
          icon={<UserRound />}
          label={t('console.usage.tiles.perDentist.label')}
          value={costs.perActiveDentist === null ? '—' : usd(costs.perActiveDentist)}
          sub={t('console.usage.tiles.perDentist.sub')}
          badge={
            costs.variablePerDentist !== null ? (
              <ChangeBadge inverse current={costs.variablePerDentist} previous={costs.previousVariablePerDentist ?? 0} previousText={usd(costs.previousVariablePerDentist ?? 0)} lang={lang} />
            ) : undefined
          }
        />
        <Tile
          id="biggest"
          icon={<PieChart />}
          label={t('console.usage.tiles.biggest.label')}
          value={top ? t(`console.usage.features.${top.feature}`) : t('console.usage.tiles.biggest.none')}
          sub={top ? t('console.usage.tiles.biggest.sub', { percent: formatShare(top.share, lang) }) : undefined}
        />
        <Tile
          id="files"
          icon={<HardDrive />}
          label={t('console.usage.tiles.files.label')}
          value={summary.storage.day === null ? t('console.usage.tiles.files.none') : formatBytes(costs.storageBytes, lang)}
          sub={
            summary.storage.day === null
              ? t('console.usage.tiles.files.noneSub')
              : (
                  <>
                    {storage && heldGb > 0 && <span>{t('console.usage.tiles.files.sub', { name: t(`console.usage.storageKinds.${storage.kind}`), percent: formatShare(storage.share, lang) })}</span>}
                    <span data-runway className="basis-full">
                      {runwayText(t, summary.storageRunway, lang)}
                    </span>
                  </>
                )
          }
        />
      </ul>
    </section>
  );
}

