import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import type { AdminMarketingResponse, MarketingSettingsPut } from '@casecapture/shared';
import { MARKETING_BETA_DAYS, MARKETING_MONTH_CHOICES, MARKETING_TARGET_PAYING } from '@casecapture/shared';
import { Button, PageHeader, Segmented, cx } from '@/ui/primitives';
import { trackFeature } from '@/features/sync/caseEvents';
import { adminApi } from '../api';
import { errorText } from '../errors';
import { formatNumber } from '../format';
import { betaProgress, lastWeeks, viralNumbers } from '../marketingLogic';
import { Content } from '../marketing/Content';
import { Cost } from '../marketing/Cost';
import { MarketTile, formatOne, percentText } from '../marketing/common';
import { Plan } from '../marketing/Plan';
import { Prices } from '../marketing/Prices';
import { Where } from '../marketing/Where';
import { Callout, ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { useUrlState } from '../ui/useUrlState';

const TABS = ['where', 'cost', 'plan', 'content', 'prices'] as const;
type Tab = (typeof TABS)[number];
const parseTab = (v: string): Tab => ((TABS as readonly string[]).includes(v) ? (v as Tab) : 'where');
const parseMonths = (v: string): number => {
  const n = Number(v);
  return (MARKETING_MONTH_CHOICES as readonly number[]).includes(n) ? n : 3;
};

/**
 * Owner Console "Marketing" (owner only): where new dentists come from, what each way of finding them costs and brings back, the 90-day plan with the
 * weekly number, and what the messages and shared cases did. Built only from accounts, payments, expenses and anonymous counters; every block says what it
 * means and the best next action in plain words.
 */
export default function MarketingPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [f, patch] = useUrlState({ tab: 'where', months: '3' });
  const tab = parseTab(f.tab);
  const months = parseMonths(f.months);
  const loader = useLoader(() => adminApi.marketing.get(months), [months]);
  const { data, error, loading, setData } = loader;
  const reload = loader.reload;

  // One owner-only event per opening of the page (no case, no patient, no text).
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void trackFeature('marketing_tab_open');
  }, []);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const onTask = async (id: string, done: boolean) => {
    const task = await adminApi.marketing.setTask(id, done);
    setData((cur) => (cur ? { ...cur, plan: { ...cur.plan, tasks: [...cur.plan.tasks.filter((x) => x.id !== id), ...(task.doneAt ? [task] : [])] } } : cur));
  };
  const onSettings = async (body: MarketingSettingsPut) => {
    await adminApi.marketing.putSettings(body);
    await reload();
  };

  const n = (v: number) => formatNumber(v, lang);
  const header = (
    <PageHeader
      title={t('console.marketing.title')}
      subtitle={t('console.marketing.subtitle')}
      actions={
        <>
          <div role="group" aria-label={t('console.marketing.rangeLabel')}>
            <Segmented size="md" value={String(months)} onChange={(v) => patch({ months: v })} options={MARKETING_MONTH_CHOICES.map((m) => ({ value: String(m), label: t('console.marketing.range', { n: n(m) }) }))} className="max-w-full" />
          </div>
          <Button variant="secondary" className="min-h-11" loading={loading && !!data} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void reload()}>
            {t('console.refresh')}
          </Button>
        </>
      }
    />
  );

  let body;
  if (error && !data) body = <ErrorState error={error} onRetry={() => void reload()} />;
  else if (!data) body = <LoadingBlock rows={4} />;
  else {
    body = (
      <div className={cx('flex flex-col gap-6 transition-opacity duration-150', loading && 'opacity-60')} aria-busy={loading || undefined}>
        {error ? (
          <Callout tone="danger">
            {errorText(t, error)}{' '}
            <button type="button" className="font-bold underline" onClick={() => void reload()}>
              {t('common.retry')}
            </button>
          </Callout>
        ) : null}
        <Tiles data={data} lang={lang} now={now} />
        <div role="group" aria-label={t('console.marketing.tabsLabel')} className="no-scrollbar -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" data-marketing="tabs">
          <Segmented size="lg" value={tab} onChange={(v) => patch({ tab: v })} options={TABS.map((x) => ({ value: x, label: t(`console.marketing.tabs.${x}`) }))} className="flex-nowrap" />
        </div>
        {tab === 'where' && <Where data={data} lang={lang} />}
        {tab === 'cost' && <Cost data={data} lang={lang} />}
        {tab === 'plan' && <Plan data={data} lang={lang} now={now} onTask={onTask} onSettings={onSettings} />}
        {tab === 'content' && <Content data={data} lang={lang} />}
        {tab === 'prices' && <Prices lang={lang} />}
        <p className="m-0 text-[13px] leading-relaxed text-ink-3" data-marketing="footer">
          {t('console.marketing.footer')}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      {body}
    </div>
  );
}

/** The four numbers on top: paying dentists against the target, new dentists, the weekly number, and the share brought by dentists. */
function Tiles({ data, lang, now }: { data: AdminMarketingResponse; lang: string; now: number }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const beta = betaProgress(data.plan, now);
  const { last, before } = lastWeeks(data.plan.exportsWeekly);
  const viral = viralNumbers(data.viral);
  const weeklyTarget = data.plan.weeklyExportTarget;
  return (
    <section aria-label={t('console.marketing.tiles.label')}>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3 p-0">
        <MarketTile
          id="paying"
          label={t('console.marketing.tiles.paying.label')}
          value={
            <>
              {n(beta.current)} <span className="text-[16px] font-semibold text-ink-3">/ {n(MARKETING_TARGET_PAYING)}</span>
            </>
          }
          hint={t(`console.marketing.plan.target.status.${beta.status}`, { day: n(beta.day ?? 0), left: n(beta.daysLeft ?? 0), expected: n(Math.round(beta.expected ?? 0)), perWeek: n(beta.neededPerWeek ?? 0) })}
          tone={beta.status === 'behind' || beta.status === 'ended' ? 'warn' : beta.status === 'ahead' || beta.status === 'on_track' || beta.status === 'done' ? 'ok' : undefined}
          plain={t('console.marketing.tiles.paying.plain', { target: n(MARKETING_TARGET_PAYING), days: n(MARKETING_BETA_DAYS) })}
        />
        <MarketTile
          id="newDentists"
          label={t('console.marketing.tiles.newDentists.label')}
          value={n(data.totals.newDentists)}
          hint={t('console.marketing.tiles.newDentists.hint', { total: n(data.totals.dentists) })}
          plain={t('console.marketing.tiles.newDentists.plain')}
        />
        <MarketTile
          id="exports"
          label={t('console.marketing.tiles.exports.label')}
          value={last === null ? '—' : n(last)}
          hint={
            last === null
              ? t('console.marketing.tiles.exports.none')
              : weeklyTarget !== null
                ? t('console.marketing.tiles.exports.vsTarget', { target: n(weeklyTarget) })
                : before !== null
                  ? t('console.marketing.tiles.exports.vsBefore', { before: n(before) })
                  : t('console.marketing.tiles.exports.noTarget')
          }
          tone={last !== null && weeklyTarget !== null ? (last >= weeklyTarget ? 'ok' : 'warn') : undefined}
          plain={t('console.marketing.tiles.exports.plain')}
        />
        <MarketTile
          id="brought"
          label={t('console.marketing.tiles.brought.label')}
          value={viral.share === null ? '—' : percentText(data.viral.brought, data.viral.newDentists, lang)}
          hint={viral.eachBrings === null ? t('console.marketing.tiles.brought.none') : t('console.marketing.tiles.brought.each', { each: formatOne(viral.eachBrings, lang) })}
          plain={t('console.marketing.tiles.brought.plain')}
        />
      </ul>
    </section>
  );
}

