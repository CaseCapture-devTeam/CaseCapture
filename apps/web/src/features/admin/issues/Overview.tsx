import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Gauge } from 'lucide-react';
import type { BreakdownCell, IssueBreakdownDim, IssuesOverviewResponse, KindTiming, WorstPlace } from '@casecapture/shared';
import { Button, Card, EmptyState, Segmented, cx } from '@/ui/primitives';
import { formatNumber, percentChange } from '../format';
import { BREAKDOWN_ORDER, cellRate, changePercent, fractionText, rateText, regionLabel, timesText } from '../issuesLogic';
import { KpiCard } from '../ui/KpiCard';
import { Section } from '../ui/Section';

/** Milliseconds as seconds with one decimal ("0.6 s") or whole milliseconds under 100. */
export function durationText(ms: number | null, lang: string): string {
  if (ms === null) return '—';
  const n = new Intl.NumberFormat(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 1 });
  if (ms < 100) return `${n.format(ms)} ${lang === 'ar' ? 'م.ث' : 'ms'}`;
  return `${n.format(Math.round(ms / 100) / 10)} ${lang === 'ar' ? 'ث' : 's'}`;
}

/** What a cell of a breakdown is called on the screen. */
export function useCellName() {
  const { t } = useTranslation();
  return (dim: IssueBreakdownDim, c: Pick<BreakdownCell, 'value' | 'label'>): string => {
    if (c.value === '-') return t('console.issues.overview.unknown');
    if (dim === 'region') return regionLabel(c.value);
    if (dim === 'formFactor') return t(`console.issues.overview.formFactor.${c.value}`, { defaultValue: c.value });
    if (dim === 'kind') return t(`syncDetails.requestKind.${c.value}`, { defaultValue: c.value });
    if (dim === 'status') return /^\d+$/.test(c.value) ? c.value : t(`syncDetails.requests.reason.${c.value}`, { defaultValue: c.value });
    return c.label || c.value;
  };
}

/** The sentence that says where it is worst, in the language in use. */
export function WorstSentence({ worst, lang }: { worst: WorstPlace; lang: string }) {
  const { t } = useTranslation();
  const name = useCellName();
  const place = name(worst.dim, worst);
  const kind = worst.topKind ? t(`syncDetails.requestKind.${worst.topKind}`) : '';
  const reason = worst.topReason ? (/^\d+$/.test(worst.topReason) ? worst.topReason : t(`syncDetails.requests.reason.${worst.topReason}`, { defaultValue: worst.topReason })) : '';
  const what = worst.topKind && worst.topReason ? t('console.issues.overview.worst.whatBoth', { reason, kind }) : worst.topKind ? t('console.issues.overview.worst.whatKind', { kind }) : '';
  const since = worst.sinceBuild ? t('console.issues.overview.worst.since', { build: worst.sinceBuild.split('-')[0] }) : '';
  return (
    <p className="m-0 text-[15.5px] font-semibold leading-relaxed text-ink" data-issues="worst-sentence">
      {t('console.issues.overview.worst.sentence', { times: timesText(worst.times, lang), place, rate: fractionText(worst.rate, lang), elsewhere: fractionText(worst.elsewhereRate, lang), what, since })}
    </p>
  );
}

export function IssuesOverview({ data, lang, days, onDays, onOpen }: { data: IssuesOverviewResponse | null; lang: string; days: 7 | 30; onDays: (d: 7 | 30) => void; onOpen: (dim: IssueBreakdownDim, value: string, label: string) => void }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const [dim, setDim] = useState<Exclude<IssueBreakdownDim, 'kind'>>('provider');
  const name = useCellName();

  const header = (
    <div role="group" aria-label={t('console.issues.rangeLabel')}>
      <Segmented size="md" value={String(days)} onChange={(v) => onDays(v === '30' ? 30 : 7)} options={[{ value: '7', label: t('console.issues.range7') }, { value: '30', label: t('console.issues.range30') }]} />
    </div>
  );

  if (!data || data.totals.requests === 0) {
    return (
      <Section title={t('console.issues.overview.title')} description={t('console.issues.overview.subtitle')} actions={header}>
        <div data-issues="overview-empty">
          <EmptyState icon={<Gauge className="size-6" aria-hidden />} title={t('console.issues.overview.empty.title')} body={t('console.issues.overview.empty.body')} />
        </div>
      </Section>
    );
  }

  const { totals } = data;
  const prevRate = totals.previous.requests > 0 ? totals.previous.failed / totals.previous.requests : null;
  const rate = totals.failed / totals.requests;
  const slowRate = totals.slow / totals.requests;
  const prevSlow = totals.previous.requests > 0 ? totals.previous.slow / totals.previous.requests : null;
  const delta = (cur: number, prev: number | null): number | null => (prev === null || prev === 0 ? null : Math.round(percentChange(cur, prev) ?? 0));
  const cells = data.breakdowns[dim];

  return (
    <Section title={t('console.issues.overview.title')} description={t('console.issues.overview.subtitle')} actions={header} bodyClassName="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-issues="overview-tiles">
        <KpiCard
          label={t('console.issues.overview.tiles.failure')}
          value={rateText(totals.failed, totals.requests, lang)}
          delta={delta(rate, prevRate)}
          goodWhen="down"
          hint={t('console.issues.overview.tiles.of', { part: n(totals.failed), whole: n(totals.requests) })}
          tone={rate >= 0.05 ? 'warn' : 'neutral'}
        />
        <KpiCard
          label={t('console.issues.overview.tiles.slow')}
          value={rateText(totals.slow, totals.requests, lang)}
          delta={delta(slowRate, prevSlow)}
          goodWhen="down"
          hint={t('console.issues.overview.tiles.of', { part: n(totals.slow), whole: n(totals.requests) })}
        />
        <KpiCard
          label={t('console.issues.overview.tiles.requests')}
          value={n(totals.requests)}
          delta={changePercent(totals.requests, totals.previous.requests)}
          hint={totals.previous.requests > 0 ? t('console.issues.overview.tiles.vs') : t('console.issues.overview.tiles.vsNone')}
        />
        <KpiCard label={t('console.issues.overview.tiles.devices')} value={n(totals.devices)} hint={`${t('console.issues.overview.tiles.reports')}: ${n(totals.reports)}`} />
      </div>

      <Card className="p-4 sm:p-5" data-issues="worst">
        <h3 className="m-0 mb-2 text-[13px] font-bold uppercase tracking-[0.05em] text-ink-3">{t('console.issues.overview.worst.title')}</h3>
        {data.worst ? (
          <div className="flex flex-col gap-3">
            <WorstSentence worst={data.worst} lang={lang} />
            <div>
              <Button variant="secondary" className="min-h-11" icon={<ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />} onClick={() => onOpen(data.worst!.dim, data.worst!.value, name(data.worst!.dim, data.worst!))}>
                {t('console.issues.overview.worst.open')}
              </Button>
            </div>
          </div>
        ) : (
          <p className="m-0 text-[14.5px] leading-relaxed text-ink-2" data-issues="worst-calm">
            {t('console.issues.overview.worst.calm')}
          </p>
        )}
      </Card>

      <KindTable kinds={data.byKind} lang={lang} onOpen={(k) => onOpen('kind', k, t(`syncDetails.requestKind.${k}`))} />

      <div className="flex flex-col gap-3" data-issues="breakdowns">
        <div role="group" aria-label={t('console.issues.overview.title')} className="no-scrollbar -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <Segmented size="md" value={dim} onChange={setDim} options={BREAKDOWN_ORDER.map((d) => ({ value: d, label: t(`console.issues.overview.breakdowns.${d}`) }))} className="flex-nowrap" />
        </div>
        <BreakdownTable dim={dim} cells={cells} lang={lang} onOpen={(c) => onOpen(dim, c.value, name(dim, c))} />
      </div>
    </Section>
  );
}

function KindTable({ kinds, lang, onOpen }: { kinds: KindTiming[]; lang: string; onOpen: (k: string) => void }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  if (kinds.length === 0) return null;
  return (
    <div data-issues="kinds">
      <h3 className="m-0 mb-1.5 text-[14px] font-bold text-ink">{t('console.issues.overview.kinds.title')}</h3>
      <div className="scroll-thin overflow-x-auto rounded-xl border border-line">
        <table className="w-full min-w-[520px] border-collapse text-[13.5px]">
          <thead className="bg-surface-2/70 text-start text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3">
            <tr>
              {(['kind', 'requests', 'failed', 'slow', 'p50', 'p95'] as const).map((c) => (
                <th key={c} scope="col" className={cx('px-3 py-2', c === 'kind' ? 'text-start' : 'text-end')}>
                  {t(`console.issues.overview.kinds.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {kinds.map((k) => (
              <tr key={k.kind} className="hover:bg-surface-2/50" data-kind-row={k.kind}>
                <th scope="row" className="px-3 py-2 text-start font-semibold text-ink">
                  <button type="button" onClick={() => onOpen(k.kind)} className="min-h-11 text-start hover:underline">
                    {t(`syncDetails.requestKind.${k.kind}`, { defaultValue: k.kind })}
                  </button>
                </th>
                <td className="px-3 py-2 text-end tnum">{n(k.requests)}</td>
                <td className={cx('px-3 py-2 text-end tnum', k.failed > 0 && 'font-semibold text-warn')}>{n(k.failed)}</td>
                <td className="px-3 py-2 text-end tnum">{n(k.slow)}</td>
                <td className="px-3 py-2 text-end tnum">{durationText(k.p50Ms, lang)}</td>
                <td className="px-3 py-2 text-end tnum">{durationText(k.p95Ms, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 mt-1.5 text-[12.5px] leading-snug text-ink-3">{t('console.issues.overview.kinds.hint')}</p>
    </div>
  );
}

function BreakdownTable({ dim, cells, lang, onOpen }: { dim: Exclude<IssueBreakdownDim, 'kind'>; cells: BreakdownCell[]; lang: string; onOpen: (c: BreakdownCell) => void }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const name = useCellName();
  const isStatus = dim === 'status';
  if (cells.length === 0) return <p className="m-0 text-[14px] text-ink-3">{t('console.issues.overview.empty.title')}</p>;
  const top = Math.max(1, ...cells.map((c) => cellRate(c) ?? 0));
  return (
    <div className="scroll-thin overflow-x-auto rounded-xl border border-line" data-issues="breakdown" data-dim={dim}>
      <table className="w-full min-w-[520px] border-collapse text-[13.5px]">
        <caption className="sr-only">{t(`console.issues.overview.breakdowns.${dim}`)}</caption>
        <thead className="bg-surface-2/70 text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3">
          <tr>
            <th scope="col" className="px-3 py-2 text-start">
              {t('console.issues.overview.cols.name')}
            </th>
            {isStatus ? (
              <th scope="col" className="px-3 py-2 text-end">
                {t('console.issues.overview.cols.count')}
              </th>
            ) : (
              (['requests', 'failed', 'rate', 'slow', 'devices'] as const).map((c) => (
                <th key={c} scope="col" className="px-3 py-2 text-end">
                  {t(`console.issues.overview.cols.${c}`)}
                </th>
              ))
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {cells.map((c) => {
            const r = cellRate(c);
            return (
              <tr key={c.value} className="hover:bg-surface-2/50" data-cell={c.value}>
                <th scope="row" className="px-3 py-1 text-start font-semibold text-ink">
                  <button type="button" onClick={() => onOpen(c)} className="min-h-11 max-w-[24rem] text-start hover:underline" dir="auto">
                    {name(dim, c)}
                  </button>
                </th>
                {isStatus ? (
                  <td className="px-3 py-2 text-end font-semibold tnum text-warn">{n(c.failed)}</td>
                ) : (
                  <>
                    <td className="px-3 py-2 text-end tnum">{n(c.requests)}</td>
                    <td className={cx('px-3 py-2 text-end tnum', c.failed > 0 && 'font-semibold text-warn')}>{n(c.failed)}</td>
                    <td className="px-3 py-2 text-end tnum">
                      <span className="inline-flex items-center justify-end gap-2">
                        <span aria-hidden className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-surface-3 sm:inline-block">
                          <span className="block h-full rounded-full bg-warn" style={{ width: `${Math.round(((r ?? 0) / top) * 100)}%` }} />
                        </span>
                        {rateText(c.failed, c.requests, lang)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-end tnum">{n(c.slow)}</td>
                    <td className="px-3 py-2 text-end tnum">{n(c.devices)}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
