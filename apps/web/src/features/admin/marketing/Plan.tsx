import { dateText } from '@/lib/dates';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Save } from 'lucide-react';
import { MARKETING_BETA_DAYS, MARKETING_TARGET_PAYING, type AdminMarketingResponse, type MarketingSettingsPut } from '@casecapture/shared';
import { Button, Field, Input, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { errorText } from '../errors';
import { formatNumber } from '../format';
import { betaProgress, lastWeeks, planProgress } from '../marketingLogic';
import { Callout } from '../ui/States';
import { Section } from '../ui/Section';
import { TapCheckbox } from '../ui/TapCheckbox';
import { Columns, type ColumnPoint } from './Columns';
import { InfoDot, Meaning, NotEnough } from './common';
import { Guide } from './Guide';

type Data = AdminMarketingResponse;

/** Part 3: the 90-day target, the weekly number, the plan as weekly actions the owner ticks, and the reading guide. */
export function Plan({ data, lang, now, onTask, onSettings }: { data: Data; lang: string; now: number; onTask: (id: string, done: boolean) => Promise<void>; onSettings: (body: MarketingSettingsPut) => Promise<void> }) {
  return (
    <div className="flex flex-col gap-6" data-marketing-part="plan">
      <Guide data={data} lang={lang} now={now} />
      <Target data={data} lang={lang} now={now} onSettings={onSettings} />
      <Weekly data={data} lang={lang} />
      <Tasks data={data} lang={lang} onTask={onTask} now={now} />
    </div>
  );
}

function Target({ data, lang, now, onSettings }: { data: Data; lang: string; now: number; onSettings: (body: MarketingSettingsPut) => Promise<void> }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const beta = betaProgress(data.plan, now);
  const [start, setStart] = useState(data.plan.betaStart ?? '');
  const [target, setTarget] = useState(data.plan.weeklyExportTarget === null ? '' : String(data.plan.weeklyExportTarget));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setStart(data.plan.betaStart ?? '');
    setTarget(data.plan.weeklyExportTarget === null ? '' : String(data.plan.weeklyExportTarget));
  }, [data.plan.betaStart, data.plan.weeklyExportTarget]);

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const digits = target.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const weekly = digits === '' ? null : Number(digits);
    if (weekly !== null && (!Number.isInteger(weekly) || weekly < 1)) {
      setProblem(t('console.marketing.plan.settings.targetInvalid'));
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await onSettings({ betaStart: start === '' ? null : start, weeklyExportTarget: weekly });
      toast(t('console.marketing.plan.settings.saved'), { tone: 'ok' });
    } catch (err) {
      setProblem(errorText(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={t('console.marketing.plan.target.title', { target: n(MARKETING_TARGET_PAYING), days: n(MARKETING_BETA_DAYS) })}
      description={t('console.marketing.plan.target.subtitle')}
      actions={<InfoDot label={t('console.marketing.plan.target.title', { target: n(MARKETING_TARGET_PAYING), days: n(MARKETING_BETA_DAYS) })} lines={[t('console.marketing.plan.target.info')]} />}
    >
      <div className="flex flex-col gap-4" data-marketing="beta">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="m-0 text-[28px] font-bold leading-none text-ink tnum" data-beta="current">
              {n(beta.current)} <span className="text-[16px] font-semibold text-ink-3">/ {n(beta.target)}</span>
            </p>
            <p className="m-0 text-[13.5px] text-ink-2" data-beta="status">
              {t(`console.marketing.plan.target.status.${beta.status}`, { day: n(beta.day ?? 0), left: n(beta.daysLeft ?? 0), expected: n(Math.round(beta.expected ?? 0)), perWeek: n(beta.neededPerWeek ?? 0) })}
            </p>
          </div>
          <div
            className="relative mt-3 h-3 overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={beta.target}
            aria-valuenow={Math.min(beta.current, beta.target)}
            aria-label={t('console.marketing.plan.target.barLabel')}
          >
            <div className="h-full rounded-full bg-accent" style={{ width: `${beta.percent}%` }} />
            {beta.expected !== null && <div aria-hidden className="absolute inset-y-0 w-0.5 bg-ink" style={{ insetInlineStart: `${Math.min(100, (beta.expected / beta.target) * 100)}%` }} />}
          </div>
          {beta.expected !== null && <p className="m-0 mt-1.5 text-[12.5px] text-ink-3">{t('console.marketing.plan.target.paceLine', { expected: n(Math.round(beta.expected)) })}</p>}
        </div>

        <form onSubmit={(e) => void save(e)} className="grid gap-3 min-[560px]:grid-cols-[1fr_1fr_auto] min-[560px]:items-end" noValidate>
          <Field label={t('console.marketing.plan.settings.betaStart')} htmlFor="mk-start" hint={t('console.marketing.plan.settings.betaStartHint')}>
            <Input id="mk-start" type="date" dir="ltr" value={start} onChange={(e) => setStart(e.target.value)} className="rtl:text-right" />
          </Field>
          <Field label={t('console.marketing.plan.settings.weeklyTarget')} htmlFor="mk-target" hint={t('console.marketing.plan.settings.weeklyTargetHint')}>
            <Input id="mk-target" inputMode="numeric" dir="ltr" value={target} onChange={(e) => setTarget(e.target.value)} className="rtl:text-right" />
          </Field>
          <Button type="submit" variant="secondary" className="min-h-11" loading={busy} icon={<Save className="size-4" aria-hidden />}>
            {t('console.marketing.plan.settings.save')}
          </Button>
        </form>
        <div role="alert">{problem && <Callout tone="danger">{problem}</Callout>}</div>
        <Meaning id="plan-target" means={t('console.marketing.plan.target.means')} action={t('console.marketing.plan.target.action')} />
      </div>
    </Section>
  );
}

function Weekly({ data, lang }: { data: Data; lang: string }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const weeks = data.plan.exportsWeekly;
  const target = data.plan.weeklyExportTarget;
  const { last, before } = lastWeeks(weeks);
  const points: ColumnPoint[] = weeks.map((w, i) => ({
    key: w.key,
    label: new Date(`${w.key}T00:00:00Z`).toLocaleDateString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    running: i === weeks.length - 1,
    segments: [{ id: 'exports', label: t('console.marketing.plan.weekly.series'), value: w.count, color: 'var(--chart-1)' }],
  }));
  const empty = weeks.every((w) => w.count === 0);
  return (
    <Section
      title={t('console.marketing.plan.weekly.title')}
      description={t('console.marketing.plan.weekly.subtitle')}
      actions={<InfoDot label={t('console.marketing.plan.weekly.title')} lines={[t('console.marketing.plan.weekly.info')]} />}
    >
      <div className="flex flex-col gap-3" data-marketing="weekly">
        {empty && target === null ? (
          <NotEnough>{t('console.marketing.plan.weekly.empty')}</NotEnough>
        ) : (
          <Columns
            points={points}
            lang={lang}
            target={target}
            targetLabel={target === null ? undefined : t('console.marketing.plan.weekly.targetLine', { n: n(target) })}
            title={t('console.marketing.plan.weekly.title')}
            description={t('console.marketing.plan.weekly.desc')}
            runningLabel={t('console.marketing.runningWeek')}
          />
        )}
        {last !== null && (
          <p className="m-0 text-[13.5px] text-ink-2" data-weekly="last">
            {before !== null ? t('console.marketing.plan.weekly.last', { last: n(last), before: n(before) }) : t('console.marketing.plan.weekly.lastOnly', { last: n(last) })}
          </p>
        )}
        <Meaning id="plan-weekly" means={t('console.marketing.plan.weekly.means')} action={t('console.marketing.plan.weekly.action')} />
      </div>
    </Section>
  );
}

function Tasks({ data, lang, onTask, now }: { data: Data; lang: string; onTask: (id: string, done: boolean) => Promise<void>; now: number }) {
  const { t } = useTranslation();
  const n = (v: number) => formatNumber(v, lang);
  const { phases, done, total } = planProgress(data.plan.tasks);
  const beta = betaProgress(data.plan, now);
  const week = beta.day === null ? null : Math.ceil(beta.day / 7);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const tick = async (id: string, value: boolean) => {
    setBusy(id);
    setProblem(null);
    try {
      await onTask(id, value);
    } catch (err) {
      setProblem(errorText(t, err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section
      title={t('console.marketing.plan.tasks.title')}
      description={t('console.marketing.plan.tasks.subtitle', { done: n(done), total: n(total) })}
      actions={<InfoDot label={t('console.marketing.plan.tasks.title')} lines={[t('console.marketing.plan.tasks.info')]} />}
    >
      <div className="flex flex-col gap-5" data-marketing="tasks">
        <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={t('console.marketing.plan.tasks.barLabel')}>
          <div className="h-full rounded-full bg-ok-fill" style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }} />
        </div>
        {problem && <Callout tone="danger">{problem}</Callout>}
        {phases.map((p) => {
          const current = week !== null && week >= p.weeks[0] && week <= p.weeks[1];
          return (
            <div key={p.phase} data-phase={p.phase} data-current={current || undefined}>
              <h3 className="m-0 flex flex-wrap items-baseline gap-x-2 text-[14.5px] font-bold text-ink">
                {t(`console.marketing.plan.phase.${p.phase}`)}
                <span className="text-[12.5px] font-normal text-ink-3">{t('console.marketing.plan.tasks.weeks', { from: n(p.weeks[0]), to: n(p.weeks[1]) })}</span>
                <span className="ms-auto text-[12.5px] font-semibold text-ink-3 tnum">{t('console.marketing.plan.tasks.count', { done: n(p.done), total: n(p.tasks.length) })}</span>
                {current && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-semibold text-accent-text">{t('console.marketing.plan.tasks.now')}</span>}
              </h3>
              <ul className="m-0 mt-2 flex list-none flex-col gap-0.5 p-0">
                {p.tasks.map((task) => (
                  <li key={task.id} data-task={task.id} className="flex items-start gap-3 rounded-lg py-1.5">
                    <TapCheckbox
                      id={`mk-task-${task.id}`}
                      checked={task.doneAt !== null}
                      disabled={busy === task.id}
                      onChange={(e) => void tick(task.id, e.target.checked)}
                      className="mt-0.5 size-5 shrink-0 accent-[var(--accent)]"
                    />
                    <label htmlFor={`mk-task-${task.id}`} className={cx('min-w-0 flex-1 cursor-pointer text-[14px] leading-snug', task.doneAt ? 'text-ink-3 line-through' : 'text-ink')}>
                      {t(`console.marketing.plan.task.${task.id}`)}
                      {task.doneAt && dateText(task.doneAt, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' }) && (
                        <span className="ms-2 inline-flex items-center gap-1 text-[12px] font-normal text-ok no-underline">
                          <Check className="size-3.5" aria-hidden />
                          {dateText(task.doneAt, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' })}
                        </span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <Meaning id="plan-tasks" means={t('console.marketing.plan.tasks.means')} action={t('console.marketing.plan.tasks.action')} />
      </div>
    </Section>
  );
}
