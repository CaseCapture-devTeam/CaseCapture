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

/**
 * A small pill button on dark glass with a white ring (readable on both ends of the gradient). It looks 28px tall, but the
 * invisible ::after makes the touch target 44px.
 */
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
  /** 'solid' = dark navy fill, for use on the amber gift row. */
  tone?: 'glass' | 'solid';
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={cx(
        'relative inline-flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3 text-[12.5px] font-semibold text-white',
        "after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-['']",
        tone === 'solid' ? 'bg-rail hover:bg-rail-active' : 'bg-rail/45 ring-1 ring-white/50 hover:bg-rail/70',
        'transition-[background-color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-60',
      )}
    >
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
export function SourceBar({ bar, index, pulse, offline, onAction }: { bar: Bar; index: number; pulse: boolean; offline: boolean; onAction: (a: BarAction, bar: Bar) => void }) {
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
