import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { PhoneStatus } from '@/app/PhoneStatus';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { useSettings } from '@/app/stores';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { useBilling } from '@/features/billing/store';
import { openAddCases } from '@/features/billing/checkoutStore';
import { useNewCase } from '@/features/cases/newCase';
import { trackFeature } from '@/features/sync/caseEvents';
import { InviteChip } from '@/features/referral/InviteChip';
import { useInviteOffer } from '@/features/referral/useInviteOffer';
import { BalanceRow, RechargeIcon } from './BalanceRow';
import { HeroAction } from './HeroAction';
import { RewardsBox, hasRewards } from './RewardsBox';
import { SmartLineRow } from './SmartLineRow';
import { SHOW_SMART_LINE } from './smartLine';
import { useCasesHero } from './useCasesHero';
import { useRewards } from './useRewards';
import { useLevelUp } from './LevelUpMoment';
import { ShareMedalMoment } from './ShareMedal';
import { useLatchedMedal } from './useSmartLine';
import { isLowBalance, type HeroModel, type Notice as ModelNotice } from './heroModel';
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
 * On Home (`variant="home"`) the dentist's name is the page's h1 (bold, it wraps and is never cut off; on a wide screen it sits beside the logo behind a thin divider when its column is at least 34rem wide, under the logo otherwise; with no name set the
 * greeting itself is the h1). From 768px up the box is TWO columns: on the left the logo, the name, the notices and the loyalty card;
 * on the right ONE action column with no box of its own (a thin line on its inline-start side parts it from the left): three groups of the
 * same width, spread from the top edge of the loyalty card to its bottom edge: the white New case button, the balance (label and number)
 * and the way to get more cases (Recharge and Invite; see `BalanceRow`). The right column lines up with the loyalty CARD (the box's grid has
 * one row per part of the left column, and the column sits in the card's row); the logo and the name above it have nothing beside them.
 * With no loyalty card the groups sit together at the top, level with the logo. On the Plans page the same two
 * columns without the greeting and without New case (the two groups sit in the middle of the card's height). On a phone it is the compact form: logo
 * mark, name and the sync and bell cluster; then, right under the name, ONE 2 x 2 grid of equal cells: [New case (white)] [Invite (gold)] over [the balance as plain centred text] [Recharge (outline)].
 * The greeting ("Good morning,") is not drawn; it stays in the page for screen readers (a visually hidden prefix inside the h1). The
 * smart line (one nudge under the top) is switched off, see `SHOW_SMART_LINE`. On a phone the second grid row is the balance (the number, a button that opens the "Your case balance" pop-up) and the "Recharge" outline button (see
 * `BalanceRow`), then the rewards box (level, streak, medals, new gifts) as a slim accordion. On the Plans page (`variant="plans"`) there is no greeting and no smart line: the top
 * is the balance. Works from the licence card on this device (no network call of its own), so it is right offline too.
 * `onSeePlans` is where a free-trial dentist with several plans to compare lands from "Recharge" (the Plans page itself scrolls to them).
 * `work` is the page's own list of cases (see `workFromCases`): `null` while it loads, `undefined` when the page does not tell.
 * It only feeds the smart line, so while that is hidden nothing reads it.
 */
export function CasesHero({
  variant,
  onSeePlans,
  work,
  smartLine = SHOW_SMART_LINE,
  showRewards = true,
}: {
  variant: CasesHeroVariant;
  /** Where "Recharge" sends a free-trial dentist who has several plans to compare; defaults to the Plans page. */
  onSeePlans?: () => void;
  /** The dentist's own cases on this device, for the smart line (Home only). */
  work?: HeroWork | null;
  /** Show the smart line (Home only). Off unless `SHOW_SMART_LINE` is switched on; a test can force it on to cover the line itself. */
  smartLine?: boolean;
  /** PROTOTYPE (Plans look b): the rewards progress lives on Home only. */
  showRewards?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const doctor = useSettings((s) => s.doctor);
  const showNew = useNewCase((s) => s.show);
  // Phones (below the md breakpoint, where the bottom bar with its own New case button is shown and the rail is not) get the
  // radically compact form. The same query as the shell's, so the sync and bell cluster is always where the rail is not.
  const phone = useMediaQuery(PHONE_QUERY);
  // Phones narrower than this have no room for the short invite wording beside the New case button.
  const tight = useMediaQuery('(max-width: 399px)');
  const { state, model } = useCasesHero();
  // The invite on offer (null while it loads and when the owner has invites off): the wide action column carries the Invite button.
  const offer = useInviteOffer();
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

  // "Recharge": the chooser (Plan or Wallet) right here; it never leaves the page by itself.
  // Every Recharge button of the box and the "nothing next" notice share this one handler, so each tap is counted once, here (anonymously).
  const addCases = () => {
    void trackFeature('recharge_tap');
    openAddCases(onSeePlans ? { goToPlans: onSeePlans } : {});
  };
  // A low balance: the Recharge button glows, so the Invite chip beside it stays gold but calm (never two glowing buttons).
  const rechargeGlows = !!model && isLowBalance(model);
  const rewards = showRewards && !!model && hasRewards(model, gifts);
  // The queued next plan ("Next: Monthly starts 30 October") is not a line of the box: the "Your case balance" pop-up says it.
  // New design (owner 2026-12-01, "Recharge twice"): an empty balance already shows the gold "None left" badge beside the gold Recharge button,
  // so the "Nothing covers your next export" line (with a second Recharge) is not drawn; the negative-balance warning stays.
  const proto = readDiagnoseProto() !== null;
  const notices = model ? model.notices.filter((n): n is BoxNotice => n.kind !== 'nextPlan' && !(proto && n.kind === 'nothingNext')) : [];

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

  const ready = state === 'ready' && !!model;
  const sectionProps = {
    'aria-labelledby': home ? titleId : undefined,
    'aria-label': home ? undefined : t('hero.label'),
    'aria-busy': state === 'loading' || undefined,
    'data-variant': variant,
    'data-compact': phone ? '' : undefined,
  } as const;
  const boxClass = 'cases-hero relative overflow-hidden rounded-[var(--radius)] bg-grad-hero text-white shadow-sm';

  const smartLineRow = ready && home && smartLine && model ? <SmartLineRow compact={phone} model={model} work={work} newMedal={lineMedal} notesLoaded={notesLoaded} /> : null;
  const noticeList =
    ready && notices.length > 0 ? (
      <div className="flex flex-col gap-2" data-testid="hero-notices">
        {notices.map((n) => (
          <Notice key={n.kind} compact={phone} notice={n} onAdd={addCases} />
        ))}
      </div>
    ) : null;
  const errorBox = (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p className="text-[14px] font-medium">{t('hero.loadFailed')}</p>
      <HeroAction onClick={() => void useBilling.getState().loadSubscription()}>
        <RefreshCw className="me-1.5 size-3.5" aria-hidden />
        {t('common.retry')}
      </HeroAction>
    </div>
  );

  // ------------------------------------------------------------------ 768px and wider: two columns
  if (!phone) {
    const rewardsBox = ready && model && rewards;
    const between =
      smartLineRow || noticeList ? (
        <>
          {smartLineRow}
          {noticeList}
        </>
      ) : null;
    const loading = state === 'loading';
    // The left column, one grid row per part, top to bottom: [logo + name] (Home), [smart line + notices], and the part the right column
    // lines up with: the loyalty card, or the loading skeleton (which stands where the card will be), or the error message.
    // Every part is placed on an explicit row, so nothing below depends on how the browser auto-places items.
    const liner = !!rewardsBox || loading || state === 'error';
    let rows = 0;
    const topRow = home ? ++rows : 0;
    const betweenRow = between ? ++rows : 0;
    const linerRow = liner ? ++rows : 0;
    // Something on the left? A greeting (Home), a notice, the loyalty card, the loading skeleton or the error. Nothing on the left of the
    // Plans page (no notice, no rewards): the action column is alone and keeps the width of its column, without the hairline.
    const hasMain = rows > 0;
    const hasSide = home || state !== 'error';
    const twoCols = hasMain && hasSide;
    // The action column's three ways to stand:
    //  spread  - the loyalty card (or its skeleton) is there on Home: starts level with the card's top, ends level with its bottom, the three
    //            groups (New case, balance, get more cases) spread evenly between;
    //  centre  - the same on the Plans page (no New case): the two groups sit in the middle of the card's height;
    //  compact - no loyalty card to line up with: the groups sit together at the top, level with the logo, over the whole height of the left column.
    const mode = rewardsBox || loading ? (home ? 'spread' : 'centre') : 'compact';
    const sideRows = mode === 'compact' ? { start: 1, span: Math.max(rows, 1) } : { start: linerRow, span: 1 };
    const place = (start: number, span = 1) => ({ gridRow: `${start} / span ${span}` });
    const left = twoCols ? 'col-start-1' : '';
    return (
      <section {...sectionProps} className={cx(boxClass, 'p-4 sm:p-5')}>
        <div
          data-testid="hero-wide"
          className={cx('grid gap-x-4 gap-y-3', twoCols ? 'md:grid-cols-[minmax(0,1fr)_17.5rem] xl:grid-cols-[minmax(0,1fr)_19rem]' : 'md:max-w-[19rem]')}
        >
          {hasMain && (
            // `contents`: the parts below are rows of the box's own grid, so the right column can line up with the card.
            <div data-testid="hero-main" className="contents">
              {home && (
                // The logo is decoration here (the shell already says the product's name), so it is hidden from screen readers: no second
                // brand announcement. The name is the page's h1. `hero-top` is a CONTAINER (it measures its own column, not the screen): from
                // 34rem (544px) the row is [logo | thin divider | name], the name centred on the logo; narrower (a tablet's slim column, or
                // any column too tight) the name drops UNDER the logo and the divider is not drawn, so the name is never cut off. 34rem =
                // the logo (about 173px at 48px high) + the divider and its two 16px gaps (33px) + about 340px for the name, roughly 25
                // characters at 24px bold: a typical "Dr. First Last" fits on one line. A longer name wraps inside its own area.
                // Beside the logo's row the right column is empty (it starts lower, level with the loyalty card), so the row takes the WHOLE
                // width of the box: the name then fits beside the logo on a tablet held upright too. Only in `compact` mode, where the right
                // column starts at the top, does it keep to the left column.
                <div data-testid="hero-top" className={cx(twoCols && mode !== 'compact' ? 'col-span-full' : left, '@container min-w-0')} style={place(topRow)}>
                  <div data-testid="hero-top-row" className="flex flex-col items-start @[34rem]:flex-row @[34rem]:items-center">
                    <span aria-hidden="true" data-testid="hero-logo" className="inline-flex shrink-0">
                      <BrandLogo variant="full" tone="onDark" className="!h-12 w-auto max-w-none" />
                    </span>
                    <span aria-hidden="true" data-testid="hero-divider" className="mx-4 hidden h-7 w-px shrink-0 bg-white/30 @[34rem]:block" />
                    <div data-testid="hero-name" className="mt-2 min-w-0 @[34rem]:mt-0 @[34rem]:flex-1">
                      {title}
                    </div>
                  </div>
                </div>
              )}
              {between && (
                <div data-testid="hero-between" className={cx(left, 'flex min-w-0 flex-col gap-3')} style={place(betweenRow)}>
                  {between}
                </div>
              )}
              {rewardsBox && (
                <RewardsBox
                  compact={false}
                  model={model}
                  gifts={gifts}
                  glow={celebrations}
                  shineMedal={shineMedal}
                  levelUp={levelUp}
                  onGotIt={gotIt}
                  moment={home ? <ShareMedalMoment shares={model.shares} className="mb-3" /> : undefined}
                  className={left}
                  style={place(linerRow)}
                />
              )}
              {state === 'error' && (
                <div className={cx(left, 'min-w-0')} style={place(linerRow)}>
                  {errorBox}
                </div>
              )}
              {loading && (
                <div role="status" aria-label={t('hero.loading')} className={cx(left, 'flex min-w-0 animate-pulse flex-col gap-2 motion-reduce:animate-none')} style={place(linerRow)}>
                  <div className="h-4 w-28 rounded bg-white/15" />
                  <div className="min-h-24 flex-1 rounded-xl bg-white/10" />
                </div>
              )}
            </div>
          )}
          {hasSide && (
            // ONE action column, NO box around it: only a thin line on its inline-start side parts it from the left column. Every group has the
            // same width (the column's), so their edges line up. See `mode` above for how it stands against the loyalty card.
            <div
              data-testid="hero-side"
              data-mode={mode}
              className={cx(
                'flex min-w-0 flex-col gap-4',
                twoCols && 'col-start-2 border-s border-white/20 ps-4',
                mode === 'spread' && 'justify-between',
                mode === 'centre' && 'justify-center',
                mode === 'compact' && 'justify-start',
              )}
              style={twoCols ? place(sideRows.start, sideRows.span) : undefined}
            >
              {/* New case needs no licence, so it is real even while the numbers load; the two groups under it are skeletons of the same size. */}
              {home && <NewCaseButton onClick={showNew} label={t('nav.newCase')} className="min-h-12 w-full px-4 text-[15px] font-bold" />}
              {loading ? (
                <>
                  <div data-testid="hero-skeleton" aria-hidden="true" className="h-16 w-36 max-w-full animate-pulse self-center rounded-xl bg-white/10 motion-reduce:animate-none" />
                  <div data-testid="hero-skeleton" aria-hidden="true" className="h-[4.75rem] w-full animate-pulse rounded-xl bg-white/10 motion-reduce:animate-none" />
                </>
              ) : (
                ready && model && <BalanceRow model={model} compact={false} wide pulse={pulse} offer={offer} onAdd={addCases} {...(onSeePlans ? { onSeePlans } : {})} />
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  // ------------------------------------------------------------------ a phone: the compact form
  return (
    <section {...sectionProps} className={cx(boxClass, 'px-3 py-2.5')}>
      {home && (
        // Row 1 is [full logo] ......... (sync) (bell); row 2 is the dentist's name under the logo (it wraps). The name always wraps
        // rather than being cut off. The logo is decoration here (the shell already says the product's name), so it is hidden from
        // screen readers: no second brand announcement. The buttons are the grid below.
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
        </div>
      )}

      <div data-testid="hero-body" className={cx('grid gap-3', home && 'mt-2.5')}>
        {/* ONE grid of two EQUAL columns, every cell 46px high (it grows only when a long word wraps), its left and right edges level with the
            name above and the loyalty row below. Home: [New case (white)] [Invite (gold)] over [the balance, plain centred text] [Recharge (outline)].
            Logical placement only, so Arabic mirrors (column 1 is on the right). New case takes both columns when invites are off; the balance
            takes both when there is nothing to add (an unlimited plan). The Plans page has only the second row. Loading and error keep the shape. */}
        <div data-testid="hero-actions" className="grid grid-cols-2 items-stretch gap-2">
          {home && <NewCaseButton onClick={showNew} label={t('nav.newCase')} className={cx('min-h-[46px] w-full min-w-0 px-3 font-semibold', !offer && 'col-span-2')} />}
          {/* The same shape and size as New case; on the narrowest phones the shortest wording ("Invite +2"). Draws nothing when invites are off. */}
          {home && <InviteChip block compact={!tight} mini={tight} calm={rechargeGlows} />}
          {ready && model ? (
            <BalanceRow model={model} compact pulse={pulse} onAdd={addCases} {...(onSeePlans ? { onSeePlans } : {})} />
          ) : state === 'error' ? (
            <div className="col-span-2 mt-1">{errorBox}</div>
          ) : (
            <>
              <div data-testid="hero-skeleton" role="status" aria-label={t('hero.loading')} className="min-h-[46px] animate-pulse rounded-xl bg-white/10 motion-reduce:animate-none" />
              <div data-testid="hero-skeleton" aria-hidden="true" className="min-h-[46px] animate-pulse rounded-xl bg-white/10 motion-reduce:animate-none" />
            </>
          )}
        </div>
        {ready && model && (
          <>
            {smartLineRow}
            {noticeList}
            {/* The sharer medal moment sits above the folded card, so it is seen even when the card is closed (Home only, never the plans page). */}
            {home && <ShareMedalMoment shares={model.shares} />}
            {rewards && <RewardsBox compact model={model} gifts={gifts} glow={celebrations} shineMedal={shineMedal} levelUp={levelUp} onGotIt={gotIt} />}
          </>
        )}
      </div>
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
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white text-[14.5px] text-rail shadow-sm',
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
        <RechargeIcon className="me-1" />
        {t('addCases.cta')}
      </HeroAction>
    </div>
  );
}
