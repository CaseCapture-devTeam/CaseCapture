import { useEffect } from 'react';
import type { PortfolioPageDto, PortfolioRating, PortfolioTestimonialInput } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { saveFeedback } from '@/features/portfolio/api';
import { usePortfolio } from '@/features/portfolio/store';
import { useAnswers, type AnswerView } from '@/features/patientPage/retention/answers';
import { engineNow } from '@/features/patientPage/retention/engine';
import { ratingsOf } from '@/features/patientPage/retention/ratings';
import { overallRating, sameRating } from './stats';
import { reconcile } from './testimonials';

/**
 * THE PUBLIC SIDE OF PATIENT FEEDBACK ("Show my patient rating"). The overall rating is worked out ON THIS DEVICE from the opened answers (our server cannot read them) and sent as two numbers; the comments patients
 * allowed travel as the plain words the dentist chose. This file keeps what the server holds in step with the answers: it never switches anything on by itself, and it never wipes a rating it could not recompute.
 */

/**
 * The answers the public rating may be worked out from. The rating on the public page is part of the patient engine: a Pro dentist's counts every patient, any other dentist's only the cases that used the free engine
 * (the server checks the same: it refuses a rating of more patients than free cases).
 */
export function countableRows(rows: readonly AnswerView[]): AnswerView[] {
  const e = engineNow();
  return e.pro ? [...rows] : rows.filter((r) => e.enrolled(r.pageId));
}

/** How many different patients (pages) have rated, among the answers the public rating may use. */
export function patientsRated(rows: readonly AnswerView[]): number {
  return new Set(ratingsOf(countableRows(rows)).map((r) => r.pageId)).size;
}

/** The rating to publish from these answers: null (fewer than 5 patients) is a real answer only when this device opened at least one rating; with none opened it says "unknown" (undefined) so a rating another device sent stays. */
export function ratingToPublish(rows: readonly AnswerView[]): PortfolioRating | null | undefined {
  const ratings = ratingsOf(countableRows(rows));
  return ratings.length === 0 ? undefined : overallRating(ratings);
}

/** Switch it on or off. On: the rating of the answers this device holds goes along. Resolves the page as the server holds it now. */
export async function setRatingSwitch(on: boolean, rows: readonly AnswerView[]): Promise<PortfolioPageDto> {
  const page = on ? await saveFeedback({ on: true, rating: ratingToPublish(rows) ?? null }) : await saveFeedback({ on: false });
  await usePortfolio.getState().refresh(true);
  return page;
}

/** Replace the whole set of comments on the public page (the rating is recomputed with it). */
export async function setComments(list: readonly PortfolioTestimonialInput[], rows: readonly AnswerView[], current: PortfolioRating | null): Promise<PortfolioPageDto> {
  const rating = ratingToPublish(rows);
  const page = await saveFeedback({ on: true, rating: rating === undefined ? current : rating, testimonials: [...list] });
  await usePortfolio.getState().refresh(true);
  return page;
}

let busy = false;
/** The change that failed last (so a server that says no is not asked again and again with the same thing). */
let failedKey = '';

/**
 * While the switch is on, keep the published rating equal to the answers: a new rating, a changed one, a comment whose patient took the tick away. Quiet (no message): the next look tries again. Mounted on Home's
 * ratings card, on the feedback page and on the portfolio screen.
 */
export function usePortfolioRatingSync(): void {
  const page = usePortfolio((s) => s.mine?.page ?? null);
  const rows = useAnswers((s) => s.rows);
  const status = useAnswers((s) => s.status);
  const online = useSession((s) => s.online);
  useEffect(() => {
    if (!page || page.ratingOn !== true || !page.published || status !== 'ready' || !online || rows.length === 0) return;
    const next = ratingToPublish(rows);
    const kept = reconcile(page.testimonials ?? [], rows);
    const ratingSame = next === undefined || sameRating(page.rating ?? null, next);
    if (ratingSame && kept === null) return;
    const key = JSON.stringify([next, kept?.map((k) => k.sourceId)]);
    if (key === failedKey) return;
    const timer = window.setTimeout(() => {
      if (busy) return;
      busy = true;
      void saveFeedback({ on: true, rating: next === undefined ? (page.rating ?? null) : next, ...(kept ? { testimonials: kept } : {}) })
        .then(() => usePortfolio.getState().refresh(true))
        .catch(() => {
          failedKey = key;
        })
        .finally(() => {
          busy = false;
        });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [page, rows, status, online]);
}
