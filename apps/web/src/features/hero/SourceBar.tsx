import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarClock, Coins, CornerLeftUp, PackagePlus, Ticket } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatDate } from '@/features/billing/logic';
import { prefersReducedMotion } from '@/features/engagement/celebrate';
import type { Bar, BarAction } from './heroModel';

const ICONS = { plan: CalendarClock, pack: PackagePlus, trial: Ticket, credits: Coins } as const;

/** False for the first frame, then true: the bar then slides from empty to its width (instantly when motion is reduced). */
export function useGrown(): boolean {
  const [grown, setGrown] = useState(() => prefersReducedMotion());
  useEffect(() => {
    if (grown) return;
    const raf = typeof requestAnimationFrame === 'function';
    const id = raf ? requestAnimationFrame(() => setGrown(true)) : window.setTimeout(() => setGrown(true), 16);
    return () => (raf ? cancelAnimationFrame(id) : window.clearTimeout(id));
  }, [grown]);
  return grown;
}

export type HeroTone = 'glass' | 'primary' | 'solid';

/** Each tone owns ALL of its colours (text, fill, ring, hover), so `clsx` never emits two classes that fight. */
const TONES: Record<HeroTone, string> = {
  glass: 'bg-rail/45 text-white ring-1 ring-white/50 hover:bg-rail/70',
  primary: 'bg-white text-rail hover:bg-white/90',
  solid: 'bg-rail text-white hover:bg-rail-active',
};

/**
 * The look of a small pill button inside the box. It looks 28px tall, but the invisible ::after makes the touch target 44px.
 * `glass` (the default): dark glass with a white ring, readable on both ends of the gradient. `primary`: filled white, for the one
 * action the dentist most needs to take (a box has at most one). `solid`: dark navy fill, for the "Got it" on the amber gift row.
 */
export const heroPill = (tone: HeroTone = 'glass', className?: string): string =>
  cx(
    'relative inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3 text-[12.5px] font-semibold',
    "after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-['']",
    TONES[tone],
    'transition-[background-color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-60',
    className,
  );

export function HeroAction({
  children,
  onClick,
  disabled,
  title,
  ariaLabel,
  testId,
  tone = 'glass',
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  testId?: string;
  tone?: HeroTone;
}) {
  return (
    <button type="button" data-testid={testId} data-pill={tone} onClick={onClick} disabled={disabled} title={title} aria-label={ariaLabel} className={heroPill(tone)}>
      {children}
    </button>
  );
}

/** What the bar says, as words: the name, the "x of y left" value and its fuller form for screen readers. */
function useBarText(bar: Bar) {
  const { t } = useTranslation();
  const name = bar.id === 'plan' ? bar.planName || t('hero.bar.plan') : t(`hero.bar.${bar.id}`);
  const left = bar.left ?? 0;
  let value: string;
  let spoken: string;
  if (bar.unlimited) {
    value = t('hero.unlimited');
    spoken = t('hero.unlimitedAria');
  } else if (bar.showOf) {
    value = t('hero.ofLeft', { left, max: bar.max });
    spoken = t('hero.ofLeftAria', { left, max: bar.max });
  } else if (bar.unit === 'credits') {
    value = spoken = t('wallet.credits', { count: left });
  } else {
    value = spoken = t('hero.packLeft', { count: left });
  }
  return { name, value, spoken };
}

/**
 * One source of cases, in a tight form: the name and what is left on one row, a slim bar (white on the navy, amber when only
 * one is left), and ONE line under it with the explanation, the "next case uses this" tag and, when it helps, a small button.
 */
interface BarProps {
  bar: Bar;
  index: number;
  pulse: boolean;
  offline: boolean;
  onAction: (a: BarAction, bar: Bar) => void;
}

/** One source of cases. `compact` (phones) is a single-row meter; otherwise the fuller form with its info line. */
export function SourceBar({ compact = false, ...props }: BarProps & { compact?: boolean }) {
  return compact ? <CompactBar {...props} /> : <FullBar {...props} />;
}

function FullBar({ bar, index, pulse, offline, onAction }: BarProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const grown = useGrown();
  const { name, value, spoken } = useBarText(bar);
  const Icon = ICONS[bar.id];

  const parts: string[] = [];
  if (bar.endsAt) {
    const sameYear = new Date(bar.endsAt).getFullYear() === new Date().getFullYear();
    parts.push(t('hero.endsOn', { date: formatDate(bar.endsAt, lang, !sameYear) }));
  }
  if (bar.note === 'usedUp') parts.push(bar.followOn === 'credits' ? t('hero.usedUpCredits') : bar.followOn === 'pack' ? t('hero.usedUpPack') : t('hero.usedUp'));
  if (bar.note === 'trialFinished') parts.push(bar.followOn === 'credits' ? t('hero.trialFinishedCredits') : t('hero.trialFinished'));
  if (bar.note === 'neverExpire') parts.push(t('hero.neverExpire'));
  if (bar.note === 'creditsEmpty') parts.push(t('hero.creditsEmpty'));

  const actionNeedsNet = bar.action === 'renew' || bar.action === 'recharge';
  const actionLabel = bar.action === 'renew' ? t('hero.renew') : bar.action === 'recharge' ? t('hero.recharge') : t('hero.seePlans');
  const actionAria = bar.action === 'renew' ? t('hero.renewAria', { name }) : bar.action === 'recharge' ? t('hero.rechargeAria') : undefined;

  return (
    <div data-testid={`bar-${bar.id}`} data-next={bar.isNext ? '' : undefined} data-tone={bar.tone} className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-semibold">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{name}</span>
        </span>
        <span className="shrink-0 text-[14px] font-bold tnum" dir="auto">
          {value}
        </span>
      </div>

      <div
        role="progressbar"
        aria-label={`${name}: ${spoken}`}
        aria-valuemin={0}
        aria-valuemax={bar.unlimited ? 100 : (bar.max ?? 1)}
        aria-valuenow={bar.unlimited ? 100 : Math.min(bar.left ?? 0, bar.max ?? 1)}
        aria-valuetext={spoken}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-rail/60 ring-1 ring-inset ring-white/35"
      >
        <div
          data-pct={bar.pct}
          className={cx(
            'h-full origin-center rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none',
            bar.tone === 'low' ? 'bg-reward' : 'bg-white',
            pulse && 'hero-pulse',
          )}
          style={{ width: grown ? `${bar.pct}%` : '0%', transitionDelay: `${index * 60}ms` }}
        />
      </div>

      {(parts.length > 0 || bar.isNext || bar.action) && (
        <div className="mt-1 flex min-h-7 items-center justify-between gap-2">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] leading-snug sm:text-[13px]">
            {parts.length > 0 && <span>{parts.join(' · ')}</span>}
            {bar.isNext && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[12px] font-bold text-rail">
                <CornerLeftUp className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
                {t('hero.nextCase')}
              </span>
            )}
          </p>
          {bar.action && (
            <HeroAction
              tone={bar.primary ? 'primary' : 'glass'}
              testId={`action-${bar.id}-${bar.action}`}
              onClick={() => onAction(bar.action!, bar)}
              disabled={offline && actionNeedsNet}
              title={offline && actionNeedsNet ? t('hero.offline') : undefined}
              ariaLabel={actionAria}
            >
              {actionLabel}
            </HeroAction>
          )}
        </div>
      )}
    </div>
  );
}

const shortDate = (iso: string, lang: string) => new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' });

/**
 * The phone form: ONE row per source: a tiny icon and the name, the "Next" tag when this is the next source, the value, and when
 * it matters the action as a small pill (the filled one only for the row that needs acting on); a slim bar right under it.
 * What the full form says under the bar ("Used up", "ends 30 Oct", "Never expire") does not fit beside a pill at 320px: it stays in
 * the tooltip and in the bar's accessible name. Actions keep a 44px touch area.
 */
function CompactBar({ bar, index, pulse, offline, onAction }: BarProps) {
  const { t, i18n } = useTranslation();
  const grown = useGrown();
  const { name: fullName, spoken } = useBarText(bar);
  const name = bar.id === 'credits' ? t('hero.barShort.credits') : fullName;
  const Icon = ICONS[bar.id];
  const left = bar.left ?? 0;
  const value = bar.unlimited ? t('hero.unlimited') : bar.showOf ? t('hero.ofShort', { left, max: bar.max }) : bar.unit === 'credits' ? t('wallet.credits', { count: left }) : t('hero.packLeft', { count: left });

  // Everything the full form says, kept for a long press / hover and for the bar's accessible name.
  const full: string[] = [];
  if (bar.endsAt) full.push(t('hero.endsOn', { date: shortDate(bar.endsAt, i18n.language) }));
  if (bar.note === 'neverExpire') full.push(t('hero.neverExpire'));
  if (bar.note === 'creditsEmpty') full.push(t('hero.creditsEmpty'));
  if (bar.note === 'usedUp') full.push(bar.followOn === 'credits' ? t('hero.usedUpCredits') : bar.followOn === 'pack' ? t('hero.usedUpPack') : t('hero.usedUp'));
  if (bar.note === 'trialFinished') full.push(bar.followOn === 'credits' ? t('hero.trialFinishedCredits') : t('hero.trialFinished'));
  if (bar.isNext) full.push(t('hero.nextCase'));

  const needsNet = bar.action === 'renew' || bar.action === 'recharge';
  const actionLabel = bar.action === 'renew' ? t('hero.renew') : bar.action === 'recharge' ? t('hero.recharge') : t('hero.seePlans');
  const actionAria = bar.action === 'renew' ? t('hero.renewAria', { name }) : bar.action === 'recharge' ? t('hero.rechargeAria') : undefined;

  return (
    <div data-testid={`bar-${bar.id}`} data-next={bar.isNext ? '' : undefined} data-tone={bar.tone} data-compact="" title={full.join(' · ') || undefined} className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="flex min-w-[5.5rem] flex-1 items-center gap-1.5 text-[13px] font-semibold">
          <Icon className="size-3.5 shrink-0 max-[359px]:hidden" aria-hidden />
          <span className="min-w-0 break-words leading-tight">{name}</span>
          {bar.isNext && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-white px-1.5 text-[12px] font-bold leading-[18px] text-rail">
              <CornerLeftUp className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
              <span aria-hidden className="max-[359px]:hidden">{t('hero.nextShort')}</span>
              <span className="sr-only">{t('hero.nextCase')}</span>
            </span>
          )}
        </span>
        <span className="shrink-0 text-[13px] font-bold tnum" dir="auto">
          {value}
        </span>
        {bar.action && (
          <HeroAction
            tone={bar.primary ? 'primary' : 'glass'}
            testId={`action-${bar.id}-${bar.action}`}
            onClick={() => onAction(bar.action!, bar)}
            disabled={offline && needsNet}
            title={offline && needsNet ? t('hero.offline') : undefined}
            ariaLabel={actionAria}
          >
            {actionLabel}
          </HeroAction>
        )}
      </div>
      <div
        role="progressbar"
        aria-label={`${fullName}: ${[spoken, ...full].join('. ')}`}
        aria-valuemin={0}
        aria-valuemax={bar.unlimited ? 100 : (bar.max ?? 1)}
        aria-valuenow={bar.unlimited ? 100 : Math.min(bar.left ?? 0, bar.max ?? 1)}
        aria-valuetext={spoken}
        className="mt-0.5 h-[5px] overflow-hidden rounded-full bg-rail/60 ring-1 ring-inset ring-white/35"
      >
        <div
          data-pct={bar.pct}
          className={cx('h-full origin-center rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none', bar.tone === 'low' ? 'bg-reward' : 'bg-white', pulse && 'hero-pulse')}
          style={{ width: grown ? `${bar.pct}%` : '0%', transitionDelay: `${index * 60}ms` }}
        />
      </div>
    </div>
  );
}
