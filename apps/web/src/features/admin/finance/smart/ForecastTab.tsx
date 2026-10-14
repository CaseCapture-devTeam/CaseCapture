import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { estimateEffect, type FinanceCurrency, type FinanceFactsResponse, type FinanceScenarioDto, type FinanceSummaryResponse, type ProposalCreateInput } from '@casecapture/shared';
import i18n from '@/i18n';
import { Button, EmptyState, Segmented } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';
import { formatMoney, monthLabel } from '../../financeLogic';
import { buildForecast, effectBasis, fullMonths, stayFromRetention, type Forecast, type ForecastContext } from '../../financeSmart';
import { formatNumber } from '../../format';
import { Section } from '../../ui/Section';
import { ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';
import { NotEnough } from './common';
import { ForecastChart } from './ForecastChart';
import { ScenarioDialog } from './ScenarioDialog';
import { egp } from './text';

const TODAY = 'today';
const NONE = 'none';

/** The first plan's price the forecast compares a scenario's plan price with: the plan the most dentists have in force. */
function mainPlan(facts: FinanceFactsResponse) {
  return [...facts.plans].filter((p) => p.active).sort((a, b) => b.subscribers - a.subscribers)[0] ?? null;
}

function Totals({ f, currency, lang }: { f: Extract<Forecast, { ok: true }>; currency: FinanceCurrency; lang: string }) {
  const { t } = useTranslation();
  const items: [string, string][] = [
    [t('console.finance.smart.forecast.totalPaying'), formatNumber(f.totals.paying, lang)],
    [t('console.finance.smart.forecast.totalIncome'), formatMoney(f.totals.incomeMonthly, currency, lang)],
    [t('console.finance.smart.forecast.totalProfit'), formatMoney(f.totals.profitMonthly, currency, lang)],
    [t('console.finance.smart.forecast.totalOver'), formatMoney(f.totals.profitTotal, currency, lang)],
  ];
  return (
    <dl className="m-0 mt-3 grid grid-cols-2 gap-3 md:grid-cols-4" data-finance="forecast-totals">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-xl bg-surface-2 px-3.5 py-3">
          <dt className="text-[12.5px] font-medium text-ink-3">{k}</dt>
          <dd className="m-0 mt-0.5 text-[19px] font-bold text-ink tnum">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * "Forecast and scenarios": the next twelve months of income, expenses and profit from the owner's own recent months (at least three full months, else it says so), the range they could
 * land in, and the month profit turns positive. A what-if is saved as a scenario (a tab); another scenario can be drawn next to it. "Propose this price" turns a scenario's price into a
 * proposal in Approvals (nothing changes until it is approved there).
 */
export function ForecastTab({ currency, now, onGoApprovals }: { currency: FinanceCurrency; now: number; onGoApprovals: () => void }) {
  const { t, i18n: active } = useTranslation();
  const lang = active.language;
  const summary = useLoader<FinanceSummaryResponse>(() => adminApi.finance.summary(12, currency), [currency]);
  const facts = useLoader<FinanceFactsResponse>(() => adminApi.finance.facts(), []);
  const scenarios = useLoader<FinanceScenarioDto[]>(async () => (await adminApi.finance.scenarios()).scenarios, []);
  const [selected, setSelected] = useState(TODAY);
  const [compare, setCompare] = useState(NONE);
  const [dialog, setDialog] = useState<{ editing: FinanceScenarioDto | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => scenarios.data ?? [], [scenarios.data]);
  const current = selected === TODAY ? null : (list.find((s) => s.id === selected) ?? null);
  const other = compare === NONE ? null : compare === TODAY ? 'today' : (list.find((s) => s.id === compare) ?? null);

  const ctx: ForecastContext | null = useMemo(() => {
    if (!facts.data || !summary.data) return null;
    const stay = stayFromRetention(facts.data.retention, now);
    return { pricePerCase: facts.data.prices.pricePerCase, planPrice: mainPlan(facts.data)?.priceMonthly ?? null, measuredLeave: stay.ok ? stay.leaveRate : null, egpPerUsd: summary.data.latestRate?.egpPerUsd ?? null };
  }, [facts.data, summary.data, now]);

  const forecast = useMemo(() => (summary.data && ctx ? buildForecast(summary.data, now, current?.inputs ?? null, ctx) : null), [summary.data, ctx, current, now]);
  const otherForecast = useMemo(() => (summary.data && ctx && other ? buildForecast(summary.data, now, other === 'today' ? null : other.inputs, ctx) : null), [summary.data, ctx, other, now]);

  if ((summary.error && !summary.data) || (facts.error && !facts.data) || (scenarios.error && !scenarios.data)) {
    return (
      <ErrorState
        error={summary.error ?? facts.error ?? scenarios.error}
        onRetry={() => {
          void summary.reload();
          void facts.reload();
          void scenarios.reload();
        }}
      />
    );
  }
  if (!summary.data || !facts.data || !scenarios.data || !forecast) return <LoadingBlock rows={4} />;

  const tabs = [{ value: TODAY, label: t('console.finance.smart.forecast.today') }, ...list.map((s) => ({ value: s.id, label: s.name }))];
  const title = current ? current.name : t('console.finance.smart.forecast.today');
  const full = fullMonths(summary.data, now).length;
  const saved = facts.data.prices.pricePerCase;
  const plan = mainPlan(facts.data);
  const canProposePrice = current?.inputs.pricePerCase != null && current.inputs.pricePerCase !== saved;
  const canProposePlan = current?.inputs.planPrice != null && plan !== null && current.inputs.planPrice !== plan.priceMonthly;

  const propose = async (kind: 'price_per_case' | 'plan') => {
    if (!current) return;
    setBusy(true);
    try {
      const pounds = currency === 'EGP' ? summary.data! : await adminApi.finance.summary(6, 'EGP');
      const basis = effectBasis(pounds, facts.data!, plan, now);
      const fixed = (lng: 'en' | 'ar') => i18n.getFixedT(lng);
      const reasonOf = (lng: 'en' | 'ar') =>
        fixed(lng)('console.finance.smart.forecast.proposeReason', { name: current.name, value: egp(kind === 'price_per_case' ? current.inputs.pricePerCase! : current.inputs.planPrice!, lng) });
      const reason = { en: reasonOf('en'), ar: reasonOf('ar') };
      let body: ProposalCreateInput;
      if (kind === 'price_per_case') {
        const after = { pricePerCase: current.inputs.pricePerCase! };
        body = { kind, after, reason, effect: estimateEffect(kind, { pricePerCase: saved }, after, basis) };
      } else {
        const before = { code: plan!.code, priceMonthly: plan!.priceMonthly, priceYearly: plan!.priceYearly, casesPerMonth: plan!.casesPerMonth };
        const after = { ...before, priceMonthly: current.inputs.planPrice! };
        body = { kind, after, reason, effect: estimateEffect(kind, before, after, basis) };
      }
      await adminApi.finance.propose(body);
      toast(t('console.finance.smart.decisions.proposedToast'), { tone: 'ok' });
      onGoApprovals();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!current) return;
    const ok = await confirmDialog({ title: t('console.finance.smart.scenario.deleteTitle', { name: current.name }), body: t('console.finance.smart.scenario.deleteBody'), confirmLabel: t('console.finance.smart.scenario.delete'), danger: true });
    if (!ok) return;
    try {
      await adminApi.finance.deleteScenario(current.id);
      toast(t('console.finance.smart.scenario.deleted'), { tone: 'ok' });
      setSelected(TODAY);
      if (compare === current.id) setCompare(NONE);
      void scenarios.reload();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    }
  };

  return (
    <Section
      id="finance-forecast"
      title={t('console.finance.smart.forecast.title')}
      description={t('console.finance.smart.forecast.subtitle')}
      actions={
        <Button variant="ghost" className="min-h-11" icon={<Plus className="size-4" aria-hidden />} onClick={() => setDialog({ editing: null })}>
          {t('console.finance.smart.forecast.save')}
        </Button>
      }
    >
      {!forecast.ok ? (
        forecast.reason === 'none' ? (
          <EmptyState title={t('console.finance.smart.forecast.empty')} body={t('console.finance.smart.forecast.emptyBody')} />
        ) : (
          <NotEnough>{t('console.finance.smart.forecast.few', { n: formatNumber(forecast.months, lang) })}</NotEnough>
        )
      ) : (
        <>
          <div role="group" aria-label={t('console.finance.smart.forecast.scenarioLabel')} className="flex flex-wrap items-center gap-3">
            <Segmented size="md" value={selected} onChange={setSelected} options={tabs} />
            {list.length > 0 && (
              <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink-3">
                {t('console.finance.smart.forecast.compare')}
                <select
                  value={compare}
                  onChange={(e) => setCompare(e.target.value)}
                  className="min-h-11 rounded-xl border border-line bg-bg px-3 text-[13.5px] font-medium text-ink"
                  aria-label={t('console.finance.smart.forecast.compare')}
                >
                  <option value={NONE}>{t('console.finance.smart.forecast.compareNone')}</option>
                  {[{ id: TODAY, name: t('console.finance.smart.forecast.today') }, ...list].filter((s) => s.id !== selected).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <p className="mt-2 text-[13px] leading-relaxed text-ink-3" data-finance="forecast-assumptions">
            {t('console.finance.smart.forecast.basis', {
              months: formatNumber(forecast.assumptions.basedOnMonths, lang),
              newPaying: formatNumber(Math.round(forecast.assumptions.newPerMonth), lang),
              leave: formatNumber(forecast.assumptions.leavePer100, lang),
              source: t(`console.finance.smart.forecast.source.${forecast.assumptions.leaveSource}`),
            })}{' '}
            {forecast.assumptions.extraMonthly > 0 && t('console.finance.smart.forecast.extra', { amount: formatMoney(forecast.assumptions.extraMonthly, currency, lang) })}
          </p>

          <div className="mt-4">
            <ForecastChart
              rows={forecast.rows}
              compare={otherForecast && otherForecast.ok ? { rows: otherForecast.rows, name: other === 'today' ? t('console.finance.smart.forecast.today') : (other as FinanceScenarioDto).name } : null}
              turns={forecast.turns}
              lang={lang}
              title={title}
            />
          </div>
          {otherForecast && otherForecast.ok && otherForecast.turns !== null && otherForecast.turns !== forecast.turns && (
            <p className="mt-1 text-[13px] text-ink-2">
              {t('console.finance.smart.forecast.otherTurns', {
                name: other === 'today' ? t('console.finance.smart.forecast.today') : (other as FinanceScenarioDto).name,
                month: otherForecast.turns === 'already' ? monthLabel(otherForecast.rows[0]!.month, lang, 'longYear') : monthLabel(otherForecast.rows[otherForecast.turns]!.month, lang, 'longYear'),
              })}
            </p>
          )}
          <Totals f={forecast} currency={currency} lang={lang} />
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">{t('console.finance.smart.forecast.note', { months: formatNumber(full, lang) })}</p>

          {current && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4" data-finance="scenario-actions">
              {canProposePrice && (
                <Button variant="primary" className="min-h-11" loading={busy} icon={<ArrowRight className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => void propose('price_per_case')}>
                  {t('console.finance.smart.forecast.proposePrice', { price: egp(current.inputs.pricePerCase!, lang) })}
                </Button>
              )}
              {canProposePlan && (
                <Button variant="secondary" className="min-h-11" loading={busy} icon={<ArrowRight className="size-4 rtl:rotate-180" aria-hidden />} onClick={() => void propose('plan')}>
                  {t('console.finance.smart.forecast.proposePlan', { price: egp(current.inputs.planPrice!, lang) })}
                </Button>
              )}
              <Button variant="ghost" className="min-h-11" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setDialog({ editing: current })}>
                {t('console.finance.smart.scenario.edit')}
              </Button>
              <Button variant="ghost" className="min-h-11" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => void remove()}>
                {t('console.finance.smart.scenario.delete')}
              </Button>
            </div>
          )}
        </>
      )}
      <ScenarioDialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        editing={dialog?.editing ?? null}
        onSaved={(s) => {
          setSelected(s.id);
          void scenarios.reload();
        }}
      />
    </Section>
  );
}
