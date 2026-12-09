import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronRight, MessageSquareHeart, TriangleAlert } from 'lucide-react';
import { db } from '@/storage/db';
import { Card } from '@/ui/primitives';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { Sparkline } from '@/features/share/LinkInsights';
import { refreshAnswers, useAnswers } from '@/features/patientPage/retention/answers';
import { EngineMeter, useEngineLoaded } from '@/features/patientPage/retention/engineUi';
import { Stars } from '@/features/patientPage/retention/RatingParts';
import { alertsOf, ratingsOf, summarize } from '@/features/patientPage/retention/ratings';
import { monthSeries } from '@/features/feedback/stats';
import { usePortfolioRatingSync } from '@/features/feedback/portfolioFeedback';
import { readDiagnoseProto } from '@/app/diagnoseProto';

/**
 * "Patient feedback" on Home: ONE slim row. The patients' average (stars, number, how many ratings), a tiny line of the last 6 months, a warm chip when somebody needs a look (the early warning comes first) and where the
 * dentist stands with the free cases of the patient engine ("Free: 2 of 3 cases", or the Pro mark). The whole row opens the Patient feedback page: no notes and no reading on Home. Everything is worked out ON THIS DEVICE
 * from the opened answers (our server cannot read them).
 */

const T = 'patientEngine.row.';

export function PatientFeedbackRow() {
  const { t } = useTranslation();
  const features = useGlobalFeatures();
  const rows = useAnswers((s) => s.rows);
  // The dentist's cases that have a live patient page: the row is only for them.
  const cases = useLiveQuery(() => db.cases.filter((c) => !!c.patientPage && !c.deletedAt).toArray(), [], null);
  // While "Show my patient rating" is on, the public rating follows the answers (quietly, whichever page the dentist opens first).
  usePortfolioRatingSync();
  useEngineLoaded();
  const on = features.patientPage !== false;
  useEffect(() => {
    if (on) refreshAnswers(60_000);
  }, [on]);

  const ratings = useMemo(() => ratingsOf(rows), [rows]);
  const summary = useMemo(() => summarize(ratings, Date.now()), [ratings]);
  const alerts = useMemo(() => alertsOf(rows).length, [rows]);
  const line = useMemo(() => monthSeries(ratings, Date.now(), 6).map((m) => m.average).filter((a): a is number => a !== null), [ratings]);

  if (!on || cases === null || cases.length === 0) return null;

  const count = summary.count;
  // PROTOTYPE (new design, owner 2026-11-28 "not worth the space"): not on Home at all; the menu counts the waiting answers beside Patient feedback.
  // The row stays mounted so the public rating keeps following the answers (usePortfolioRatingSync above).
  if (readDiagnoseProto()) return null;
  return (
    <Card as="section" aria-label={t(`${T}title`)} className="relative overflow-hidden p-0 transition-colors duration-150 hover:border-line-strong" data-testid="patient-feedback-row">
      <Link to="/feedback" data-testid="feedback-row-link" className="flex flex-col gap-2 p-4 outline-none transition-colors duration-150 hover:bg-surface-2/60 focus-visible:ring-[3px] focus-visible:ring-accent/30 sm:px-5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[16px] font-bold leading-tight text-ink">
            <MessageSquareHeart className="size-5 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0">{t(`${T}title`)}</span>
          </span>
          {alerts > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[12.5px] font-semibold text-warn" data-testid="feedback-row-alert">
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
              {t(`${T}needsLook`, { count: alerts })}
            </span>
          ) : ratings.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-soft px-2.5 py-1 text-[12.5px] font-semibold text-ok" data-testid="feedback-row-ok">
              <Check className="size-3.5 shrink-0" aria-hidden />
              {t(`${T}allWell`)}
            </span>
          ) : null}
          <ChevronRight className="ms-auto size-5 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
        </span>

        <span className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {summary.average !== null ? (
            <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1" data-testid="feedback-row-average">
              <Stars value={summary.average} size="size-5" />
              <span className="text-[20px] font-bold leading-none tabular-nums text-ink">{summary.average.toFixed(1)}</span>
              <span className="text-[13px] text-ink-3">{t(`${T}from`, { count })}</span>
            </span>
          ) : (
            <span className="min-w-0 text-[13.5px] text-ink-3" data-testid="feedback-row-empty">
              {t(`${T}empty`)} · {t(`${T}emptyHint`)}
            </span>
          )}
          {line.length >= 2 && (
            <span className="ms-auto shrink-0" data-testid="feedback-row-spark">
              <Sparkline days={line} label={t(`${T}trend`)} />
            </span>
          )}
        </span>

        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <EngineMeter testId="feedback-row-meter" />
        </span>
      </Link>
    </Card>
  );
}
