import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, BellRing, Check, Lock, MessageSquareQuote, Quote, ShieldCheck, Star, TriangleAlert, WifiOff } from 'lucide-react';
import type { PatientReviewSummaryDto } from '@casecapture/shared';
import { db } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { Button, Card, EmptyState, PageHeader, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { dateText, userTimeZone } from '@/lib/dates';
import { useSession } from '@/features/auth/session';
import { BarChart, type BarItem } from '@/features/admin/ui/BarChart';
import { TrendChart, type TrendPoint } from '@/features/admin/ui/TrendChart';
import { deriveJourney } from '@/features/cases/journey';
import { monthLabel } from '@/features/portfolio/PublicPortfolioView';
import { usePortfolioStatus } from '@/features/portfolio/store';
import { fetchReviewSummary } from '@/features/patientPage/retention/api';
import { usePatientAnswers, refreshAnswers, useAnswers } from '@/features/patientPage/retention/answers';
import { AnswerRow, PatientAnswers } from '@/features/patientPage/retention/PatientAnswers';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { EngineLockCard, EngineMeter, useEngineLoaded } from '@/features/patientPage/retention/engineUi';
import { visitDaysOf } from '@/features/patientPage/retention/facts';
import { Stars } from '@/features/patientPage/retention/RatingParts';
import { alertsOf, type Rating } from '@/features/patientPage/retention/ratings';
import { buildFeedbackStats, worstVisit, type FeedbackCase, type Group } from './stats';
import { PickDialog } from './PickDialog';
import { usePortfolioRatingSync, setComments } from './portfolioFeedback';
import { BadgeProgress, FeedbackChips } from './FeedbackHead';
import { candidatesOf, monthOf, toInput, type Candidate } from './testimonials';
import type { CaseRecord } from '@/domain/types';
import type { AnswerView } from '@/features/patientPage/retention/answers';

/**
 * "Patient feedback": everything the dentist's patients said about their visits, in plain numbers. All of it is worked out ON THIS DEVICE from the answers it has opened (our server holds only locked boxes) and the
 * dentist's own cases (`stats.ts`). The basics are free for everyone (the average, the count, the last 3 months, the line, the early warnings, the patients' words); the details (by visit, specialty and case type, who answers,
 * how fast early warnings were handled, the review invitations opened) are the patient engine: free for the dentist's first few cases (they cover those cases), Pro for all. A dentist without a free place left sees the calm
 * locked card with what Pro would do for their patients and "Upgrade to Pro", never an empty hole.
 */

const T = 'feedback.';
const DAY = 86_400_000;

function feedbackCase(c: CaseRecord): FeedbackCase | null {
  if (!c.patientPage) return null;
  try {
    const view = deriveJourney(c, getSpecialty(c.specialty));
    return { id: c.id, specialty: c.specialty, casetype: (c.casetype ?? '').trim(), page: { id: c.patientPage.id, createdAt: c.patientPage.createdAt }, visitDays: visitDaysOf(view), finished: view.complete && view.stepsTotal > 0 };
  } catch {
    return { id: c.id, specialty: c.specialty, casetype: (c.casetype ?? '').trim(), page: { id: c.patientPage.id, createdAt: c.patientPage.createdAt }, visitDays: [], finished: false };
  }
}

const hours = (h: number, t: (k: string, o?: Record<string, unknown>) => string): string => {
  if (h < 1) return t(`${T}warnings.minutes`);
  if (h < 48) return t(`${T}warnings.hours`, { count: Math.round(h) });
  return t(`${T}warnings.days`, { count: Math.round(h / 24) });
};

/** A titled card of the page. */
function Section({ title, hint, testId, aside, children, className }: { title: string; hint?: string; testId: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card as="section" className={cx('p-4 sm:p-5', className)} aria-label={title} data-testid={testId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="m-0 text-[16px] font-bold text-ink">{title}</h2>
        {aside}
      </div>
      {hint && <p className="m-0 mt-1 max-w-[68ch] text-[13px] leading-snug text-ink-3">{hint}</p>}
      <div className="mt-3">{children}</div>
    </Card>
  );
}

function Tile({ label, testId, children, foot }: { label: string; testId: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-2 p-3.5" data-testid={testId}>
      <p className="m-0 text-[12.5px] font-semibold text-ink-2">{label}</p>
      <div className="mt-1.5">{children}</div>
      {foot && <p className="m-0 mt-1 text-[12.5px] text-ink-3">{foot}</p>}
    </div>
  );
}

/** What a dentist without a free place sees where the details would be: a faded sketch of the cards, what is inside them, and Upgrade. */
function LockedPreview({ startFree }: { startFree: number | null }) {
  const { t } = useTranslation();
  const bars = [78, 52, 64, 38];
  return (
    <Card as="section" className="p-4 sm:p-5" aria-label={t(`${T}locked.title`)} data-testid="fb-locked">
      <div className="flex flex-wrap items-center gap-2">
        <Lock className="size-4 text-ink-3" aria-hidden />
        <h2 className="m-0 text-[16px] font-bold text-ink">{t(`${T}locked.title`)}</h2>
        <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-bold text-warn">{t(`${T}pro`)}</span>
        <EngineMeter className="ms-auto" testId="fb-locked-meter" />
      </div>
      <div aria-hidden className="pointer-events-none mt-3 grid gap-3 opacity-60 sm:grid-cols-3" data-testid="fb-locked-sketch">
        {[0, 1, 2].map((k) => (
          <div key={k} className="rounded-xl bg-surface-2 p-3">
            <div className="h-2.5 w-24 rounded-full bg-surface-3" />
            <div className="mt-3 flex flex-col gap-2">
              {bars.slice(k, k + 3).map((w, i) => (
                <div key={i} className="h-2.5 rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-accent/50" style={{ width: `${w}%` }} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="m-0 mt-3 max-w-[68ch] text-[13.5px] leading-snug text-ink-2" data-testid="fb-locked-body">
        {startFree !== null ? t('patientEngine.details.startFree', { free: startFree }) : t(`${T}locked.body`)}
      </p>
      {startFree === null && <EngineLockCard className="mt-3" compact testId="fb-lock" />}
    </Card>
  );
}

function ReviewTaps() {
  const { t } = useTranslation();
  const [data, setData] = useState<PatientReviewSummaryDto | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetchReviewSummary(Date.now() - 90 * DAY).then(
      (d) => live && setData(d),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <Section title={t(`${T}reviews.title`)} hint={t(`${T}reviews.hint`)} testId="fb-reviews">
      {data ? (
        <p className="m-0 text-[18px] font-bold tabular-nums text-ink" data-testid="fb-reviews-line">
          {t(`${T}reviews.line`, { google: data.google, facebook: data.facebook })}
        </p>
      ) : (
        <p className="m-0 text-[13px] text-ink-3" role={failed ? 'alert' : 'status'}>
          {failed ? t(`${T}reviews.failed`) : t(`${T}reviews.loading`)}
        </p>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- the patients' words

type NoteFilter = 'all' | 'low' | 'happy' | 'allowed';

function Notes({ ratings, candidates, cases, setPick, pending }: { ratings: readonly Rating[]; candidates: readonly Candidate[]; cases: readonly CaseRecord[]; setPick: (c: Candidate) => void; pending: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const online = useSession((s) => s.online);
  const { mine } = usePortfolioStatus();
  const page = mine?.page ?? null;
  const [filter, setFilter] = useState<NoteFilter>('all');
  const withNotes = useMemo(() => ratings.filter((r) => r.note), [ratings]);
  const shown = withNotes.filter((r) => (filter === 'all' ? true : filter === 'low' ? r.stars <= 3 : filter === 'happy' ? r.stars >= 4 : candidates.some((c) => c.sourceId === r.id)));
  const caseOf = (id: string) => cases.find((c) => c.id === id);
  const chosen = (r: Rating) => page?.testimonials.find((x) => x.sourceId === r.id || candidates.find((c) => c.sourceId === r.id)?.ids.includes(x.sourceId));
  const portfolioReady = !!mine?.enabled && mine.unlock.open && !!page;
  const reason = !portfolioReady ? 'needPage' : !page!.published ? 'needPublished' : !page!.ratingOn ? 'needSwitch' : null;
  const full = (page?.testimonials.length ?? 0) >= 6;

  const remove = async (r: Rating) => {
    const mineChosen = chosen(r);
    if (!page || !mineChosen) return;
    if (!online) return void toast(t(`${T}notes.offline`), { tone: 'error' });
    try {
      await setComments(page.testimonials.filter((x) => x.id !== mineChosen.id).map(toInput), useAnswers.getState().rows, page.rating);
      toast(t(`${T}notes.removed`), { tone: 'ok' });
    } catch {
      toast(t(`${T}notes.failed`), { tone: 'error' });
    }
  };

  return (
    <Section
      title={t(`${T}notes.title`)}
      hint={t(`${T}notes.hint`)}
      testId="fb-notes"
      aside={
        withNotes.length > 0 ? (
          <div role="group" aria-label={t(`${T}notes.filterLabel`)} className="flex flex-wrap gap-1.5" data-testid="fb-notes-filter">
            {(['all', 'low', 'happy', 'allowed'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                data-filter={f}
                className={cx('inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13px] font-semibold transition-colors', filter === f ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2')}
              >
                {t(`${T}notes.filter.${f}`)}
              </button>
            ))}
          </div>
        ) : undefined
      }
    >
      {withNotes.length === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2" data-testid="fb-notes-empty">
          {t(`${T}notes.empty`)}
        </p>
      ) : shown.length === 0 ? (
        <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">{t(`${T}notes.emptyFilter`)}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {shown.map((r) => {
            const cand = candidates.find((c) => c.sourceId === r.id);
            const on = chosen(r);
            const sp = caseOf(r.caseId) ? getSpecialty(caseOf(r.caseId)!.specialty) : null;
            return (
              <li key={r.id} className="flex flex-col gap-1.5 py-3" data-testid="fb-note" data-stars={r.stars} data-allowed={cand ? '1' : '0'}>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
                  <Stars value={r.stars} />
                  {r.visit !== null && <span className="font-semibold text-ink">{t(`${T}notes.visit`, { n: r.visit })}</span>}
                  {r.patient && <span className="text-ink-2">{r.patient}</span>}
                  {sp && <span className="text-ink-3">{lang === 'ar' ? sp.nameAr : sp.name}</span>}
                  <span className="text-ink-3">{dateText(r.at, lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB')}</span>
                </div>
                <p dir="auto" className="m-0 whitespace-pre-line break-words text-[14.5px] leading-snug text-ink">
                  <MessageSquareQuote className="me-1.5 inline size-4 text-ink-3" aria-hidden />
                  {r.note}
                </p>
                {cand && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-0.5 text-[12px] font-semibold text-ok" data-testid="fb-note-allowed">
                      <ShieldCheck className="size-3.5" aria-hidden />
                      {t(`${T}notes.allowed`)}
                    </span>
                    {on ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ok" data-testid="fb-note-chosen">
                          <Check className="size-4" aria-hidden />
                          {t(`${T}notes.chosen`)}
                        </span>
                        <Button size="sm" variant="ghost" disabled={pending} onClick={() => void remove(r)} data-testid="fb-note-remove">
                          {t('common.remove')}
                        </Button>
                      </span>
                    ) : reason ? (
                      <span className="text-[12.5px] text-ink-3" data-testid="fb-note-reason">
                        {t(`${T}notes.${reason}`)}{' '}
                        <Link to="/portfolio" className="font-semibold text-accent-text underline-offset-2 hover:underline">
                          {t(`${T}notes.openPortfolio`)}
                        </Link>
                      </span>
                    ) : full ? (
                      <span className="text-[12.5px] text-ink-3">{t(`${T}notes.full`, { max: 6 })}</span>
                    ) : (
                      <Button size="sm" variant="secondary" disabled={pending} onClick={() => setPick(cand)} data-testid="fb-note-show">
                        <Quote className="size-4" aria-hidden />
                        {t(`${T}notes.showOnPortfolio`)}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- the page

export default function FeedbackPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const online = useSession((s) => s.online);
  const answers = usePatientAnswers();
  const { rows, status } = answers;
  const cases = useLiveQuery(() => db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray(), [], null);
  const { mine } = usePortfolioStatus();
  usePortfolioRatingSync();
  const engine = useEngineLoaded();
  const pro = engine.pro;
  const [pick, setPick] = useState<Candidate | null>(null);
  const [pending, setPending] = useState(false);

  const feedbackCases = useMemo(() => (cases ?? []).map(feedbackCase).filter((c): c is FeedbackCase => c !== null), [cases]);
  const now = useMemo(() => Date.now(), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => buildFeedbackStats(rows, feedbackCases, now, pro ? 6 : 3), [rows, feedbackCases, now, pro]);
  // The details are the patient engine: a Pro dentist's cover every case, any other dentist's the cases that used the free engine.
  const detailsOn = pro || engine.used > 0;
  const covered = useMemo(() => (pro ? null : new Set(engine.used > 0 ? (feedbackCases.map((c) => c.page?.id).filter((id): id is string => !!id && engine.enrolled(id))) : [])), [pro, engine, feedbackCases]);
  const detailStats = useMemo(
    () => (covered === null ? stats : buildFeedbackStats(rows.filter((r) => covered.has(r.pageId)), feedbackCases.filter((c) => !!c.page && covered.has(c.page.id)), now, 3)),
    [covered, stats, rows, feedbackCases, now],
  );
  const alerts = useMemo(() => alertsOf(rows), [rows]);
  const markDone = (r: AnswerView) => {
    void useAnswers.getState().setHandled(r.ids, !r.handled).then((ok) => {
      if (!ok) toast(t('patientRetention.answers.doneFailed'), { tone: 'error' });
    });
  };
  const showAlerts = () => document.getElementById('fb-needs-look')?.scrollIntoView({ block: 'start' });
  const candidates = useMemo(() => candidatesOf(rows), [rows]);
  const worst = useMemo(() => worstVisit(detailStats.byVisit), [detailStats.byVisit]);

  const specialtyName = (id: string) => {
    const sp = getSpecialty(id);
    return lang === 'ar' ? sp.nameAr : sp.name;
  };
  const visitLabel = (g: Group) => (Number(g.key) >= 6 ? t(`${T}byVisit.visitLater`, { n: 6 }) : t(`${T}byVisit.visit`, { n: g.key }));
  const asBars = (list: readonly Group[], label: (g: Group) => string): BarItem[] => list.map((g) => ({ key: g.key, label: label(g), value: g.average, hint: t(`${T}byVisit.count`, { count: g.count }) }));
  const stars = (n: number): string => `${n.toFixed(1)}★`;
  const trend: TrendPoint[] = stats.months.map((m) => ({ date: m.key, avg: m.average }));
  const monthName = (key: string): string => monthLabel(key.slice(0, 7), lang);

  const headerActions = (
    <Link to="/" className="inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline">
      <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />
      {t(`${T}back`)}
    </Link>
  );

  const loading = rows.length === 0 && (status === 'loading' || status === 'idle' || cases === null);
  const failed = rows.length === 0 && status === 'error';
  const hasPages = (cases ?? []).length > 0;

  let body: ReactNode;
  if (loading) {
    body = (
      <p role="status" className="m-0 mt-8 text-center text-[14px] text-ink-3">
        {t(`${T}loading`)}
      </p>
    );
  } else if (failed) {
    body = (
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl bg-surface-2 p-4" role="alert">
        {!online && <WifiOff className="size-5 text-ink-3" aria-hidden />}
        <p className="m-0 min-w-0 flex-1 text-[14px] text-ink-2">{online ? t(`${T}error`) : t(`${T}offline`)}</p>
        <Button size="sm" onClick={() => refreshAnswers()}>
          {t(`${T}retry`)}
        </Button>
      </div>
    );
  } else if (stats.count === 0 && rows.length === 0) {
    body = (
      <div className="mt-6" data-testid="fb-empty">
        <EmptyState icon={<Star className="size-6" />} title={t(`${T}title`)} body={t(`${T}empty`)} action={hasPages ? undefined : <Link to="/cases" className="font-semibold text-accent-text underline">{t(`${T}emptyOpenCases`)}</Link>} />
      </div>
    );
  } else {
    body = (
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid gap-3 sm:grid-cols-3" data-testid="fb-summary">
          <Tile
            label={t(`${T}summary.average`)}
            testId="fb-average"
            foot={stats.count > 0 ? t(`${T}summary.based`, { count: stats.count }) : undefined}
          >
            {stats.average !== null ? (
              <p className="m-0 flex flex-wrap items-center gap-2">
                <Stars value={stats.average} size="size-5" />
                <span className="text-[24px] font-bold leading-none tabular-nums text-ink" data-testid="fb-average-value">
                  {t(`${T}summary.outOf`, { avg: stats.average.toFixed(1) })}
                </span>
              </p>
            ) : (
              <p className="m-0 text-[13.5px] text-ink-3">{t(`${T}trend.empty`)}</p>
            )}
          </Tile>
          <Tile label={t(`${T}summary.recent`)} testId="fb-recent" foot={stats.recent.count > 0 ? t(`${T}summary.based`, { count: stats.recent.count }) : undefined}>
            {stats.recent.average !== null ? (
              <p className="m-0 text-[24px] font-bold leading-none tabular-nums text-ink" data-testid="fb-recent-value">
                {t(`${T}summary.outOf`, { avg: stats.recent.average.toFixed(1) })}
              </p>
            ) : (
              <p className="m-0 text-[13.5px] text-ink-3">{t(`${T}summary.recentNone`)}</p>
            )}
          </Tile>
          <Tile label={t(`${T}summary.alerts`)} testId="fb-alerts">
            {stats.warnings.open > 0 ? (
              <button type="button" onClick={showAlerts} className="m-0 inline-flex min-h-11 items-center gap-2 text-start text-[16px] font-bold text-warn underline-offset-2 hover:underline" data-testid="fb-alerts-open">
                <TriangleAlert className="size-5 shrink-0" aria-hidden />
                <span className="min-w-0">{t(`${T}summary.alertsCount`, { count: stats.warnings.open })}</span>
              </button>
            ) : (
              <p className="m-0 text-[14px] font-medium text-ink-2">{t(`${T}summary.alertsNone`)}</p>
            )}
          </Tile>
        </div>

        {/* PROTOTYPE (new design, owner 2026-11-28): the Cases page no longer carries the answers; ALL of them are here, the calls and early warnings first */}
        {readDiagnoseProto() ? (
          <div id="fb-needs-look" className="scroll-mt-4 [&>section]:mt-0" data-testid="fb-all-answers">
            <PatientAnswers />
          </div>
        ) : alerts.length > 0 && (
          <div id="fb-needs-look" className="scroll-mt-4">
            <Section title={t('patientRetention.ratings.alerts')} hint={t('patientRetention.ratings.alertsHint')} testId="fb-needs-look" aside={<span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-0.5 text-[12.5px] font-semibold text-warn"><TriangleAlert className="size-3.5" aria-hidden />{t('patientRetention.ratings.alertsCount', { n: alerts.length })}</span>}>
              <ul className="m-0 list-none divide-y divide-line p-0">
                {alerts.map((r) => (
                  <AnswerRow key={r.id} r={r} onDone={markDone} />
                ))}
              </ul>
            </Section>
          </div>
        )}

        <Section title={t(`${T}trend.title`)} hint={pro ? t(`${T}trend.description`) : `${t(`${T}trend.description`)} ${t(`${T}trend.tip`)}`} testId="fb-trend" aside={<span className="text-[12.5px] text-ink-3">{t(`${T}trend.months`, { n: stats.months.length })}</span>}>
          {stats.months.every((m) => m.average === null) ? (
            <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">{t(`${T}trend.empty`)}</p>
          ) : (
            <TrendChart
              data={trend}
              series={[{ key: 'avg', label: t(`${T}trend.average`), color: 'var(--chart-1)' }]}
              height={220}
              lang={lang}
              title={t(`${T}trend.title`)}
              description={t(`${T}trend.description`)}
              formatValue={stars}
              formatLabel={monthName}
              yMax={5}
              yTicks={5}
              gaps
              hideTotals
            />
          )}
        </Section>

        {detailsOn ? (
          <>
            {!pro && (
              <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[13px] leading-snug text-ink-2" data-testid="fb-details-note">
                {t('patientEngine.details.restricted', { count: engine.used })}
              </p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <Section title={t(`${T}byVisit.title`)} hint={t(`${T}byVisit.hint`)} testId="fb-by-visit">
                {detailStats.byVisit.length === 0 ? (
                  <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">{t(`${T}byVisit.none`)}</p>
                ) : (
                  <>
                    <BarChart items={asBars(detailStats.byVisit, visitLabel)} title={t(`${T}byVisit.title`)} lang={lang} max={5} format={stars} color="var(--chart-1)" />
                    {worst && (
                      <p className="m-0 mt-3 rounded-xl bg-warn-soft px-3 py-2.5 text-[13px] font-medium text-warn" data-testid="fb-worst-visit">
                        {t(`${T}byVisit.worst`, { n: worst.key, avg: worst.average.toFixed(1) })}
                      </p>
                    )}
                  </>
                )}
              </Section>
              <Section title={t(`${T}response.title`)} hint={t(`${T}response.hint`)} testId="fb-response">
                {detailStats.response.rate === null ? (
                  <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">{t(`${T}response.none`)}</p>
                ) : (
                  <>
                    <p className="m-0 text-[24px] font-bold leading-none tabular-nums text-ink" data-testid="fb-response-rate">
                      {t(`${T}response.rate`, { rate: `${Math.round(detailStats.response.rate * 100)}%` })}
                    </p>
                    <p className="m-0 mt-1 text-[13px] text-ink-3" data-testid="fb-response-line">
                      {t(`${T}response.line`, { answered: detailStats.response.answered, asked: detailStats.response.asked })}
                    </p>
                    <div className="mt-3 h-2.5 rounded-full bg-surface-3" role="img" aria-label={`${Math.round(detailStats.response.rate * 100)}%`}>
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(detailStats.response.rate * 100)}%` }} />
                    </div>
                  </>
                )}
              </Section>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Section title={t(`${T}bySpecialty.title`)} hint={t(`${T}bySpecialty.hint`)} testId="fb-by-specialty">
                <BarChart items={asBars(detailStats.bySpecialty, (g) => specialtyName(g.key))} title={t(`${T}bySpecialty.title`)} lang={lang} max={5} format={stars} color="var(--chart-2)" />
              </Section>
              <Section title={t(`${T}byCaseType.title`)} hint={t(`${T}byCaseType.hint`)} testId="fb-by-casetype">
                <BarChart items={asBars(detailStats.byCaseType.slice(0, 8), (g) => g.key.slice(g.key.indexOf('|') + 1))} title={t(`${T}byCaseType.title`)} lang={lang} max={5} format={stars} color="var(--chart-2)" />
              </Section>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Section title={t(`${T}warnings.title`)} hint={t(`${T}warnings.hint`)} testId="fb-warnings" aside={detailStats.warnings.open > 0 ? <button type="button" onClick={showAlerts} className="inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline">{t(`${T}warnings.seeOpen`)}</button> : undefined}>
                {detailStats.warnings.total === 0 ? (
                  <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-2">{t(`${T}warnings.none`)}</p>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[14px] text-ink-2">
                    <li className="flex items-center gap-2 font-bold text-ink" data-testid="fb-warnings-total">
                      <BellRing className="size-4 text-warn" aria-hidden />
                      {t(`${T}warnings.total`, { count: detailStats.warnings.total })}
                    </li>
                    <li data-testid="fb-warnings-open">{t(`${T}warnings.open`, { count: detailStats.warnings.open })}</li>
                    <li data-testid="fb-warnings-handled">{t(`${T}warnings.handled`, { count: detailStats.warnings.handled })}</li>
                    {detailStats.warnings.medianHours !== null && <li data-testid="fb-warnings-median">{t(`${T}warnings.median`, { time: hours(detailStats.warnings.medianHours, t) })}</li>}
                    {detailStats.warnings.handled > 0 && <li data-testid="fb-warnings-day">{t(`${T}warnings.withinDay`, { count: detailStats.warnings.withinDay })}</li>}
                  </ul>
                )}
              </Section>
              <ReviewTaps />
            </div>
          </>
        ) : (
          <LockedPreview startFree={engine.left > 0 ? engine.free : null} />
        )}
        {detailsOn && !pro && <EngineLockCard testId="fb-lock" />}

        <Notes ratings={stats.ratings} candidates={candidates} cases={cases ?? []} setPick={setPick} pending={pending} />

        <p className="m-0 text-[12.5px] leading-snug text-ink-3" data-testid="fb-window">
          {t(`${T}window`)}
        </p>
      </div>
    );
  }

  const pickedCase = pick ? (cases ?? []).find((c) => c.id === pick.caseId) : undefined;
  const page = mine?.page ?? null;
  return (
    <div className="px-4 py-5 sm:px-6" data-testid="feedback-page">
      <PageHeader title={t(`${T}title`)} subtitle={t(`${T}subtitle`)} actions={headerActions} />
      <FeedbackChips className="mt-4" />
      {(cases ?? []).length > 0 && <BadgeProgress className="mt-3 max-w-xl" />}
      {body}
      <PickDialog
        open={pick !== null}
        onOpenChange={(o) => !o && setPick(null)}
        candidate={pick}
        patient={pickedCase?.patient ?? null}
        month={pick ? monthLabel(monthOf(pick.at, userTimeZone()), lang) : ''}
        busy={pending}
        onConfirm={async (text) => {
          if (!pick || !page) return;
          setPending(true);
          try {
            await setComments([...page.testimonials.map(toInput), { sourceId: pick.sourceId, text, month: monthOf(pick.at, userTimeZone()) }], useAnswers.getState().rows, page.rating);
            toast(t(`${T}notes.saved`), { tone: 'ok' });
            setPick(null);
          } catch {
            toast(online ? t(`${T}notes.failed`) : t(`${T}notes.offline`), { tone: 'error' });
          } finally {
            setPending(false);
          }
        }}
      />
    </div>
  );
}

