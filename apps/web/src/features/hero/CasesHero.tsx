import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { PhoneStatus } from '@/app/PhoneStatus';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { useSettings } from '@/app/stores';
import { useBilling } from '@/features/billing/store';
import { openAddCases } from '@/features/billing/checkoutStore';
import { useNewCase } from '@/features/cases/newCase';
import { InviteChip } from '@/features/referral/InviteChip';
import { BalanceRow } from './BalanceRow';
import { HeroAction } from './HeroAction';
import { RewardsBox, hasRewards } from './RewardsBox';
import { SmartLineRow } from './SmartLineRow';
import { SHOW_SMART_LINE } from './smartLine';
import { useCasesHero } from './useCasesHero';
import { useRewards } from './useRewards';
import { useLevelUp } from './LevelUpMoment';
import { useLatchedMedal } from './useSmartLine';
import type { HeroModel, Notice as ModelNotice } from './heroModel';
import type { HeroWork } from './heroWork';

export type CasesHeroVariant = 'home' | 'plans';

/** The notices the box itself draws: the queued next plan is left to the pop-up. */
type BoxNotice = Exclude<ModelNotice, { kind: 'nextPlan' }>;

const SEEN_KEY = 'hero.seenTotal';
type Seen = number | 'u';

const readSeen = (): Seen | null => {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return raw ? (JSON.parse(raw) as Seen) : null;
  } catch {
    return null;
  }
};
const writeSeen = (seen: Seen) => {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    /* the pulse is a nicety; it works without a place to remember */
  }
};

/**
 * True for a moment (once) when the case balance changed since this tab last saw it (an export just used a case, a recharge added some),
 * and when a new gift is on show (`giftPulse`).
 */
function usePulse(model: HeroModel | null, giftPulse: boolean): boolean {
  const [pulse, setPulse] = useState(false);
  const seen = useRef<Seen | null | undefined>(undefined);
  const total: Seen | null = model ? (model.total === 'unlimited' ? 'u' : model.total) : null;
  useEffect(() => {
    if (total === null) return;
    if (seen.current === undefined) seen.current = readSeen();
    const before = seen.current;
    seen.current = total;
    writeSeen(total);
    if (before === null || before === total) return;
    setPulse(true);
    const id = window.setTimeout(() => setPulse(false), 1200);
    return () => window.clearTimeout(id);
  }, [total]);

  // A new gift arrived: the balance pulses once too (only when the gift first shows).
  const gifted = useRef(false);
  useEffect(() => {
    if (!giftPulse) {
      gifted.current = false;
      return;
    }
    if (gifted.current) return;
    gifted.current = true;
    setPulse(true);
    const id = window.setTimeout(() => setPulse(false), 1200);
    return () => window.clearTimeout(id);
  }, [giftPulse]);
  return pulse;
}

/**
 * A greeting taken apart: "Good afternoon", the comma that follows it (the Arabic one in Arabic) and the dentist's name with the
 * "Dr." added (null when no name is set). A "Dr." or "د." the dentist typed is not doubled.
 */
export function greetParts(greet: string, doctor: string, ar: boolean): { greet: string; sep: string; name: string | null } {
  const bare = doctor.trim().replace(/^(dr\.\s*|dr\s+|د\.\s*)/i, '');
  const sep = ar ? '،' : ',';
  if (!bare) return { greet, sep, name: null };
  return { greet, sep, name: `${/[؀-ۿ]/.test(bare) ? 'د.' : 'Dr.'} ${bare}` };
}

/**
 * "Your cases": the one welcoming navy box that says how many cases the dentist can still make.
 * On Home (`variant="home"`) the dentist's name is the page's h1 (bold, it wraps and is never cut off; with no name set the
 * greeting itself is the h1). From 768px up the top is ONE row: logo mark, name, invite chip, New case. On a phone it is two: logo
 * mark, name and the sync and bell cluster; then, right under the name, the white New case button with the invite chip beside it.
 * The greeting ("Good morning,") is not drawn; it stays in the page for screen readers (a visually hidden prefix inside the h1). The
 * smart line (one nudge under the top) is switched off, see `SHOW_SMART_LINE`. Then ONE balance row (the big number, a button that opens the "Your case balance" pop-up, and the "+ Add cases" pill; see
 * `BalanceRow`) and the rewards box (level, streak,
 * medals, new gifts), side by side from 768px up. On the Plans page (`variant="plans"`) there is no greeting and no smart line: the top
 * is the balance row. Works from the licence card on this device (no network call of its own), so it is right offline too.
 * `onSeePlans` is where a free-trial dentist with several plans to compare lands from "Add cases" (the Plans page itself scrolls to them).
 * `work` is the page's own list of cases (see `workFromCases`): `null` while it loads, `undefined` when the page does not tell.
 * It only feeds the smart line, so while that is hidden nothing reads it.
 */
export function CasesHero({
  variant,
  onSeePlans,
  work,
  smartLine = SHOW_SMART_LINE,
}: {
  variant: CasesHeroVariant;
  /** Where "Add cases" sends a free-trial dentist who has several plans to compare; defaults to the Plans page. */
  onSeePlans?: () => void;
  /** The dentist's own cases on this device, for the smart line (Home only). */
  work?: HeroWork | null;
  /** Show the smart line (Home only). Off unless `SHOW_SMART_LINE` is switched on; a test can force it on to cover the line itself. */
  smartLine?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const doctor = useSettings((s) => s.doctor);
  const showNew = useNewCase((s) => s.show);
  // Phones (below the md breakpoint, where the bottom bar with its own New case button is shown and the rail is not) get the
  // radically compact form. The same query as the shell's, so the sync and bell cluster is always where the rail is not.
  const phone = useMediaQuery(PHONE_QUERY);
  const narrow = useMediaQuery('(max-width: 1023px)');
  // Phones narrower than this have no room for the short invite wording beside the New case button.
  const tight = useMediaQuery('(max-width: 399px)');
  const { state, model } = useCasesHero();
  const { gifts, acknowledgeGifts, shineMedal, loaded: notesLoaded } = useRewards(model?.badges ?? null);
  // The smart line keeps a new medal for as long as this page is open (the rewards box lets it go after a few seconds).
  const lineMedal = useLatchedMedal(shineMedal);
  const celebrations = !!model && model.badges !== null;
  // The level-up moment (a higher level than the one last shown on this device); with celebrations off it is only noted, never shown.
  const reachedLevel = useLevelUp(model?.level ?? null);
  const levelUp = celebrations ? reachedLevel : null;
  const gotIt = () => {
    acknowledgeGifts();
    levelUp?.dismiss();
  };
  const pulse = usePulse(model, gifts.total > 0 && celebrations);
  const titleId = useId();
  const home = variant === 'home';
  const hour = new Date().getHours();
  const greet = t(hour < 12 ? 'dashboard.greeting_morning' : hour < 18 ? 'dashboard.greeting_afternoon' : 'dashboard.greeting_evening');
  const g = greetParts(greet, doctor, ar);

  // "Add cases": the chooser (Plan or Wallet) right here; it never leaves the page by itself.
  const addCases = () => openAddCases(onSeePlans ? { goToPlans: onSeePlans } : {});
  const rewards = !!model && hasRewards(model, gifts);
  // The queued next plan ("Next: Monthly starts 30 October") is not a line of the box: the "Your case balance" pop-up says it.
  const notices = model ? model.notices.filter((n): n is BoxNotice => n.kind !== 'nextPlan') : [];

  // The dentist's name is the page's h1; with no name the greeting itself is, so the box is never headless.
  const title = (
    <h1
      id={titleId}
      dir="auto"
      className={cx('min-w-0 max-w-full flex-auto break-words font-bold leading-tight', phone ? 'text-[20px]' : 'text-[22px] tracking-[-0.01em] sm:text-[24px]')}
    >
      {g.name ? (
        <>
          {/* What is announced is the greeting and the name; what is seen is the name. */}
          <span className="sr-only" dir={ar ? 'rtl' : 'ltr'}>
            {g.greet}
            {g.sep}{' '}
          </span>
          {g.name}
        </>
      ) : (
        g.greet
      )}
    </h1>
  );

  return (
    <section
      aria-labelledby={home ? titleId : undefined}
      aria-label={home ? undefined : t('hero.label')}
      aria-busy={state === 'loading' || undefined}
      data-variant={variant}
      data-compact={phone ? '' : undefined}
      className={cx('cases-hero relative overflow-hidden rounded-[var(--radius)] bg-grad-hero text-white shadow-sm', phone ? 'px-3 py-2.5' : 'p-4 sm:p-5')}
    >
      {home &&
        // Phone: row 1 is [full logo] ......... (sync) (bell); row 2 is the dentist's name under the logo (it wraps); row 3 is the
        // white New case button (the rest of the width) with the invite chip beside it at the end (the button takes the whole row when
        // invites are off). Tablet and desktop: row 1 is [full logo] ......... [invite chip] [New case] (the rail already carries sync
        // and the bell); row 2 is the name under the logo. The name always wraps rather than being cut off. The logo is decoration here
        // (the shell already says the product's name), so it is hidden from screen readers: no second brand announcement.
        (phone ? (
          <div data-testid="hero-top">
            <div className="flex items-center gap-x-2">
              <span aria-hidden="true" data-testid="hero-logo" className="shrink-0">
                <BrandLogo variant="full" tone="onDark" className="!h-8 w-auto max-w-none" />
              </span>
              <PhoneStatus tone="onDark" className="ms-auto -me-2.5" />
            </div>
            {/* 12px under row 1: the 44px touch boxes of the sync icon and the bell reach about 10px below it. */}
            <div data-testid="hero-name" className="mt-3 min-w-0">
              {title}
            </div>
            <div data-testid="hero-actions" className="mt-2.5 flex items-center gap-2">
              <NewCaseButton onClick={showNew} label={t('nav.newCase')} className="min-w-0 flex-1 px-3 font-semibold" />
              {/* Beside the button, 44px high so the two read as one row; on the narrowest phones the shortest wording ("Invite +2"). */}
              <InviteChip compact={!tight} mini={tight} className="!min-h-11 shrink-0 after:!hidden" />
            </div>
          </div>
        ) : (
          <div data-testid="hero-top">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span aria-hidden="true" data-testid="hero-logo" className="shrink-0">
                <BrandLogo variant="full" tone="onDark" className="!h-12 w-auto max-w-none" />
              </span>
              <div className="ms-auto flex shrink-0 items-center gap-x-3">
                <InviteChip compact={narrow} className="shrink-0" />
                <NewCaseButton onClick={showNew} label={t('nav.newCase')} className="shrink-0 px-3 font-bold sm:px-5 sm:text-[15px]" />
              </div>
            </div>
            <div data-testid="hero-name" className="mt-2 min-w-0">
              {title}
            </div>
          </div>
        ))}

      {state === 'ready' && model ? (
        <>
          {home && smartLine && (
            <div className={phone ? 'mt-1.5' : 'mt-3'}>
              <SmartLineRow compact={phone} model={model} work={work} newMedal={lineMedal} notesLoaded={notesLoaded} />
            </div>
          )}
          {notices.length > 0 && (
            <div className={cx('flex flex-col gap-2', home && 'mt-3')}>
              {notices.map((n) => (
                <Notice key={n.kind} compact={phone} notice={n} onAdd={addCases} />
              ))}
            </div>
          )}
          <div
            className={cx(
              'grid',
              phone ? 'gap-3' : 'gap-4',
              // Under something (the name, the smart line, a notice) the body has a gap; alone at the top (the Plans page) it has none.
              (home || notices.length > 0) && (phone ? (home && !smartLine && notices.length === 0 ? 'mt-3' : 'mt-2') : 'mt-3'),
              rewards && 'md:grid-cols-[1.2fr_1fr] md:items-center',
            )}
            data-testid="hero-body"
          >
            <BalanceRow model={model} compact={phone} pulse={pulse} onAdd={addCases} {...(onSeePlans ? { onSeePlans } : {})} />
            {rewards && <RewardsBox compact={phone} model={model} gifts={gifts} glow={celebrations} shineMedal={shineMedal} levelUp={levelUp} onGotIt={gotIt} {...(phone || !home ? {} : { onNewCase: showNew })} />}
          </div>
        </>
      ) : state === 'error' ? (
        <div role="alert" className="mt-3 flex flex-col items-start gap-3">
          <p className="text-[14px] font-medium">{t('hero.loadFailed')}</p>
          <HeroAction onClick={() => void useBilling.getState().loadSubscription()}>
            <RefreshCw className="me-1.5 size-3.5" aria-hidden />
            {t('common.retry')}
          </HeroAction>
        </div>
      ) : (
        <div className={cx('grid animate-pulse gap-3 motion-reduce:animate-none md:grid-cols-[1.2fr_1fr]', home && 'mt-4')} role="status" aria-label={t('hero.loading')}>
          <div className="grid gap-2">
            <div className="h-4 w-28 rounded bg-white/15" />
            <div className="h-8 w-44 rounded-lg bg-white/15" />
          </div>
          <div className="hidden h-24 rounded-xl bg-white/10 md:block" />
        </div>
      )}
    </section>
  );
}

/** The white New case button of the box (it opens the same dialog as the bottom bar's and the rail's). */
function NewCaseButton({ onClick, label, className }: { onClick: () => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white text-[14.5px] text-rail shadow-sm',
        'transition-[background-color,transform] duration-150 hover:bg-white/90 active:translate-y-px',
        className,
      )}
    >
      <Plus className="size-[18px]" aria-hidden />
      {label}
    </button>
  );
}

function Notice({ notice, compact, onAdd }: { notice: BoxNotice; compact: boolean; onAdd: () => void }) {
  const { t } = useTranslation();
  const box = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg bg-rail/45 px-3 py-2 text-[13px] font-medium ring-1 ring-white/20';
  if (notice.kind === 'negative') {
    return (
      <p role="alert" className={box}>
        <span className="flex items-start gap-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('hero.negative')}
        </span>
      </p>
    );
  }
  return (
    <div role="status" className={box} title={compact ? t('hero.nothingNextHint') : undefined}>
      <span className="flex min-w-0 items-start gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <span className="block font-bold">{t('hero.nothingNext')}</span>
          {!compact && <span className="block font-normal">{t('hero.nothingNextHint')}</span>}
        </span>
      </span>
      {/* One quiet button: the chooser (Plan or Wallet) decides what happens next. */}
      <HeroAction testId="notice-add" onClick={onAdd}>
        {t('addCases.cta')}
      </HeroAction>
    </div>
  );
}
