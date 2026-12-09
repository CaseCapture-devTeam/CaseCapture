import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Calendar, Check, Clock, Pencil, Undo2, X } from 'lucide-react';
import {
  DEFAULT_TIME_ZONE,
  daysBetween,
  localDay,
  parseDateInput,
  earliestStart,
  firstDayAtOrAfter,
  type FinanceFactsPlan,
  type FinanceProposalDto,
  type ProposalNotice,
} from '@casecapture/shared';
import { Badge, Button, EmptyState, cx } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { useAdmin } from '../../access';
import { errorText } from '../../errors';
import { formatNumber } from '../../format';
import { Section } from '../../ui/Section';
import { Callout } from '../../ui/States';
import { NoticePanel } from './NoticePanel';
import { changeLine, defaultNoticeFor, egpRound, formatDay, noticeContextOf, proposalTitle, startDayText, valueText } from './text';

const BADGE = { proposed: 'warn', scheduled: 'warn', applied: 'ok', cancelled: 'neutral', rejected: 'neutral', undone: 'neutral' } as const;

/** The day on Egypt's calendar (the prices are for Egypt): a change starts at 00:00 of the day the owner picks, there. */
const isoDay = (ms: number): string => localDay(ms, DEFAULT_TIME_ZONE);
const dayMs = (day: string): number => parseDateInput(day, DEFAULT_TIME_ZONE, 'start') ?? Number.NaN;

/** How the step was done: you, another owner or the daily job. */
function useWho() {
  const { t } = useTranslation();
  const me = useAdmin((s) => s.me?.user.id);
  return (by: string | null): string => (by === null ? t('console.finance.smart.who.job') : by === me ? t('console.finance.smart.who.you') : t('console.finance.smart.who.other'));
}

function Row({ label, before, after, good, note }: { label: string; before?: string; after: string; good?: boolean; note?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-line py-2.5 text-[14px] first:border-t-0">
      <span className="text-ink-2">{label}</span>
      <span className="inline-flex flex-wrap items-center gap-2 font-semibold text-ink tnum">
        {before && <span className="font-medium text-ink-3">{before}</span>}
        {before && <ArrowRight className="size-3.5 text-ink-3 rtl:rotate-180" aria-hidden />}
        <span className={cx(good && 'text-ok')}>{after}</span>
      </span>
      {note && <span className="basis-full text-[12.5px] font-normal text-ink-3">{note}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- one proposal waiting for the owner's decision */

function ProposalEditor({ p, plans, now, onDone }: { p: FinanceProposalDto; plans: readonly FinanceFactsPlan[]; now: number; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const rise = p.direction === 'rise';
  const earliest = earliestStart(p.direction, now);
  const minDay = rise ? firstDayAtOrAfter(earliest) : isoDay(now);
  const [day, setDay] = useState(minDay);
  const startMs = !rise && day === isoDay(now) ? now : dayMs(day);
  const startsLater = startMs > now + 60_000;
  const [noticeOn, setNoticeOn] = useState(rise && p.kind !== 'trial_cases');
  const [edited, setEdited] = useState(false);
  const [notice, setNotice] = useState<ProposalNotice>(() => defaultNoticeFor(p, startMs, plans));
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const tooEarly = day < minDay || Number.isNaN(startMs);

  // The default words follow the chosen day until the owner types his own.
  useEffect(() => {
    if (!edited) setNotice(defaultNoticeFor(p, startMs, plans));
  }, [edited, p, startMs, plans]);

  const effect = p.effect;
  const noEstimate = t('console.finance.smart.approvals.cannotKnow');
  const signed = (n: number) => `${n >= 0 ? '+' : '−'}${egpRound(Math.abs(n), lang)}`;
  const inDays = Math.max(0, daysBetween(now, startMs, DEFAULT_TIME_ZONE));

  const approve = async () => {
    setBusy('approve');
    setProblem(null);
    try {
      const saved = await adminApi.finance.approveProposal(p.id, { startsAt: startsLater ? new Date(startMs).toISOString() : null, noticeOn: noticeOn && startsLater, notice });
      toast(saved.status === 'applied' ? t('console.finance.smart.approvals.startedToast') : t('console.finance.smart.approvals.approvedToast', { date: startDayText(startMs, lang) }), { tone: 'ok' });
      onDone();
    } catch (e) {
      setProblem(errorText(t, e));
    } finally {
      setBusy(null);
    }
  };
  const reject = async () => {
    const ok = await confirmDialog({ title: t('console.finance.smart.approvals.rejectTitle'), body: t('console.finance.smart.approvals.rejectBody'), confirmLabel: t('console.finance.smart.approvals.reject') });
    if (!ok) return;
    setBusy('reject');
    try {
      await adminApi.finance.rejectProposal(p.id);
      toast(t('console.finance.smart.approvals.rejectedToast'), { tone: 'ok' });
      onDone();
    } catch (e) {
      setProblem(errorText(t, e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5" data-finance="proposal" data-proposal={p.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[18px] font-bold tracking-[-0.01em] text-ink">{proposalTitle(t, lang, p, plans)}</h3>
        <span className="text-[13px] text-ink-3">{t('console.finance.smart.approvals.proposedOn', { date: formatDay(p.proposed.at, lang) })}</span>
      </div>
      {p.reason && <p className="mt-2 text-[13.5px] leading-relaxed text-ink-2">{lang === 'ar' ? p.reason.ar : p.reason.en}</p>}

      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="min-w-0 rounded-xl bg-surface-2 p-3.5">
          <p className="text-[12.5px] font-semibold text-ink-3">{t('console.finance.smart.approvals.before')}</p>
          <p className="mt-0.5 break-words text-[19px] font-bold leading-snug text-ink tnum">{valueText(t, lang, p.kind, p.before)}</p>
        </div>
        <ArrowRight className="size-5 text-ink-3 rtl:rotate-180" aria-hidden />
        <div className="min-w-0 rounded-xl bg-accent-soft p-3.5">
          <p className="text-[12.5px] font-semibold text-accent-text">{t('console.finance.smart.approvals.after')}</p>
          <p className="mt-0.5 break-words text-[19px] font-bold leading-snug text-ink tnum">{valueText(t, lang, p.kind, p.after)}</p>
        </div>
      </div>

      <div className="mt-4" data-finance="effect">
        <Row
          label={t('console.finance.smart.approvals.income')}
          after={effect?.incomeMonthly == null ? noEstimate : `${signed(effect.incomeMonthly)} ${t('console.finance.smart.approvals.aMonth')}`}
          good={effect?.incomeMonthly != null && effect.incomeMonthly > 0}
        />
        <Row
          label={t('console.finance.smart.approvals.profit')}
          after={effect?.profitMonthly == null ? noEstimate : `${signed(effect.profitMonthly)} ${t('console.finance.smart.approvals.aMonth')}`}
          good={effect?.profitMonthly != null && effect.profitMonthly > 0}
          note={effect ? t(`console.finance.smart.effectNote.${effect.note}`) : undefined}
        />
      </div>

      <div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        <div>
          <label htmlFor={`start-${p.id}`} className="text-[13.5px] font-semibold text-ink">
            {t('console.finance.smart.approvals.startsOn')}
          </label>
          <div className="mt-1.5 flex min-h-11 items-center gap-2.5 rounded-xl border border-line bg-bg px-3.5 text-[15px] font-semibold text-ink">
            <Calendar className="size-[18px] shrink-0 text-accent-text" aria-hidden />
            <input
              id={`start-${p.id}`}
              type="date"
              dir="ltr"
              min={minDay}
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none"
            />
            <Badge tone="accent" className="ms-auto shrink-0">
              {startsLater ? t('console.finance.smart.approvals.inDays', { count: inDays, n: formatNumber(inDays, lang) }) : t('console.finance.smart.approvals.today')}
            </Badge>
          </div>
          <p className="mt-2 text-[12.5px] leading-snug text-ink-3">{rise ? t('console.finance.smart.approvals.ruleRise') : t('console.finance.smart.approvals.ruleCut')}</p>
          {tooEarly && (
            <p role="alert" className="mt-1 text-[12.5px] font-semibold text-danger">
              {t('console.finance.smart.approvals.tooEarly', { date: startDayText(dayMs(minDay), lang) })}
            </p>
          )}
        </div>
        <NoticePanel
          context={noticeContextOf(p, startMs, plans)}
          notice={notice}
          onChange={(n) => {
            setEdited(true);
            setNotice(n);
          }}
          on={noticeOn}
          onToggle={setNoticeOn}
          canShow={startsLater}
          from={formatDay(now, lang)}
        />
      </div>

      {problem && (
        <Callout tone="danger" className="mt-4">
          {problem}
        </Callout>
      )}
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Button variant="primary" className="min-h-11" loading={busy === 'approve'} disabled={tooEarly || busy !== null} icon={<Check className="size-4" aria-hidden />} onClick={() => void approve()}>
          {startsLater ? t('console.finance.smart.approvals.approve') : t('console.finance.smart.approvals.approveNow')}
        </Button>
        <Button variant="secondary" className="min-h-11" loading={busy === 'reject'} disabled={busy !== null} icon={<X className="size-4" aria-hidden />} onClick={() => void reject()}>
          {t('console.finance.smart.approvals.reject')}
        </Button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- a scheduled change: cancel it, or change what dentists read */

function ScheduledItem({ p, plans, now, onDone }: { p: FinanceProposalDto; plans: readonly FinanceFactsPlan[]; now: number; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const who = useWho();
  const startMs = Date.parse(p.startsAt!);
  const [editing, setEditing] = useState(false);
  const [on, setOn] = useState(p.noticeOn);
  const [notice, setNotice] = useState<ProposalNotice>(() => p.notice ?? defaultNoticeFor(p, startMs, plans));
  const [busy, setBusy] = useState(false);
  const inDays = Math.max(0, daysBetween(now, startMs, DEFAULT_TIME_ZONE));

  const cancel = async () => {
    const ok = await confirmDialog({
      title: t('console.finance.smart.approvals.cancelTitle'),
      body: t('console.finance.smart.approvals.cancelBody', { name: proposalTitle(t, lang, p, plans), line: changeLine(t, lang, p) }),
      confirmLabel: t('console.finance.smart.approvals.cancel'),
      cancelLabel: t('console.finance.smart.approvals.keep'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await adminApi.finance.cancelProposal(p.id);
      toast(t('console.finance.smart.approvals.cancelledToast'), { tone: 'ok' });
      onDone();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const saveNotice = async () => {
    setBusy(true);
    try {
      await adminApi.finance.saveProposalNotice(p.id, { noticeOn: on, notice });
      toast(t('console.finance.smart.approvals.noticeSaved'), { tone: 'ok' });
      setEditing(false);
      onDone();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-xl border border-line bg-surface px-4 py-3" data-proposal={p.id} data-status="scheduled">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Clock className="size-5 shrink-0 text-warn" aria-hidden />
        <span className="min-w-0 flex-1 basis-56">
          <span className="block text-[14.5px] font-semibold text-ink">
            {proposalTitle(t, lang, p, plans)}: {changeLine(t, lang, p)}
          </span>
          <span className="block text-[13px] text-ink-3">
            {t('console.finance.smart.approvals.approvedLine', { date: formatDay(p.decided?.at ?? p.proposed.at, lang), who: who(p.decided?.by ?? null), start: startDayText(startMs, lang), inText: t('console.finance.smart.approvals.inDays', { count: inDays, n: formatNumber(inDays, lang) }) })}{' '}
            {p.noticeShowing ? t('console.finance.smart.approvals.noticeShowing') : t('console.finance.smart.approvals.noticeOff')}
          </span>
        </span>
        <Badge tone="warn">{t('console.finance.smart.status.scheduled')}</Badge>
        <Button variant="ghost" className="min-h-11" disabled={busy} icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing((v) => !v)}>
          {t('console.finance.smart.approvals.editNotice')}
        </Button>
        <Button variant="secondary" className="min-h-11" loading={busy && !editing} icon={<X className="size-4" aria-hidden />} onClick={() => void cancel()}>
          {t('console.finance.smart.approvals.cancel')}
        </Button>
      </div>
      {editing && (
        <div className="mt-3 border-t border-line pt-3">
          <NoticePanel context={noticeContextOf(p, startMs, plans)} notice={notice} onChange={setNotice} on={on} onToggle={setOn} canShow from={formatDay(p.decided?.at ?? now, lang)} />
          <div className="mt-3 flex gap-2">
            <Button variant="primary" className="min-h-11" loading={busy} onClick={() => void saveNotice()}>
              {t('console.finance.smart.approvals.saveNotice')}
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function AppliedItem({ p, plans, onDone }: { p: FinanceProposalDto; plans: readonly FinanceFactsPlan[]; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const who = useWho();
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    const ok = await confirmDialog({
      title: t('console.finance.smart.approvals.undoTitle'),
      body: t('console.finance.smart.approvals.undoBody', { name: proposalTitle(t, lang, p, plans), line: changeLine(t, lang, p), value: valueText(t, lang, p.kind, p.before) }),
      confirmLabel: t('console.finance.smart.approvals.undo'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await adminApi.finance.undoProposal(p.id);
      toast(t('console.finance.smart.approvals.undoneToast'), { tone: 'ok' });
      onDone();
    } catch (e) {
      toast(errorText(t, e), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const a = p.applied!;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface px-4 py-3" data-proposal={p.id} data-status="applied">
      <Check className="size-5 shrink-0 text-ok" aria-hidden />
      <span className="min-w-0 flex-1 basis-56">
        <span className="block text-[14.5px] font-semibold text-ink">
          {proposalTitle(t, lang, p, plans)}: {changeLine(t, lang, p)}
        </span>
        <span className="block text-[13px] text-ink-3">{t('console.finance.smart.approvals.appliedLine', { date: formatDay(a.at, lang), who: who(a.by) })}</span>
      </span>
      <Badge tone="ok">{t('console.finance.smart.status.applied')}</Badge>
      <Button variant="secondary" className="min-h-11" loading={busy} icon={<Undo2 className="size-4" aria-hidden />} onClick={() => void undo()}>
        {t('console.finance.smart.approvals.undo')}
      </Button>
    </li>
  );
}

/* ---------------------------------------------------------------- the panel */

/**
 * "Approvals" (owner only): the proposals waiting for a decision (open one to see before and after, the effect, pick the start and word the notice), then what is
 * scheduled (cancel it, change or switch off the notice) and what was applied (undo it). Nothing changes until the owner presses "Approve and schedule".
 */
export function ApprovalsPanel({
  proposals,
  plans,
  now,
  selectedId,
  onSelect,
  onChanged,
}: {
  proposals: readonly FinanceProposalDto[];
  plans: readonly FinanceFactsPlan[];
  now: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Something changed: load the list again (and the saved prices). */
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const who = useWho();
  const waiting = useMemo(() => proposals.filter((p) => p.status === 'proposed'), [proposals]);
  const scheduled = proposals.filter((p) => p.status === 'scheduled');
  const applied = proposals.filter((p) => p.status === 'applied');
  const closed = proposals.filter((p) => p.status === 'cancelled' || p.status === 'rejected' || p.status === 'undone');
  const selected = waiting.find((p) => p.id === selectedId) ?? waiting[0] ?? null;

  return (
    <Section id="finance-approvals" title={t('console.finance.smart.approvals.title')} description={t('console.finance.smart.approvals.subtitle')} actions={<Badge tone="warn">{t('console.finance.smart.ownerOnly')}</Badge>}>
      {proposals.length === 0 ? (
        <EmptyState icon={<Check className="size-6" aria-hidden />} title={t('console.finance.smart.approvals.empty')} body={t('console.finance.smart.approvals.emptyBody')} />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)]">
            <div>
              <h3 className="m-0 text-[13px] font-semibold uppercase tracking-wide text-ink-3">{t('console.finance.smart.approvals.waiting', { n: formatNumber(waiting.length, lang) })}</h3>
              {waiting.length === 0 ? (
                <p className="mt-2 text-[13.5px] text-ink-3">{t('console.finance.smart.approvals.nothingWaiting')}</p>
              ) : (
                <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
                  {waiting.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={selected?.id === p.id}
                        onClick={() => onSelect(p.id)}
                        className={cx('flex min-h-11 w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-start', selected?.id === p.id ? 'border-accent bg-accent-soft' : 'border-line bg-surface')}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block text-[14.5px] font-semibold text-ink">{proposalTitle(t, lang, p, plans)}</span>
                          <span className="block text-[13px] text-ink-3">{changeLine(t, lang, p)}</span>
                        </span>
                        <Badge tone="warn">{t('console.finance.smart.status.proposed')}</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {selected ? <ProposalEditor key={selected.id} p={selected} plans={plans} now={now} onDone={onChanged} /> : <div />}
          </div>

          {(scheduled.length > 0 || applied.length > 0) && (
            <div className="mt-6">
              <h3 className="m-0 text-[13px] font-semibold uppercase tracking-wide text-ink-3">{t('console.finance.smart.approvals.scheduledApplied')}</h3>
              <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0" data-finance="scheduled">
                {scheduled.map((p) => (
                  <ScheduledItem key={p.id} p={p} plans={plans} now={now} onDone={onChanged} />
                ))}
                {applied.map((p) => (
                  <AppliedItem key={p.id} p={p} plans={plans} onDone={onChanged} />
                ))}
              </ul>
            </div>
          )}

          {closed.length > 0 && (
            <details className="mt-6" data-finance="closed">
              <summary className="min-h-11 cursor-pointer py-2 text-[13px] font-semibold text-ink-3">{t('console.finance.smart.approvals.earlier', { n: formatNumber(closed.length, lang) })}</summary>
              <ul className="m-0 mt-1 flex list-none flex-col gap-1.5 p-0">
                {closed.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                    <Badge tone={BADGE[p.status]}>{t(`console.finance.smart.status.${p.status}`)}</Badge>
                    <span>
                      {proposalTitle(t, lang, p, plans)}: {changeLine(t, lang, p)}
                    </span>
                    <span className="text-ink-3">{t('console.finance.smart.approvals.closedLine', { date: formatDay((p.undone ?? p.cancelled ?? p.decided ?? p.proposed).at, lang), who: who((p.undone ?? p.cancelled ?? p.decided ?? p.proposed).by) })}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Section>
  );
}
