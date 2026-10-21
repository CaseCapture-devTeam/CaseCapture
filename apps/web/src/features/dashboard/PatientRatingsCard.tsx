import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, MessageSquareQuote, Star, TrendingDown, TrendingUp, Minus, TriangleAlert } from 'lucide-react';
import type { PatientReviewSummaryDto } from '@casecapture/shared';
import { db } from '@/storage/db';
import { Button, Card } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { UpgradeLink } from '@/features/share/ShareLimitUi';
import { fetchReviewSummary } from '@/features/patientPage/retention/api';
import { refreshAnswers, useAnswers, type AnswerView } from '@/features/patientPage/retention/answers';
import { isProDentist } from '@/features/patientPage/retention/context';
import { finishedThisMonth } from '@/features/patientPage/retention/finishedCount';
import { AnswerRow } from '@/features/patientPage/retention/PatientAnswers';
import { Stars } from '@/features/patientPage/retention/RatingParts';
import { alertsOf, monthStart, ratingsOf, summarize } from '@/features/patientPage/retention/ratings';
import { usePortfolioRatingSync } from '@/features/feedback/portfolioFeedback';

/**
 * "Patient ratings" on Home: how your patients rated each visit (private stars, asked after every visit), an EARLY WARNING for the ones who need a look (a low rating, some pain, a call request), and how many patients
 * opened a review invitation this month. The stars and notes are worked out ON THIS DEVICE from the opened answers (our server cannot read them); only the review counts come from the server (they are counts of taps,
 * Pro only). The private ratings never decide who is invited to review you publicly: every patient who finishes is, whatever they rated.
 */

const T = 'patientRetention.ratings.';
const ALERTS_SHOWN = 3;

function Trend({ trend }: { trend: 'up' | 'down' | 'same' | null }) {
  const { t } = useTranslation();
  const Icon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-2" data-testid="ratings-trend" data-trend={trend ?? 'none'}>
      <Icon className="size-4" aria-hidden />
      {t(`${T}trend.${trend ?? 'none'}`)}
    </span>
  );
}

/** "Review invitations opened · this month: Google N · Facebook M" for Pro; a locked teaser with the missed count and Upgrade for everyone else. */
function ReviewInvitations({ pro, missed }: { pro: boolean; missed: number }) {
  const { t } = useTranslation();
  const [data, setData] = useState<PatientReviewSummaryDto | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!pro) return;
    let live = true;
    fetchReviewSummary(monthStart(Date.now())).then(
      (d) => live && (setData(d), setFailed(false)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [pro]);

  if (!pro || (data && !data.pro)) {
    return (
      <div className="rounded-xl bg-surface-2 p-3" data-testid="ratings-reviews-locked">
        <p className="flex items-center gap-2 text-[13.5px] font-bold text-ink">
          {t(`${T}reviews.lockedTitle`)}
          <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-bold text-warn">{t('patientRetention.settings.proBadge')}</span>
        </p>
        <p className="mt-1 text-[13px] leading-snug text-ink-2" data-testid="ratings-missed">
          {missed > 0 ? t('patientRetention.settings.missed', { count: missed }) : t('patientRetention.settings.missed_zero')}
        </p>
        <UpgradeLink className="mt-1.5 inline-flex min-h-11 items-center text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline" testId="ratings-upgrade">
          {t('patientRetention.settings.upgrade')}
        </UpgradeLink>
      </div>
    );
  }
  return (
    <div className="rounded-xl bg-surface-2 p-3" data-testid="ratings-reviews">
      <p className="text-[13.5px] font-bold text-ink">
        {t(`${T}reviews.title`)} <span className="font-normal text-ink-3">· {t(`${T}reviews.month`)}</span>
      </p>
      {data ? (
        <p className="mt-1 text-[15px] font-semibold tabular-nums text-ink" data-testid="ratings-reviews-line">
          {t(`${T}reviews.line`, { google: data.google, facebook: data.facebook })}
        </p>
      ) : (
        <p className="mt-1 text-[13px] text-ink-3" role={failed ? 'alert' : 'status'}>
          {failed ? t(`${T}reviews.failed`) : t(`${T}reviews.loading`)}
        </p>
      )}
      <p className="mt-1 text-[12.5px] leading-snug text-ink-3">{t(`${T}reviews.hint`)}</p>
    </div>
  );
}

export function PatientRatingsCard() {
  const { t } = useTranslation();
  const features = useGlobalFeatures();
  const rows = useAnswers((s) => s.rows);
  const status = useAnswers((s) => s.status);
  const setHandled = useAnswers((s) => s.setHandled);
  // The dentist's cases that have a live patient page: the card is only for them.
  const cases = useLiveQuery(() => db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray(), [], null);
  const hasAnyPage = (cases ?? []).length > 0;
  // While "Show my patient rating" is on, the public rating follows the answers (quietly, whichever page the dentist opens first).
  usePortfolioRatingSync();
  const on = features.patientPage !== false;
  useEffect(() => {
    if (on) refreshAnswers(60_000);
  }, [on]);

  const ratings = useMemo(() => ratingsOf(rows), [rows]);
  const summary = useMemo(() => summarize(ratings, Date.now()), [ratings]);
  const alerts: AnswerView[] = useMemo(() => alertsOf(rows), [rows]);
  const pro = isProDentist();
  const missed = useMemo(() => (pro ? 0 : finishedThisMonth(cases ?? [])), [cases, pro]);

  if (!on || cases === null || !hasAnyPage) return null;

  const done = (r: AnswerView) => {
    void setHandled(r.ids, !r.handled).then((ok) => {
      if (!ok) toast(t('patientRetention.answers.doneFailed'), { tone: 'error' });
    });
  };

  return (
    <Card as="section" aria-labelledby="ratings-title" className="p-4 sm:p-5" data-testid="patient-ratings">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="ratings-title" className="flex items-center gap-2 text-[18px] font-bold leading-tight text-ink">
          <Star className="size-5 text-accent" aria-hidden />
          {t(`${T}title`)}
        </h2>
        {alerts.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-0.5 text-[12.5px] font-semibold text-warn" data-testid="ratings-alert-count">
            <TriangleAlert className="size-3.5" aria-hidden />
            {t(`${T}alertsCount`, { n: alerts.length })}
          </span>
        )}
      </div>
      <p className="mt-1 max-w-[68ch] text-[13px] leading-snug text-ink-3">{t(`${T}helper`)}</p>
      <Link to="/feedback" className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="ratings-see-all">
        {t('feedback.seeAll')}
        <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
      </Link>

      {alerts.length > 0 && (
        <div className="mt-3 rounded-xl border border-warn/30 bg-warn-soft/40 p-1.5" data-testid="ratings-alerts">
          <p className="px-2 pt-1.5 text-[13px] font-bold text-warn">{t(`${T}alerts`)}</p>
          <p className="px-2 text-[12.5px] leading-snug text-ink-2">{t(`${T}alertsHint`)}</p>
          <ul className="divide-y divide-line">
            {alerts.slice(0, ALERTS_SHOWN).map((r) => (
              <AnswerRow key={r.id} r={r} onDone={done} />
            ))}
          </ul>
          {alerts.length > ALERTS_SHOWN && (
            <Link to="/cases" className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[13px] font-semibold text-accent-text underline-offset-2 hover:underline">
              {t(`${T}openCases`)}
              <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
            </Link>
          )}
        </div>
      )}

      {summary.count === 0 && ratings.length === 0 ? (
        status === 'error' && rows.length === 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-3" role="alert">
            <p className="min-w-0 flex-1 text-[13.5px] text-ink-2">{t(`${T}error`)}</p>
            <Button size="sm" onClick={() => refreshAnswers()}>
              {t(`${T}retry`)}
            </Button>
          </div>
        ) : status === 'loading' || status === 'idle' ? (
          <p role="status" className="mt-3 text-[13.5px] text-ink-3">
            {t(`${T}loading`)}
          </p>
        ) : (
          <p className="mt-3 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] font-medium text-ink-2" data-testid="ratings-empty">
            {t(`${T}empty`)}
          </p>
        )
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-surface-2 p-3" data-testid="ratings-average">
            <p className="text-[12.5px] font-semibold text-ink-2">{t(`${T}average`)}</p>
            {summary.average !== null ? (
              <>
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <Stars value={summary.average} size="size-5" />
                  <span className="text-[22px] font-bold tabular-nums leading-none text-ink" data-testid="ratings-average-value">
                    {t(`${T}outOf`, { avg: summary.average.toFixed(1) })}
                  </span>
                </p>
                <p className="mt-1 text-[12.5px] text-ink-3">{t(`${T}based`, { count: summary.count })}</p>
              </>
            ) : (
              <p className="mt-1 text-[13px] text-ink-3">{t(`${T}noneThisMonth`)}</p>
            )}
          </div>
          <div className="rounded-xl bg-surface-2 p-3" data-testid="ratings-months">
            <p className="text-[12.5px] font-semibold text-ink-2">
              {t(`${T}thisMonth`)} · {t(`${T}lastMonth`)}
            </p>
            <p className="mt-1 text-[13.5px] text-ink" data-testid="ratings-this-month">
              {t(`${T}thisMonth`)}: {summary.thisMonth.average !== null ? t(`${T}monthLine`, { avg: summary.thisMonth.average.toFixed(1), count: summary.thisMonth.count }) : t(`${T}noneThisMonth`)}
            </p>
            <p className="text-[13.5px] text-ink-2" data-testid="ratings-last-month">
              {t(`${T}lastMonth`)}: {summary.lastMonth.average !== null ? t(`${T}monthLine`, { avg: summary.lastMonth.average.toFixed(1), count: summary.lastMonth.count }) : t(`${T}noneThisMonth`)}
            </p>
            <div className="mt-1.5">
              <Trend trend={summary.trend} />
            </div>
          </div>
        </div>
      )}

      {summary.notes.length > 0 && (
        <div className="mt-3" data-testid="ratings-notes">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-2">
            <MessageSquareQuote className="size-4" aria-hidden />
            {t(`${T}notes`)}
          </p>
          <ul className="mt-1.5 flex flex-col gap-2">
            {summary.notes.map((n) => (
              <li key={n.id} className="flex flex-wrap items-baseline gap-x-2 text-[13.5px] leading-snug text-ink">
                <Stars value={n.stars} />
                <span dir="auto" className="min-w-0">
                  {t(`${T}noteFrom`, { note: n.note })}
                </span>
                {n.patient && <span className="text-[12.5px] text-ink-3">{n.patient}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        <ReviewInvitations pro={pro} missed={missed} />
      </div>
    </Card>
  );
}
