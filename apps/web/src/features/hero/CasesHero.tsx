import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { PhoneStatus } from '@/app/PhoneStatus';
import { PHONE_QUERY, useMediaQuery } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { useBilling } from '@/features/billing/store';
import { openPlansOrRenew, openRenewCheckout, openTopupCheckout } from '@/features/billing/checkoutStore';
import { formatDate } from '@/features/billing/logic';
import { useNewCase } from '@/features/cases/newCase';
import { InviteChip } from '@/features/referral/InviteChip';
import { HeroAction, SourceBar } from './SourceBar';
import { RewardsBox, hasRewards } from './RewardsBox';
import { SmartLineRow } from './SmartLineRow';
import { SHOW_SMART_LINE } from './smartLine';
import { useCasesHero } from './useCasesHero';
import { useRewards } from './useRewards';
import { useLatchedMedal } from './useSmartLine';
import type { Bar, BarAction, BarId, HeroModel } from './heroModel';
import type { HeroWork } from './heroWork';

export type CasesHeroVariant = 'home' | 'plans';

const SEEN_KEY = 'hero.seen';
type Seen = Partial<Record<BarId, number | null>>;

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
 * The bars that pulse once: those whose number changed since this tab last saw them (an export just used one), and the credits
 * bar when a new gift is on show (`giftPulse`).
 */
function usePulse(model: HeroModel | null, giftPulse: boolean): ReadonlySet<BarId> {
  const [pulse, setPulse] = useState<ReadonlySet<BarId>>(() => new Set());
  const seen = useRef<Seen | null | undefined>(undefined);
  const signature = model ? model.bars.map((b) => `${b.id}:${b.left ?? 'u'}`).join('|') : '';
  useEffect(() => {
    if (!model) return;
    if (seen.current === undefined) seen.current = readSeen();
    const before = seen.current;
    const now: Seen = {};
    for (const b of model.bars) now[b.id] = b.left;
    seen.current = now;
    writeSeen(now);
    const changed = before ? model.bars.filter((b) => b.id in before && before[b.id] !== b.left).map((b) => b.id) : [];
    if (!changed.length) return;
    setPulse(new Set(changed));
    const id = window.setTimeout(() => setPulse(new Set()), 1200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature is the model's numbers
  }, [signature]);

  // A new gift arrived: the credits bar pulses once too (only when the gift first shows).
  const gifted = useRef(false);
  useEffect(() => {
    if (!giftPulse) {
      gifted.current = false;
      return;
    }
    if (gifted.current) return;
    gifted.current = true;
    setPulse((p) => new Set([...p, 'credits']));
    const id = window.setTimeout(() => setPulse(new Set()), 1200);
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
 * "Your cases": the one welcoming navy box that says how many cases the dentist can still make and where they come from.
 * On Home (`variant="home"`) the dentist's name is the page's h1 (bold, it wraps and is never cut off; with no name set the
 * greeting itself is the h1). From 768px up the top is ONE row: logo mark, name, invite chip, New case. On a phone it is two: logo
 * mark, name and the sync and bell cluster; then, right under the name, the white New case button with the invite chip beside it.
 * The greeting ("Good morning,") and the total ("12 cases ready to use") are no longer drawn; they stay in the page for screen
 * readers (a visually hidden prefix inside the h1, and a visually hidden polite live region). The smart line
 * (one nudge under the top) is switched off, see `SHOW_SMART_LINE`. Then the bars (one per source, in the order the app spends
 * them) and the rewards box (level, streak, medals, new gifts), side by side from 768px up. On the Plans page
 * (`variant="plans"`) there is no greeting and no smart line: the top is just the big total. Works from the licence card on this
 * device (no network call of its own), so it is right offline too.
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
  /** Where "See plans" goes; defaults to the Plans page. */
  onSeePlans?: () => void;
  /** The dentist's own cases on this device, for the smart line (Home only). */
  work?: HeroWork | null;
  /** Show the smart line (Home only). Off unless `SHOW_SMART_LINE` is switched on; a test can force it on to cover the line itself. */
  smartLine?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const nav = useNavigate();
  const online = useSession((s) => s.online);
  const doctor = useSettings((s) => s.doctor);
  const showNew = useNewCase((s) => s.show);
  // Phones (below the md breakpoint, where the bottom bar with its own New case button is shown and the rail is not) get the
  // radically compact form. The same query as the shell's, so the sync and bell cluster is always where the rail is not.
  const phone = useMediaQuery(PHONE_QUERY);
  const narrow = useMediaQuery('(max-width: 1023px)');
  // Phones narrower than this have no room for the short invite wording beside the New case button.
  const tight = useMediaQuery('(max-width: 399px)');
  const { state, model, standing } = useCasesHero();
  const { gifts, acknowledgeGifts, shineMedal, loaded: notesLoaded } = useRewards(model?.badges ?? null);
  // The smart line keeps a new medal for as long as this page is open (the rewards box lets it go after a few seconds).
  const lineMedal = useLatchedMedal(shineMedal);
  const celebrations = !!model && model.badges !== null;
  const pulse = usePulse(model, gifts.total > 0 && celebrations);
  const titleId = useId();
  const home = variant === 'home';
  const hour = new Date().getHours();
  const greet = t(hour < 12 ? 'dashboard.greeting_morning' : hour < 18 ? 'dashboard.greeting_afternoon' : 'dashboard.greeting_evening');
  const g = greetParts(greet, doctor, ar);

  const seePlans = () => (onSeePlans ? onSeePlans() : nav('/subscription#plans'));
  const onPlan = standing?.kind === 'plan';
  // "See plans": a dentist on a plan renews right here; a free-trial dentist gets the same pop-up ("Choose your plan") when exactly one plan is on
  // offer, else the Plans page. The Plans page itself already shows the plans, so there it just scrolls to them.
  const choosePlan = () => {
    if (onPlan) return openRenewCheckout();
    if (onSeePlans) return seePlans();
    void openPlansOrRenew(false, seePlans);
  };
  const act = (action: BarAction, _bar?: Bar) => {
    if (action === 'recharge') return openTopupCheckout();
    if (action === 'plans') return choosePlan();
    // Renew: the "how long?" pop-up right here (it loads the prices itself); it never leaves the page.
    return openRenewCheckout();
  };

  const total = model ? (model.total === 'unlimited' ? t('hero.totalUnlimited') : t('hero.total', { count: model.total })) : null;
  const rewards = !!model && hasRewards(model, gifts);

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
  // Said to screen readers, not drawn: the count changes when a case is exported or a plan renewed.
  const totalForReaders = <TotalLine text={total} size="hidden" />;

  return (
    <section
      aria-labelledby={home ? titleId : undefined}
      aria-label={home ? undefined : t('hero.label')}
      aria-busy={state === 'loading' || undefined}
      data-variant={variant}
      data-compact={phone ? '' : undefined}
      className={cx('cases-hero relative overflow-hidden rounded-[var(--radius)] bg-grad-hero text-white shadow-sm', phone ? 'px-3 py-2.5' : 'p-4 sm:p-5')}
    >
      {home ? (
        // Phone: row 1 is [full logo] ......... (sync) (bell); row 2 is the dentist's name under the logo (it wraps); row 3 is the
        // white New case button (the rest of the width) with the invite chip beside it at the end (the button takes the whole row when
        // invites are off). Tablet and desktop: row 1 is [full logo] ......... [invite chip] [New case] (the rail already carries sync
        // and the bell); row 2 is the name under the logo. The name always wraps rather than being cut off. The logo is decoration here
        // (the shell already says the product's name), so it is hidden from screen readers: no second brand announcement.
        phone ? (
          <div data-testid="hero-top">
            <div className="flex items-center gap-x-2">
              <span aria-hidden="true" data-testid="hero-logo" className="shrink-0">
                <BrandLogo variant="full" tone="onDark" className="!h-6 w-auto max-w-none" />
              </span>
              <PhoneStatus tone="onDark" className="ms-auto -me-2.5" />
            </div>
            {/* 12px under row 1: the 44px touch boxes of the sync icon and the bell reach about 10px below it. */}
            <div data-testid="hero-name" className="mt-3 min-w-0">
              {title}
              {totalForReaders}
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
                <BrandLogo variant="full" tone="onDark" className="!h-9 w-auto max-w-none sm:!h-10" />
              </span>
              <div className="ms-auto flex shrink-0 items-center gap-x-3">
                <InviteChip compact={narrow} className="shrink-0" />
                <NewCaseButton onClick={showNew} label={t('nav.newCase')} className="shrink-0 px-3 font-bold sm:px-5 sm:text-[15px]" />
              </div>
            </div>
            <div data-testid="hero-name" className="mt-2 min-w-0">
              {title}
              {totalForReaders}
            </div>
          </div>
        )
      ) : (
        <TotalLine text={total} size="headline" />
      )}

      {state === 'ready' && model ? (
        <>
          {home && smartLine && (
            <div className={phone ? 'mt-1.5' : 'mt-3'}>
              <SmartLineRow compact={phone} model={model} work={work} newMedal={lineMedal} notesLoaded={notesLoaded} />
            </div>
          )}
          {model.notices.length > 0 && (
            <div className={cx('flex flex-col gap-2', phone && !home ? 'mt-2.5' : 'mt-3')}>
              {model.notices.map((n) => (
                <Notice key={n.kind} compact={phone} notice={n} online={online} onRecharge={() => act('recharge')} onPlans={choosePlan} renew={onPlan} />
              ))}
            </div>
          )}
          <div className={cx(phone ? (home && !smartLine && model.notices.length === 0 ? 'mt-3' : 'mt-2') + ' grid gap-1.5' : home ? 'mt-3 grid gap-4' : 'mt-4 grid gap-4', rewards && 'md:grid-cols-[1.2fr_1fr] md:items-start')} data-testid="hero-body">
            <div className={cx('flex min-w-0 flex-col', phone ? 'gap-2' : 'gap-3')} data-testid="hero-bars">
              {model.bars.map((bar, i) => (
                <SourceBar key={bar.id} compact={phone} bar={bar} index={i} pulse={pulse.has(bar.id)} offline={!online} onAction={(a) => act(a)} />
              ))}
            </div>
            {rewards && <RewardsBox compact={phone} model={model} gifts={gifts} glow={celebrations} shineMedal={shineMedal} onGotIt={acknowledgeGifts} />}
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
        <div className="mt-4 grid animate-pulse gap-3 motion-reduce:animate-none md:grid-cols-[1.2fr_1fr]" role="status" aria-label={t('hero.loading')}>
          <div className="grid gap-3">
            {[0, 1].map((i) => (
              <div key={i} className="h-10 rounded-lg bg-white/15" />
            ))}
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

/**
 * "12 cases ready to use". It is announced politely when it changes (an export, a recharge). `headline` is the big number of the
 * Plans page; `hidden` is Home's: not drawn (visually hidden) but still there for screen readers, with the same test id.
 */
function TotalLine({ text, size }: { text: string | null; size: 'headline' | 'hidden' }) {
  const hidden = size === 'hidden';
  return (
    <p
      aria-live="polite"
      dir="auto"
      data-testid="hero-total"
      data-size={size}
      className={cx('tnum leading-tight', hidden ? 'sr-only' : 'text-[22px] font-bold tracking-[-0.02em] sm:text-[24px]')}
    >
      {text ?? (hidden ? null : <span className="inline-block h-6 w-48 max-w-full animate-pulse rounded-lg bg-white/15 align-middle motion-reduce:animate-none" />)}
    </p>
  );
}

function Notice({ notice, online, compact, onRecharge, onPlans, renew }: { notice: HeroModel['notices'][number]; online: boolean; compact: boolean; onRecharge: () => void; onPlans: () => void; renew: boolean }) {
  const { t, i18n } = useTranslation();
  const box = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg bg-rail/45 px-3 py-2 text-[13px] font-medium ring-1 ring-white/20';
  if (notice.kind === 'nextPlan') {
    return (
      <p className={box}>
        <span className="flex items-center gap-2">
          <CalendarClock className="size-4 shrink-0" aria-hidden />
          {t('hero.nextPlan', { name: notice.name, date: formatDate(notice.startsAt, i18n.language) })}
        </span>
      </p>
    );
  }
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
      <span className="flex flex-wrap gap-2">
        {notice.recharge && (
          <HeroAction testId="notice-recharge" onClick={onRecharge} disabled={!online} title={!online ? t('hero.offline') : undefined}>
            {t('hero.recharge')}
          </HeroAction>
        )}
        <HeroAction testId="notice-plans" onClick={onPlans}>
          {/* A dentist on a plan gets the renew pop-up, so the button says what it does. */}
          {renew ? t('quota.renewPlan') : t('hero.seePlans')}
        </HeroAction>
      </span>
    </div>
  );
}
