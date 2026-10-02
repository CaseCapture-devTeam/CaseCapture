import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { BrandLogo } from '@/ui/BrandLogo';
import { useMediaQuery } from '@/lib/hooks';
import { useSession } from '@/features/auth/session';
import { useSettings } from '@/app/stores';
import { useBilling } from '@/features/billing/store';
import { openTopupCheckout, useCheckout } from '@/features/billing/checkoutStore';
import { formatDate } from '@/features/billing/logic';
import { useNewCase } from '@/features/cases/newCase';
import { InviteChip } from '@/features/referral/InviteChip';
import { HeroAction, SourceBar } from './SourceBar';
import { RewardsBox, hasRewards } from './RewardsBox';
import { useCasesHero } from './useCasesHero';
import { useRewards } from './useRewards';
import type { Bar, BarAction, BarId, HeroModel } from './heroModel';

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

/** "Good afternoon, Dr. Yousef" (the "Dr." is added for the dentist); just the greeting when no name is set. */
export function greetingFor(greet: string, doctor: string, ar: boolean): string {
  const bare = doctor.trim().replace(/^(dr\.\s*|dr\s+|د\.\s*)/i, '');
  if (!bare) return greet;
  const title = /[؀-ۿ]/.test(bare) ? 'د.' : 'Dr.';
  return `${greet}${ar ? '،' : ','} ${title} ${bare}`;
}

/**
 * "Your cases": the one welcoming navy box that says how many cases the dentist can still make and where they come from.
 * Compact: a top line (logo mark, greeting, the big total, the invite chip and New case), then two columns from 768px up:
 * the bars (one per source, in the order the app spends them) and the rewards box (level, streak, medals, new gifts).
 * On Home (`variant="home"`) the top line carries the greeting (the page's h1); on the Plans page (`variant="plans"`) it is just
 * the total. Works from the licence card on this device (no network call of its own), so it is right offline too.
 */
export function CasesHero({ variant, onSeePlans }: { variant: CasesHeroVariant; /** Where "See plans" goes; defaults to the Plans page. */ onSeePlans?: () => void }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const nav = useNavigate();
  const online = useSession((s) => s.online);
  const doctor = useSettings((s) => s.doctor);
  const showNew = useNewCase((s) => s.show);
  const phone = useMediaQuery('(max-width: 1023px)');
  const { state, model, standing } = useCasesHero();
  const { gifts, acknowledgeGifts, shineMedal } = useRewards(model?.badges ?? null);
  const celebrations = !!model && model.badges !== null;
  const pulse = usePulse(model, gifts.total > 0 && celebrations);
  const titleId = useId();
  const home = variant === 'home';
  const hour = new Date().getHours();
  const greet = t(hour < 12 ? 'dashboard.greeting_morning' : hour < 18 ? 'dashboard.greeting_afternoon' : 'dashboard.greeting_evening');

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
      className="cases-hero relative overflow-hidden rounded-[var(--radius)] bg-grad-hero p-4 text-white shadow-sm sm:p-5"
    >
      {home ? (
        <div data-testid="hero-top" className="flex flex-wrap items-center gap-x-3 gap-y-3">
          <BrandLogo variant="mark" tone="onDark" className="h-9 w-auto shrink-0 sm:h-10" />
          <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-baseline gap-x-3">
            <h1 id={titleId} className="text-[13.5px] font-medium leading-snug sm:text-[14px]">
              {greetingFor(greet, doctor, ar)}
            </h1>
            <TotalLine text={total} />
          </div>
          <div className="flex w-full items-center gap-1.5 sm:w-auto sm:gap-2">
            <div className="min-w-0 shrink">
              <InviteChip compact={phone} />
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
        <TotalLine text={total} />
      )}

      {state === 'ready' && model ? (
        <>
          {model.notices.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              {model.notices.map((n) => (
                <Notice key={n.kind} notice={n} online={online} onRecharge={() => act('recharge')} onPlans={seePlans} />
              ))}
            </div>
          )}
          <div className={cx('mt-4 grid gap-4', rewards && 'md:grid-cols-[1.2fr_1fr] md:items-start')} data-testid="hero-body">
            <div className="flex min-w-0 flex-col gap-3" data-testid="hero-bars">
              {model.bars.map((bar, i) => (
                <SourceBar key={bar.id} bar={bar} index={i} pulse={pulse.has(bar.id)} offline={!online} onAction={(a) => act(a)} />
              ))}
            </div>
            {rewards && <RewardsBox model={model} gifts={gifts} glow={celebrations} shineMedal={shineMedal} onGotIt={acknowledgeGifts} />}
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

/** The big number: "12 cases ready to use". It is announced politely when it changes (an export, a recharge). */
function TotalLine({ text }: { text: string | null }) {
  return (
    <p aria-live="polite" dir="auto" className="text-[20px] font-bold leading-tight tracking-[-0.02em] tnum sm:text-[24px]">
      {text ?? <span className="inline-block h-6 w-48 max-w-full animate-pulse rounded-lg bg-white/15 align-middle motion-reduce:animate-none" />}
    </p>
  );
}

function Notice({ notice, online, onRecharge, onPlans }: { notice: HeroModel['notices'][number]; online: boolean; onRecharge: () => void; onPlans: () => void }) {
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
    <div role="status" className={box}>
      <span className="flex min-w-0 items-start gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <span className="block font-bold">{t('hero.nothingNext')}</span>
          <span className="block font-normal">{t('hero.nothingNextHint')}</span>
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
