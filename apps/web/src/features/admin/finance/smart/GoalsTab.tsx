import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, CircleAlert, Lightbulb, Plus, Target, Trash2, TrendingUp } from 'lucide-react';
import {
  GOAL_KINDS,
  goalInputSchema,
  goalProblems,
  type FinanceCurrency,
  type FinanceGoalDto,
  type FinanceProposalDto,
  type FinanceSummaryResponse,
  type GoalKind,
} from '@casecapture/shared';
import { Badge, Button, EmptyState, cx } from '@/ui/primitives';
import { Dialog, confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';
import { formatMoney, monthLabel } from '../../financeLogic';
import { buildAlerts, goalProgress, type FinanceAlert, type GoalProgress, type GoalStatus } from '../../financeSmart';
import { egpToPiasters, formatNumber, piastersToEgp } from '../../format';
import { Section } from '../../ui/Section';
import { Callout, ErrorState, LoadingBlock } from '../../ui/States';
import { useLoader } from '../../ui/hooks';
import { AmountInput } from '../AmountInput';
import { formatDayUtc } from './text';

const STATUS_TONE: Record<GoalStatus, 'ok' | 'warn' | 'danger' | 'neutral'> = { reached: 'ok', on_track: 'ok', behind: 'warn', far_behind: 'danger', no_date: 'neutral', few: 'neutral', no_rate: 'neutral' };
const KIND_ICON: Record<GoalKind, ReactNode> = { paying_dentists: <Target />, keep_per_100: <Lightbulb />, profit_month: <TrendingUp /> };

/** Where each alert sends the owner: the page or the part of Finance to look at. */
const ALERT_LINK: Record<FinanceAlert['target'], string> = {
  usage: '/admin/usage',
  marketing: '/admin/finance?tab=overview#finance-expenses',
  income: '/admin/finance?tab=overview#finance-chart',
  approvals: '/admin/finance?tab=decisions#finance-approvals',
};

function GoalCard({ g, currency, lang, onEdit }: { g: GoalProgress; currency: FinanceCurrency; lang: string; onEdit: () => void }) {
  const { t } = useTranslation();
  const k = (key: string, vars?: Record<string, unknown>) => t(`console.finance.smart.goals.${key}`, vars);
  const fmt = (v: number): string => (g.goal.kind === 'profit_month' ? formatMoney(v, currency, lang) : formatNumber(Math.round(v * 10) / 10, lang));
  const by = g.goal.byDate ? ` ${k('by', { date: formatDayUtc(`${g.goal.byDate}T00:00:00Z`, lang) })}` : '';
  const title =
    g.goal.kind === 'paying_dentists'
      ? k('title.paying', { n: formatNumber(g.target, lang), count: g.target })
      : g.goal.kind === 'keep_per_100'
        ? k('title.keep', { n: formatNumber(g.target, lang) })
        : k('title.profit', { amount: formatMoney(g.target, currency, lang) });
  const date = g.goal.byDate ? formatDayUtc(`${g.goal.byDate}T00:00:00Z`, lang) : '';
  const tone = STATUS_TONE[g.status];
  let line: string;
  if (g.status === 'reached') line = k('line.reached', { now: g.now === null ? '' : fmt(g.now) });
  else if (g.status === 'on_track' || g.status === 'behind' || g.status === 'far_behind') {
    line = k('line.pace', { projected: fmt(g.projected ?? 0), date });
    if (g.status !== 'on_track' && g.extraPerMonth !== null && g.extraPerMonth > 0) line += ` ${k('line.extra', { n: formatNumber(g.extraPerMonth, lang), count: g.extraPerMonth })}`;
  } else if (g.status === 'no_date') line = k('line.noDate');
  else if (g.status === 'no_rate') line = k('line.noRate');
  else line = g.now === null ? k('line.noNow') : k('line.few');

  return (
    <li className="rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-goal={g.goal.kind} data-status={g.status}>
      <div className="flex items-start gap-3">
        <span className={cx('grid size-10 shrink-0 place-items-center rounded-xl [&>svg]:size-5', tone === 'ok' ? 'bg-ok-soft text-ok' : tone === 'neutral' ? 'bg-accent-soft text-accent-text' : 'bg-warn-soft text-warn')}>{KIND_ICON[g.goal.kind]}</span>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[15.5px] font-semibold leading-snug text-ink">
            {title}
            {by}
          </p>
          <p className="m-0 mt-0.5 text-[13px] text-ink-3">
            {g.now === null ? k('noNow') : k('now', { now: fmt(g.now), goal: fmt(g.target), month: g.month ? monthLabel(g.month, lang, 'long') : '' })}
          </p>
        </div>
        <Badge tone={tone}>{k(`status.${g.status}`)}</Badge>
      </div>
      <div className="mt-3.5 flex items-center gap-3">
        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={g.pct} aria-valuemin={0} aria-valuemax={100} aria-label={title}>
          <div className={cx('h-full rounded-full', tone === 'ok' ? 'bg-ok-fill' : 'bg-accent')} style={{ width: `${g.pct}%` }} />
        </div>
        <span className="w-10 text-end text-[13.5px] font-bold text-ink tnum">{formatNumber(g.pct, lang)}%</span>
      </div>
      <p className="mt-2.5 text-[13.5px] leading-relaxed text-ink-2">{line}</p>
      <Button variant="ghost" className="mt-1 min-h-11 -ms-3" onClick={onEdit}>
        {k('edit')}
      </Button>
    </li>
  );
}

function alertText(t: ReturnType<typeof useTranslation>['t'], a: FinanceAlert, currency: FinanceCurrency, lang: string): { title: string; body: string; action: string } {
  const m = (v: number) => formatMoney(v, currency, lang);
  const pct = (c: number) => `${formatNumber(Math.round(Math.abs(c) * 100), lang)}%`;
  const ak = (key: string, vars?: Record<string, unknown>) => t(`console.finance.smart.alerts.${a.id}.${key}`, vars);
  if (a.id === 'cost_per_active') {
    const e = a.extra!;
    return {
      title: ak('title', { from: m(a.from!), to: m(a.to!), change: pct(a.change!) }),
      body: ak('body', { fromExtra: m(e.fromExtra), toExtra: m(e.toExtra), fromCount: formatNumber(e.fromCount, lang), toCount: formatNumber(e.toCount, lang) }),
      action: ak('action'),
    };
  }
  if (a.id === 'cost_to_win') {
    const e = a.extra!;
    return {
      title: ak('title', { from: m(a.from!), to: m(a.to!), change: pct(a.change!) }),
      body: ak('body', { fromExtra: m(e.fromExtra), toExtra: m(e.toExtra), fromCount: formatNumber(e.fromCount, lang), toCount: formatNumber(e.toCount, lang) }),
      action: ak('action'),
    };
  }
  if (a.id === 'income_falling') {
    const s = a.series!;
    return { title: ak('title'), body: ak('body', { a: m(s[0]!), b: m(s[1]!), c: m(s[2]!) }), action: ak('action') };
  }
  return { title: ak('title', { date: formatDayUtc(a.startsAt!, lang) }), body: ak('body'), action: ak('action') };
}

/* ---------------------------------------------------------------- the goal form */

function GoalDialog({ open, kind, existing, currency, onClose, onSaved }: { open: boolean; kind: GoalKind; existing: FinanceGoalDto | null; currency: FinanceCurrency; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [target, setTarget] = useState(existing ? (kind === 'profit_month' ? piastersToEgp(existing.target) : String(existing.target)) : '');
  const [byDate, setByDate] = useState(existing?.byDate ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const money = kind === 'profit_month';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const digits = target.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const value = money ? egpToPiasters(target) : Number(digits);
    const body = { target: value ?? 0, byDate: byDate === '' ? null : byDate, currency: money ? currency : null };
    const parsed = goalInputSchema.safeParse(body);
    if (!parsed.success || value === null || !Number.isInteger(value) || goalProblems(kind, body).length > 0) {
      setError(t('console.finance.smart.goals.err.target_invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await adminApi.finance.setGoal(kind, parsed.data);
      toast(t('console.finance.smart.goals.saved'), { tone: 'ok' });
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: t('console.finance.smart.goals.deleteTitle'), body: t('console.finance.smart.goals.deleteBody'), confirmLabel: t('console.finance.smart.goals.delete'), danger: true });
    if (!ok) return;
    try {
      await adminApi.finance.deleteGoal(kind);
      toast(t('console.finance.smart.goals.deleted'), { tone: 'ok' });
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t(`console.finance.smart.goals.form.${kind}`)}
      description={t(`console.finance.smart.goals.form.${kind}Hint`)}
      footer={
        <>
          {existing && (
            <Button variant="ghost" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => void remove()} className="me-auto">
              {t('console.finance.smart.goals.delete')}
            </Button>
          )}
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" type="submit" form="goal-form" loading={busy}>
            {t('console.finance.smart.goals.save')}
          </Button>
        </>
      }
    >
      <form id="goal-form" onSubmit={(e) => void submit(e)} className="flex flex-col gap-3.5" noValidate>
        {error && <Callout tone="danger">{error}</Callout>}
        {money ? (
          <AmountInput id="goal-target" label={t('console.finance.smart.goals.form.targetMoney', { currency })} value={target} onChange={setTarget} unit={currency} />
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="goal-target" className="text-[13px] font-semibold text-ink-2">
              {t(`console.finance.smart.goals.form.target.${kind}`)}
            </label>
            <input id="goal-target" inputMode="numeric" dir="ltr" value={target} onChange={(e) => setTarget(e.target.value)} className="min-h-11 w-40 rounded-xl border border-line bg-bg px-3 text-[15px] font-semibold text-ink" />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="goal-date" className="text-[13px] font-semibold text-ink-2">
            {t('console.finance.smart.goals.form.byDate')}
          </label>
          <input id="goal-date" type="date" dir="ltr" value={byDate} onChange={(e) => setByDate(e.target.value)} className="min-h-11 w-48 rounded-xl border border-line bg-bg px-3 text-[15px] font-semibold text-ink" />
          <p className="m-0 text-[12.5px] text-ink-3">{t('console.finance.smart.goals.form.byDateHint')}</p>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * "Alerts and goals": the owner's goals with honest progress ("at today's pace you reach X"), and the things that moved the wrong way, each with the place to look.
 * Everything is worked out from the same months as the rest of Finance (full months only); with fewer than three it says so instead of guessing.
 */
export function GoalsTab({ currency, now }: { currency: FinanceCurrency; now: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const summary = useLoader<FinanceSummaryResponse>(() => adminApi.finance.summary(12, currency), [currency]);
  const goals = useLoader<FinanceGoalDto[]>(async () => (await adminApi.finance.goals()).goals, []);
  const proposals = useLoader<FinanceProposalDto[]>(async () => (await adminApi.finance.proposals()).proposals, []);
  const [dialog, setDialog] = useState<{ kind: GoalKind } | null>(null);

  if ((summary.error && !summary.data) || (goals.error && !goals.data)) {
    return (
      <ErrorState
        error={summary.error ?? goals.error}
        onRetry={() => {
          void summary.reload();
          void goals.reload();
        }}
      />
    );
  }
  if (!summary.data || !goals.data) return <LoadingBlock rows={4} />;
  const progress = goals.data.map((g) => goalProgress(g, summary.data!, now));
  const alerts = buildAlerts(summary.data, proposals.data ?? [], now);
  const missing = GOAL_KINDS.filter((k) => !goals.data!.some((g) => g.kind === k));
  const existing = dialog ? (goals.data.find((g) => g.kind === dialog.kind) ?? null) : null;

  return (
    <Section
      id="finance-goals"
      title={t('console.finance.smart.goals.heading')}
      description={t('console.finance.smart.goals.subtitle')}
      actions={
        missing.length > 0 ? (
          <Button variant="secondary" className="min-h-11" icon={<Plus className="size-4" aria-hidden />} onClick={() => setDialog({ kind: missing[0]! })}>
            {t('console.finance.smart.goals.add')}
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="m-0 text-[13px] font-semibold uppercase tracking-wide text-ink-3">{t('console.finance.smart.goals.yourGoals')}</h3>
          {progress.length === 0 ? (
            <div className="mt-2">
              <EmptyState icon={<Target className="size-6" aria-hidden />} title={t('console.finance.smart.goals.empty')} body={t('console.finance.smart.goals.emptyBody')} />
            </div>
          ) : (
            <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0">
              {progress.map((g) => (
                <GoalCard key={g.goal.kind} g={g} currency={currency} lang={lang} onEdit={() => setDialog({ kind: g.goal.kind })} />
              ))}
            </ul>
          )}
          {missing.length > 0 && progress.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {missing.map((k) => (
                <Button key={k} variant="ghost" className="min-h-11" icon={<Plus className="size-4" aria-hidden />} onClick={() => setDialog({ kind: k })}>
                  {t(`console.finance.smart.goals.addKind.${k}`)}
                </Button>
              ))}
            </div>
          )}
        </div>
        <div>
          <h3 className="m-0 text-[13px] font-semibold uppercase tracking-wide text-ink-3">{t('console.finance.smart.alerts.title', { n: formatNumber(alerts.length, lang) })}</h3>
          {alerts.length === 0 ? (
            <p className="mt-2 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-2" data-finance="no-alerts">
              {t('console.finance.smart.alerts.none')}
            </p>
          ) : (
            <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0" data-finance="alerts">
              {alerts.map((a) => {
                const text = alertText(t, a, currency, lang);
                return (
                  <li key={a.id} data-alert={a.id} className="flex gap-3 rounded-[var(--radius)] border border-warn bg-warn-soft p-4 sm:p-5">
                    <CircleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 text-[15px] font-semibold leading-snug text-ink">{text.title}</p>
                      <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-ink-2">{text.body}</p>
                      <Link to={ALERT_LINK[a.target]} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink hover:border-line-strong">
                        <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                        {text.action}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      {dialog && <GoalDialog key={dialog.kind} open kind={dialog.kind} existing={existing} currency={currency} onClose={() => setDialog(null)} onSaved={() => void goals.reload()} />}
    </Section>
  );
}
