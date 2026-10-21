import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PortfolioPageDto } from '@casecapture/shared';
import { PATIENT_ENGINE_ERROR, PORTFOLIO_RATING_MIN_COUNT, formatPortfolioRating } from '@casecapture/shared';
import { Switch } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { isApiError } from '@/features/auth/api';
import { useEngineLoaded } from '@/features/patientPage/retention/engineUi';
import { refreshAnswers, useAnswers } from '@/features/patientPage/retention/answers';
import { ratingsOf } from '@/features/patientPage/retention/ratings';
import { countableRows, patientsRated, setRatingSwitch, usePortfolioRatingSync } from './portfolioFeedback';
import { BadgeProgress } from './FeedbackHead';
import { overallRating } from './stats';

/**
 * "Show my patient rating", on the portfolio screen: one switch (off by default) that puts an overall rating ("4.8★ from 37 patients", from 5 patients on) and the comments patients allowed on the public page. The
 * rating is worked out on this device from the private ratings and sent as two numbers; nothing else from the ratings is ever public. Switching off takes both off the page at once.
 * It is part of the patient engine: Pro counts every patient; a dentist without Pro counts the cases that used the free engine, which is fewer patients than the badge needs unless the owner allows more, and then
 * the card says so and offers Pro (never a bar that cannot fill).
 */
export function PortfolioRatingCard({ page, offline }: { page: PortfolioPageDto; offline: boolean }) {
  const { t } = useTranslation();
  const rows = useAnswers((s) => s.rows);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    refreshAnswers(60_000);
  }, []);
  usePortfolioRatingSync();
  const engine = useEngineLoaded();
  const overall = useMemo(() => overallRating(ratingsOf(countableRows(rows))), [rows, engine]); // eslint-disable-line react-hooks/exhaustive-deps
  const patients = useMemo(() => patientsRated(rows), [rows, engine]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = !engine.pro && engine.free < PORTFOLIO_RATING_MIN_COUNT;
  const on = page.ratingOn === true;
  const comments = page.testimonials?.length ?? 0;

  const change = async (next: boolean) => {
    if (offline) return void toast(t('feedback.card.offline'), { tone: 'error' });
    setBusy(true);
    try {
      await setRatingSwitch(next, useAnswers.getState().rows);
      toast(next ? t('feedback.card.saved') : t('feedback.card.off'), { tone: 'ok' });
    } catch (err) {
      toast(isApiError(err) && err.code === PATIENT_ENGINE_ERROR.locked ? t('patientEngine.badge.locked', { free: engine.free, need: PORTFOLIO_RATING_MIN_COUNT }) : t('feedback.card.failed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const shown = on ? (page.rating ?? overall) : overall;
  return (
    <section className="rounded-2xl border border-line bg-surface p-4" aria-labelledby="pf-rating-title" data-testid="portfolio-rating-card">
      <h2 id="pf-rating-title" className="sr-only">
        {t('feedback.card.title')}
      </h2>
      <Switch id="pf-rating" checked={on} disabled={busy || offline || (!on && (!page.published || locked))} onChange={(v) => void change(v)} label={t('feedback.card.switch')} />
      <p className="m-0 mt-1.5 text-[13px] text-ink-3">{t('feedback.card.hint')}</p>
      <BadgeProgress className="mt-3" />
      {!page.published && !on && <p className="m-0 mt-1.5 text-[13px] text-warn">{t('feedback.card.needPublished')}</p>}
      {on && (
        <div className="mt-3 rounded-xl bg-surface-2 p-3" data-testid="portfolio-rating-preview">
          <p className="m-0 text-[12.5px] font-semibold text-ink-2">{t('feedback.card.previewTitle')}</p>
          {shown ? (
            <p className="m-0 mt-1 text-[17px] font-bold text-ink" data-testid="portfolio-rating-line">
              {t('portfolio.pubRating', { avg: formatPortfolioRating(shown.average), count: shown.count })}
            </p>
          ) : (
            <p className="m-0 mt-1 text-[13.5px] text-ink-2" data-testid="portfolio-rating-none">
              {patients > 0 ? t('feedback.card.previewNone', { count: patients }) : t('feedback.card.previewNoneZero')}
            </p>
          )}
          <p className="m-0 mt-1 text-[13px] text-ink-2" data-testid="portfolio-rating-comments">
            {comments === 0 ? t('feedback.card.commentsNone') : t('feedback.card.comments', { count: comments })}
          </p>
          <Link to="/feedback" className="mt-1 inline-flex min-h-11 items-center text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="portfolio-rating-choose">
            {t('feedback.card.choose')}
          </Link>
          <p className="m-0 mt-1 text-[12.5px] text-ink-3">{t('feedback.card.offHint')}</p>
        </div>
      )}
      {!on && (
        <Link to="/feedback" className="mt-2 inline-flex min-h-11 items-center text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline">
          {t('feedback.card.link')}
        </Link>
      )}
    </section>
  );
}
