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
import { openTopupCheckout, useCheckout } from '@/features/billing/checkoutStore';
import { formatDate } from '@/features/billing/logic';
import { useNewCase } from '@/features/cases/newCase';
import { InviteChip } from '@/features/referral/InviteChip';
import { HeroAction, SourceBar } from './SourceBar';
import { RewardsBox, hasRewards } from './RewardsBox';
import { SmartLineRow } from './SmartLineRow';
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

/** "Good afternoon, Dr. Yousef"; just the greeting when no name is set. */
export function greetingFor(greet: string, doctor: string, ar: boolean): string {
  const g = greetParts(greet, doctor, ar);
  return g.name ? `${g.greet}${g.sep} ${g.name}` : g.greet;
}

/**
 * "Your cases": the one welcoming navy box that says how many cases the dentist can still make and where they come from.
 * On Home (`variant="home"`) the top carries the greeting and the dentist's name (the page's h1), a small "12 cases ready" line,
 * the invite chip and, from 768px up, New case; then ONE smart line (a single nudge); then the bars (one per source, in the
 * order the app spends them) and the rewards box (level, streak, medals, new gifts), side by side from 768px up.
 * On a phone the top is: logo mark + small greeting + the sync and bell cluster; the name as a bold line that wraps (never cut
 * off; with no name the greeting itself is that line); the total with the invite chip. On the Plans page (`variant="plans"`) there is
 * no greeting and no smart line: the top is just the big total. Works from the licence card on this device (no network call of its
 * own), so it is right offline too.
 * `work` is the page's own list of cases (see `workFromCases`): `null` while it loads, `undefined` when the page does not tell.
 */
export function CasesHero({
  variant,
  onSeePlans,
  work,
}: {
  variant: CasesHeroVariant;
  /** Where "See plans" goes; defaults to the Plans page. */
  onSeePlans?: () => void;
  /** The dentist's own cases on this device, for the smart line (Home only). */
  work?: HeroWork | null;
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
  const act = (action: BarAction, _bar?: Bar) => {
    if (action === 'recharge') return openTopupCheckout();
    if (action === 'plans') return seePlans();
    // Renew: the checkout for the same plan when its prices are loaded, else the plans themselves.
    const plans = useBilling.getState().plans;
    if (standing?.kind === 'plan' && standing.planCode && standing.billing && plans?.plans.some((p) => p.code === standing.planCode)) {
      return useCheckout.getState().open({ kind: 'plan', planCode: standing.planCode, billing: standing.billing });
    }
    return seePlans();
  };

  const total = model ? (model.total === 'unlimited' ? t('hero.totalUnlimited') : t('hero.total', { count: model.total })) : null;
  const rewards = !!model && hasRewards(model, gifts);

  return (
    <section
      aria-labelledby={home ? titleId : undefined}
      aria-label={home ? undefined : t('hero.label')}
      aria-busy={state === 'loading' || undefined}
      data-variant={variant}
      data-compact={phone ? '' : undefined}
      className={cx('cases-hero relative overflow-hidden rounded-[var(--radius)] bg-grad-hero text-white shadow-sm', phone ? 'px-3 py-2.5' : 'p-4 sm:p-5')}
    >
      {home && phone ? (
        // Phone, three short rows: [logo mark, small greeting, sync + bell]; the dentist's name as the bold headline (it wraps, it is
        // never cut off); [the small total, the invite chip]. No New case button here: the bottom bar's own one is under the thumb.
        <div data-testid="hero-top" className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5">
          <BrandLogo variant="mark" tone="onDark" className="!h-6 w-auto shrink-0" />
          {g.name ? (
            <>
              {/* The h1 below carries the greeting for assistive technology, so the small line is only decoration. */}
              <p aria-hidden className="min-w-0 truncate text-[12.5px] font-medium leading-tight">
                {g.greet}
                {g.sep}
              </p>
              <PhoneStatus tone="onDark" />
              <h1 id={titleId} dir="auto" className="col-span-3 min-w-0 max-w-full justify-self-start break-words text-[20px] font-bold leading-tight">
                <span className="sr-only" dir={ar ? 'rtl' : 'ltr'}>
                  {g.greet}
                  {g.sep}{' '}
                </span>
                {g.name}
              </h1>
            </>
          ) : (
            <>
              {/* No name: the greeting is the headline and, like the name above, has a row of its own. Beside the sync and bell
                  cluster it would be squeezed whenever the sync pill shows words ("12 waiting", "Backup issue", Arabic), and the
                  invite chip below would sit right under the cluster. */}
              <PhoneStatus tone="onDark" className="col-start-3" />
              <h1 id={titleId} dir="auto" className="col-span-3 min-w-0 max-w-full justify-self-start break-words text-[20px] font-bold leading-tight">
                {g.greet}
              </h1>
            </>
          )}
          <div className="col-span-2 min-w-0">
            <TotalLine text={total} size="small" compact />
          </div>
          <InviteChip mini className="justify-self-end" />
        </div>
      ) : home ? (
        // Tablet and desktop: the greeting with the name is the bold headline, the total a smaller line beside it (under it when
        // the name is long), then the invite chip and New case. The rail already carries sync and the bell.
        <div data-testid="hero-top" className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <BrandLogo variant="mark" tone="onDark" className="h-9 w-auto shrink-0 sm:h-10" />
          <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-baseline gap-x-4 gap-y-0.5">
            <h1 id={titleId} dir="auto" className="min-w-0 break-words text-[22px] font-bold leading-tight tracking-[-0.01em] sm:text-[24px]">
              {greetingFor(greet, doctor, ar)}
            </h1>
            <TotalLine text={total} size="small" />
          </div>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <div className="min-w-0 shrink">
              <InviteChip compact={narrow} />
            </div>
            <button
              type="button"
              onClick={showNew}
              className={cx(
                'inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-3 text-[14.5px] font-bold text-rail shadow-sm sm:flex-none sm:px-5 sm:text-[15px]',
                'transition-[background-color,transform] duration-150 hover:bg-white/90 active:translate-y-px',
              )}
            >
              <Plus className="size-[18px]" aria-hidden />
              {t('nav.newCase')}
            </button>
          </div>
        </div>
      ) : (
        <TotalLine text={total} size="headline" />
      )}

      {state === 'ready' && model ? (
        <>
          {home && (
            <div className={phone ? 'mt-1.5' : 'mt-3'}>
              <SmartLineRow compact={phone} model={model} work={work} newMedal={lineMedal} notesLoaded={notesLoaded} />
            </div>
          )}
          {model.notices.length > 0 && (
            <div className={cx('flex flex-col gap-2', phone ? 'mt-2.5' : 'mt-3')}>
              {model.notices.map((n) => (
                <Notice key={n.kind} compact={phone} notice={n} online={online} onRecharge={() => act('recharge')} onPlans={seePlans} />
              ))}
            </div>
          )}
          <div className={cx(phone ? 'mt-2 grid gap-1.5' : home ? 'mt-3 grid gap-4' : 'mt-4 grid gap-4', rewards && 'md:grid-cols-[1.2fr_1fr] md:items-start')} data-testid="hero-body">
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

/**
 * "12 cases ready to use". It is announced politely when it changes (an export, a recharge). `headline` is the big number of the
 * Plans page; `small` is the quiet line under the dentist's name on Home (`compact`: the phone's 13px).
 */
function TotalLine({ text, size, compact = false }: { text: string | null; size: 'headline' | 'small'; compact?: boolean }) {
  const small = size === 'small';
  return (
    <p
      aria-live="polite"
      dir="auto"
      data-testid="hero-total"
      data-size={size}
      className={cx('tnum leading-tight', small ? cx('font-semibold', compact ? 'text-[13px]' : 'text-[14px]') : 'text-[22px] font-bold tracking-[-0.02em] sm:text-[24px]')}
    >
      {text ?? <span className={cx('inline-block max-w-full animate-pulse rounded-lg bg-white/15 align-middle motion-reduce:animate-none', small ? 'h-4 w-36' : 'h-6 w-48')} />}
    </p>
  );
}

function Notice({ notice, online, compact, onRecharge, onPlans }: { notice: HeroModel['notices'][number]; online: boolean; compact: boolean; onRecharge: () => void; onPlans: () => void }) {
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
          {t('hero.seePlans')}
        </HeroAction>
      </span>
    </div>
  );
}
