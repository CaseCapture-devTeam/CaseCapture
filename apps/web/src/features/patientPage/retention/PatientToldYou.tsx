import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/ui/overlays';
import { Button, cx } from '@/ui/primitives';
import { useRelativeTime } from '@/lib/hooks';
import { Sparkline } from '@/features/share/LinkInsights';
import { useSession } from '@/features/auth/session';
import { refreshAnswers, useAnswers, type AnswerView } from './answers';
import { AnswerRow } from './PatientAnswers';
import { Stars } from './RatingParts';
import { historyOf, ratingsOf } from './ratings';

/**
 * "What this patient told you": inside the case's patient-page dialog, everything this patient tapped on their page, worked out on THIS device from the locked answers (our server cannot read them): the private star
 * ratings visit by visit (with the line of how they felt), and the other answers (confirmed, another time, how they feel), each with the one-tap reply on WhatsApp. It uses the same answers store and the same rows
 * as the Cases list and the Home card, so a "Done" mark in one place shows in all of them.
 */

const T = 'patientRetention.told.';

export function PatientToldYou({ pageId }: { pageId: string }) {
  const { t } = useTranslation();
  const ago = useRelativeTime();
  const online = useSession((s) => s.online);
  const rows = useAnswers((s) => s.rows);
  const status = useAnswers((s) => s.status);
  const setHandled = useAnswers((s) => s.setHandled);
  useEffect(() => {
    refreshAnswers(30_000);
  }, [pageId]);

  const mine = useMemo(() => rows.filter((r) => r.pageId === pageId), [rows, pageId]);
  const history = useMemo(() => historyOf(ratingsOf(mine), pageId), [mine, pageId]);
  const done = (r: AnswerView) => {
    void setHandled(r.ids, !r.handled).then((ok) => {
      if (!ok) toast(t('patientRetention.answers.doneFailed'), { tone: 'error' });
    });
  };

  return (
    <section aria-labelledby="pp-told-title" className="flex flex-col gap-2.5 rounded-xl border border-line p-3" data-testid="pp-told">
      <div>
        <h3 id="pp-told-title" className="text-[14.5px] font-bold text-ink">
          {t(`${T}title`)}
        </h3>
        <p className="text-[12.5px] leading-snug text-ink-3">{t(`${T}helper`)}</p>
      </div>

      {mine.length === 0 && status === 'loading' && (
        <p role="status" className="text-[13px] text-ink-3">
          {t(`${T}loading`)}
        </p>
      )}
      {mine.length === 0 && status === 'error' && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="min-w-0 flex-1 text-[13px] text-ink-2">{online ? t(`${T}error`) : t(`${T}offline`)}</p>
          <Button size="sm" onClick={() => refreshAnswers()}>
            {t(`${T}retry`)}
          </Button>
        </div>
      )}
      {mine.length === 0 && status !== 'loading' && status !== 'error' && <p className="text-[13px] text-ink-3">{t(`${T}empty`)}</p>}

      {history.length > 0 && (
        <div data-testid="pp-told-ratings">
          <p className="text-[12.5px] font-semibold text-ink-2">{t(`${T}ratings`)}</p>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px]" data-testid="pp-told-rating" data-stars={r.stars} data-visit={r.visit ?? undefined}>
                <span className="min-w-[4.5rem] font-semibold text-ink">{r.visit !== null ? t(`${T}visit`, { n: r.visit }) : t(`${T}earlier`)}</span>
                <Stars value={r.stars} />
                <span className="text-ink-3">{ago(r.at)}</span>
                {r.sentToReview && <span className="text-ink-3">· {t(`${T}sentToGoogle`)}</span>}
              </li>
            ))}
          </ul>
          {history.length > 1 && (
            <div className="mt-2">
              <p className="text-[11.5px] text-ink-3">{t(`${T}trendLabel`)}</p>
              <Sparkline days={history.map((r) => r.stars)} label={t(`${T}trendLabel`)} />
            </div>
          )}
        </div>
      )}

      {mine.length > 0 && (
        <ul aria-label={t(`${T}others`)} className={cx('divide-y divide-line', history.length > 0 && 'border-t border-line pt-1')} data-testid="pp-told-list">
          {mine.map((r) => (
            <AnswerRow key={r.id} r={r} onDone={done} compact />
          ))}
        </ul>
      )}
    </section>
  );
}
