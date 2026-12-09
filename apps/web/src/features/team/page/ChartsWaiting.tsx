import { forwardRef, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Clock, X } from 'lucide-react';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { useRelativeTime } from '@/lib/hooks';
import { Badge, Button, Card, Input, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { describeBatch } from '../charts/describe';
import { batchesToAnswer } from '../charts/overlay';
import type { ChartBatch } from '../charts/types';
import { DECISION_NOTE_MAX } from '../journal';
import { drName } from '../names';
import { BatchLines } from '../view/BatchLines';
import type { PageData } from './ctx';
import { useAccountPref } from '@/features/prefs/accountPref';
import { NUMBERING_SYSTEMS, defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** `data-testid` of the box, and how long an answered card stays in its place (saying so) before it leaves, so the cards under it never jump under a finger. */
const CHARTS_WAITING_ID = 'team-charts-waiting';
export const ANSWERED_STAY_MS = 1200;

type Answer = 'accepted' | 'declined';

/** "Dr Sara added on the treatment plan chart" / "... took something off ..." / "... changed ...". */
function titleKey(b: ChartBatch): string {
  const adds = b.ops.some((o) => o.on) || (b.note?.length ?? 0) > 0;
  const removes = b.ops.some((o) => !o.on);
  const kind = adds && removes ? 'change' : removes ? 'remove' : 'add';
  return `team.charts.review.${kind}${b.side === 'plan' ? 'Plan' : 'Findings'}`;
}

/**
 * One tooth-chart batch the lead has to answer. The optional reason is always on the card (a refusal is the only thing that carries it), so answering never
 * changes the card's shape; after an answer the card says so in place and leaves a moment later. A failed answer leaves the card untouched.
 */
function ReviewCard({
  batch,
  data,
  describe,
  stageTitle,
  state,
  onAnswer,
}: {
  batch: ChartBatch;
  data: Pick<PageData, 'lang'>;
  describe: ReturnType<typeof describeBatch>;
  stageTitle: string | undefined;
  state: Answer | 'busy' | null;
  onAnswer: (b: ChartBatch, a: Answer, note: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  const noteId = useId();
  const [note, setNote] = useState('');
  const who = drName(batch.by.name, data.lang) || batch.by.name;
  const answered = state === 'accepted' || state === 'declined';
  const locked = state !== null;
  const plansSomething = batch.side === 'plan' && batch.ops.some((o) => o.on);
  return (
    <Card as="article" data-chart-batch={batch.chartId} data-side={batch.side} data-state={state ?? 'waiting'} className={cx('flex flex-col gap-2.5 p-4', !answered && 'border-accent/40')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-[14.5px] font-semibold leading-snug text-ink">{t(titleKey(batch), { who, interpolation: { escapeValue: false } })}</p>
        {answered ? (
          <Badge tone={state === 'accepted' ? 'ok' : 'neutral'}>
            {state === 'accepted' ? <Check className="size-3" aria-hidden /> : <X className="size-3" aria-hidden />}
            {t(state === 'accepted' ? 'team.proposal.accepted' : 'team.proposal.declined')}
          </Badge>
        ) : (
          <Badge tone="warn">
            <Clock className="size-3" aria-hidden />
            {t('team.proposal.waiting')}
          </Badge>
        )}
      </div>
      <p className="-mt-1 text-[12.5px] text-ink-3">{rel(batch.at)}</p>
      <BatchLines text={describe} />
      {plansSomething && (
        <p className="text-[13px] leading-snug text-ink-3" data-batch-stage={batch.stageId && stageTitle ? batch.stageId : undefined}>
          {batch.stageId && stageTitle && batch.steps?.length ? t('team.charts.review.stageGo', { stage: stageTitle, interpolation: { escapeValue: false } }) : t('team.charts.review.stageNone')}
        </p>
      )}
      <div className="mt-1 flex flex-col gap-2 border-t border-line pt-3">
        <label htmlFor={noteId} className="text-[12.5px] font-semibold text-ink-3">
          {t('team.charts.review.reasonLabel')}
        </label>
        <Input id={noteId} value={note} maxLength={DECISION_NOTE_MAX} disabled={locked} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<Check className="size-4" aria-hidden />} disabled={locked} aria-label={t('team.charts.review.approveFor', { who, interpolation: { escapeValue: false } })} data-chart-approve onClick={() => void onAnswer(batch, 'accepted', '')}>
            {t('team.charts.review.approve')}
          </Button>
          <Button variant="secondary" icon={<X className="size-4" aria-hidden />} disabled={locked} aria-label={t('team.charts.review.refuseFor', { who, interpolation: { escapeValue: false } })} data-chart-refuse onClick={() => void onAnswer(batch, 'declined', note)}>
            {t('team.charts.review.refuse')}
          </Button>
        </div>
      </div>
    </Card>
  );
}

/**
 * For the LEAD, on the Overview: one card per tooth-chart batch a colleague added that waits for his answer (the same place the suggestions wait), each with
 * **Approve** and **Refuse**, and "Approve all" when there are several. The batch's words come from the chart's own option tree and the names the batch carries.
 */
export const ChartsWaiting = forwardRef<HTMLElement, { data: PageData }>(function ChartsWaiting({ data }, ref) {
  const { t } = useTranslation();
  const { view, isLead, lang } = data;
  const tree = useToothTree(data.c.body.specialty);
  const [pref] = useAccountPref('toothNumbering');
  const system = useMemo(() => planChartContext(data.c.body.widgets, { formatVersion: 1, teeth: {} }, pref && NUMBERING_SYSTEMS.includes(pref) ? pref : defaultSystem(), 'permanent', tree).system, [data.c.body.widgets, tree, pref]);
  const stageTitle = useMemo(() => new Map(view.journey.stages.map((s) => [s.id, s.title])), [view.journey.stages]);
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer | 'busy'>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const live = timers.current;
    return () => {
      for (const x of live) clearTimeout(x);
    };
  }, []);

  const mark = useCallback((id: string, v: Answer | 'busy' | null) => {
    setAnswers((cur) => {
      const next = new Map(cur);
      if (v === null) next.delete(id);
      else next.set(id, v);
      return next;
    });
  }, []);
  /** The card says it was answered, stays a moment, then leaves. */
  const leave = useCallback((id: string) => {
    const x = setTimeout(() => {
      timers.current.delete(x);
      setGone((cur) => new Set(cur).add(id));
    }, ANSWERED_STAY_MS);
    timers.current.add(x);
  }, []);

  const batches = useMemo(() => batchesToAnswer(view).filter((b) => !gone.has(b.chartId)), [view, gone]);
  const answer = useCallback(
    async (b: ChartBatch, a: Answer, note: string): Promise<boolean> => {
      mark(b.chartId, 'busy');
      const ok = await data.decideChart(b.chartId, a, note.trim() || undefined);
      if (!ok) {
        // The card stays as it was, so the lead can try again.
        mark(b.chartId, null);
        toast(t('team.charts.review.error'), { tone: 'error' });
        return false;
      }
      mark(b.chartId, a);
      leave(b.chartId);
      toast(a === 'accepted' ? t('team.charts.review.approved') : t('team.charts.review.refused', { who: drName(b.by.name, lang) || b.by.name, interpolation: { escapeValue: false } }), { tone: 'ok' });
      return true;
    },
    [data, mark, leave, t, lang],
  );
  const open = batches.filter((b) => !answers.has(b.chartId) || answers.get(b.chartId) === 'busy');
  const approveAll = async () => {
    const list = batches.filter((b) => !answers.has(b.chartId));
    if (!list.length) return;
    const ok = await confirmDialog({ title: t('team.charts.review.approveAllTitle', { count: list.length }), body: t('team.charts.review.approveAllBody'), confirmLabel: t('team.charts.review.approveAllConfirm') });
    if (!ok) return;
    let done = 0;
    for (const b of list) {
      mark(b.chartId, 'busy');
      // One after the other, oldest first: each answer changes the real case, and the next one is applied on top of it.
      if (await data.decideChart(b.chartId, 'accepted')) {
        done++;
        mark(b.chartId, 'accepted');
        leave(b.chartId);
      } else mark(b.chartId, null);
    }
    toast(done === list.length ? t('team.charts.review.approvedAll', { count: done }) : t('team.charts.review.approvedSome', { done, count: list.length }), { tone: done === list.length ? 'ok' : 'error' });
  };

  if (!isLead || batches.length === 0) return null;
  return (
    <section ref={ref} id={CHARTS_WAITING_ID} tabIndex={-1} aria-labelledby="team-charts-waiting-h" data-testid={CHARTS_WAITING_ID} data-tour="waiting" className="flex flex-col gap-3 rounded-[var(--radius)] border border-warn/40 bg-warn-soft/40 p-4 outline-none sm:p-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <Clock className="size-5 shrink-0 text-warn" aria-hidden />
        <h2 id="team-charts-waiting-h" className="min-w-0 flex-1 text-[16px] font-bold leading-tight text-ink">
          {t('team.charts.review.title')}
        </h2>
        <Badge tone="warn">{batches.length}</Badge>
      </div>
      {batches.length > 1 && (
        <div>
          <Button variant="secondary" icon={<Check className="size-4" aria-hidden />} disabled={open.length < 2} onClick={() => void approveAll()} data-chart-approve-all>
            {t('team.charts.review.approveAll', { count: open.length })}
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-3">
        {batches.map((b) => (
          <ReviewCard
            key={b.chartId}
            batch={b}
            data={data}
            describe={describeBatch(b.side, b, tree, lang, system)}
            stageTitle={b.stageId ? stageTitle.get(b.stageId) : undefined}
            state={answers.get(b.chartId) ?? null}
            onAnswer={answer}
          />
        ))}
      </div>
    </section>
  );
});
