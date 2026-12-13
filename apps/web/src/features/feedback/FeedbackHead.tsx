import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BellRing, ChevronRight, Link2, Star } from 'lucide-react';
import { PORTFOLIO_RATING_MIN_COUNT } from '@casecapture/shared';
import { useSettings } from '@/app/stores';
import { cx } from '@/ui/primitives';
import { UpgradeLink } from '@/features/share/ShareLimitUi';
import { usePortfolioStatus } from '@/features/portfolio/store';
import { useAnswers } from '@/features/patientPage/retention/answers';
import { useEngine } from '@/features/patientPage/retention/engine';
import { upgradeButtonCls } from '@/features/patientPage/retention/engineUi';
import { normalizeReminders } from '@/features/patientPage/retention/prefs';
import { patientsRated } from './portfolioFeedback';

/**
 * The head of Patient feedback: three chips that open the three places this feature is set up (Settings -> Patient reminders, the review link boxes, the Public portfolio), each wearing its state, and the
 * "Your portfolio rating badge: 2 of 5 patients" progress line (also shown on the portfolio screen, where the switch is).
 */

type Tone = 'ok' | 'off' | 'warn';
const TONE: Record<Tone, string> = { ok: 'bg-ok-soft text-ok', off: 'bg-surface-2 text-ink-3', warn: 'bg-warn-soft text-warn' };

function ChipLink({ to, icon, label, state, tone, testId }: { to: string; icon: ReactNode; label: string; state: string; tone: Tone; testId: string }) {
  return (
    <Link
      to={to}
      data-testid={testId}
      data-tone={tone}
      className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-line bg-surface py-1.5 ps-3.5 pe-2.5 text-[13.5px] font-semibold text-ink transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/30"
    >
      <span className="shrink-0 text-ink-3 [&>svg]:size-4" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">{label}</span>
      <span className={cx('shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold', TONE[tone])} data-testid={`${testId}-state`}>
        {state}
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
    </Link>
  );
}

/** "Patient reminders", "Review links" and "Portfolio rating", each opening its own place and saying how it stands. */
export function FeedbackChips({ className }: { className?: string }) {
  const { t } = useTranslation();
  const prefsRaw = useSettings((s) => s.patientReminders);
  const prefs = useMemo(() => normalizeReminders(prefsRaw), [prefsRaw]);
  const e = useEngine();
  const { mine } = usePortfolioStatus();
  const rows = useAnswers((s) => s.rows);
  const patients = useMemo(() => patientsRated(rows), [rows, e]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = mine?.page ?? null;
  const need = PORTFOLIO_RATING_MIN_COUNT;

  const reviewsLocked = !e.pro && e.free === 0;
  const hasLink = prefs.review !== '' || (prefs.reviewFb ?? '') !== '';

  let portfolioState: string;
  let portfolioTone: Tone;
  if (mine && !mine.unlock.open) {
    portfolioState = t('patientEngine.chips.portfolioClosed', { need: mine.unlock.need });
    portfolioTone = 'off';
  } else if (!e.pro && e.free < need) {
    portfolioState = t('patientEngine.chips.portfolioPro');
    portfolioTone = 'warn';
  } else if (page?.ratingOn === true) {
    portfolioState = t('patientEngine.chips.portfolioOn');
    portfolioTone = 'ok';
  } else if (patients < need) {
    portfolioState = t('patientEngine.chips.portfolioNeeds', { need });
    portfolioTone = 'warn';
  } else {
    portfolioState = t('patientEngine.chips.portfolioOff');
    portfolioTone = 'off';
  }

  return (
    <div role="group" aria-label={t('patientEngine.chips.group')} className={cx('flex flex-wrap gap-2', className)} data-testid="fb-chips">
      <ChipLink
        to="/settings/reminders"
        testId="fb-chip-reminders"
        icon={<BellRing />}
        label={t('patientEngine.chips.reminders')}
        state={prefs.on ? t('patientEngine.chips.remindersOn') : t('patientEngine.chips.remindersOff')}
        tone={prefs.on ? 'ok' : 'off'}
      />
      <ChipLink
        to="/settings/reminders#reminders-review"
        testId="fb-chip-reviews"
        icon={<Link2 />}
        label={t('patientEngine.chips.reviews')}
        state={reviewsLocked ? t('patientEngine.chips.reviewsPro') : hasLink ? t('patientEngine.chips.reviewsSet') : t('patientEngine.chips.reviewsNotSet')}
        tone={reviewsLocked ? 'warn' : hasLink ? 'ok' : 'off'}
      />
      {(!mine || mine.enabled) && <ChipLink to="/portfolio" testId="fb-chip-portfolio" icon={<Star />} label={t('patientEngine.chips.portfolio')} state={portfolioState} tone={portfolioTone} />}
    </div>
  );
}

/**
 * "Your portfolio rating badge: 2 of 5 patients have rated you": a thin bar and one line. Free cases cover only a few patients: when that is fewer than the badge needs, the line says so and offers Pro instead of a
 * bar that can never fill.
 */
export function BadgeProgress({ className, withLink = false }: { className?: string; withLink?: boolean }) {
  const { t } = useTranslation();
  const e = useEngine();
  const rows = useAnswers((s) => s.rows);
  const { mine } = usePortfolioStatus();
  const need = PORTFOLIO_RATING_MIN_COUNT;
  const patients = useMemo(() => patientsRated(rows), [rows, e]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = mine?.page ?? null;
  const locked = !e.pro && e.free < need;
  const showing = page?.ratingOn === true && !!page.rating;
  const shown = Math.min(patients, need);

  return (
    <div className={cx('flex min-w-0 flex-col gap-1.5 rounded-xl bg-surface-2 p-3', className)} data-testid="badge-progress" data-state={locked ? 'locked' : showing ? 'showing' : patients >= need ? 'ready' : 'progress'}>
      <p className="m-0 text-[12.5px] font-semibold text-ink-2">{t('patientEngine.badge.title')}</p>
      {locked ? (
        <>
          <p className="m-0 text-[13.5px] leading-snug text-ink" data-testid="badge-locked">
            {t('patientEngine.badge.locked', { free: e.free, need })}
          </p>
          <UpgradeLink className={upgradeButtonCls} testId="badge-upgrade">
            {t('patientEngine.lock.upgrade')}
          </UpgradeLink>
        </>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <span className="relative h-2 min-w-0 flex-1 rounded-full bg-surface-3" role="img" aria-label={t('patientEngine.badge.progress', { count: shown, need })}>
              <span className="absolute inset-y-0 start-0 rounded-full bg-accent" style={{ width: `${Math.round((shown / need) * 100)}%` }} />
            </span>
            <span className="shrink-0 text-[12.5px] font-bold tabular-nums text-ink">
              {shown} / {need}
            </span>
          </div>
          <p className="m-0 text-[13.5px] leading-snug text-ink" data-testid="badge-line">
            {showing ? t('patientEngine.badge.showing', { count: page!.rating!.count }) : patients >= need ? t('patientEngine.badge.ready', { count: patients }) : t('patientEngine.badge.progress', { count: shown, need })}
          </p>
        </>
      )}
      {withLink && (
        <Link to="/portfolio" className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[13.5px] font-semibold text-accent-text underline-offset-2 hover:underline" data-testid="badge-open-portfolio">
          {t('patientEngine.badge.open')}
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </Link>
      )}
    </div>
  );
}
