import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Info, Lightbulb } from 'lucide-react';
import { MARKETING_CHANNELS, type MarketingChannel } from '@casecapture/shared';
import { cx } from '@/ui/primitives';
import { InfoToggle } from '@/ui/fold';
import { formatMoney } from '../financeLogic';
import { formatNumber } from '../format';

/** The colour of each channel on the charts. Colour is never the only signal: every chart has a legend with the name and a table of the same numbers. */
export const CHANNEL_COLOR: Record<MarketingChannel, string> = {
  share: 'var(--chart-1)',
  file: 'var(--chart-2)',
  invite: 'var(--chart-3)',
  team: 'var(--ok-fill)',
  portfolio: 'var(--reward)',
  direct: 'var(--text-3)',
};

const CHANNELS = MARKETING_CHANNELS;

/** One decimal, in the language in use (4.7 / ٤٫٧). */
export const formatOne = (v: number, lang: string): string => new Intl.NumberFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US', { maximumFractionDigits: 1 }).format(v);

export const percentText = (part: number, whole: number, lang: string): string => (whole > 0 ? `${formatNumber(Math.round((part / whole) * 100), lang)}%` : '—');

export function useChannelName(): (c: MarketingChannel) => string {
  const { t } = useTranslation();
  return (c) => t(`console.marketing.channel.${c}`);
}

/** The small coloured square next to a channel's name (decoration; the name is always written). */
export function Swatch({ channel, className }: { channel: MarketingChannel; className?: string }) {
  return <span aria-hidden className={cx('inline-block size-3 shrink-0 rounded-[4px]', className)} style={{ background: CHANNEL_COLOR[channel] }} />;
}

export function Legend({ channels = CHANNELS }: { channels?: readonly MarketingChannel[] }) {
  const name = useChannelName();
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] text-ink-2" data-marketing="legend">
      {channels.map((c) => (
        <li key={c} className="inline-flex items-center gap-1.5">
          <Swatch channel={c} />
          {name(c)}
        </li>
      ))}
    </ul>
  );
}

/**
 * "What this means" and "Best next action": the two plain sentences every block carries. The words are passed in already translated.
 */
export function Meaning({ means, action, id }: { means: ReactNode; action: ReactNode; id: string }) {
  const { t } = useTranslation();
  return (
    <div data-marketing-meaning={id} className="flex gap-3 rounded-xl bg-accent-soft px-3.5 py-3 text-[13.5px] leading-relaxed text-ink">
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0">
        <p className="m-0">
          <strong className="text-accent-text">{t('console.marketing.means')} </strong>
          {means}
        </p>
        <p className="m-0 mt-1">
          <strong className="text-accent-text">{t('console.marketing.next')} </strong>
          {action}
        </p>
      </div>
    </div>
  );
}

/**
 * An "i" button that opens one plain line under it. Put it beside the name of a number. `lines` is a list when the "i" belongs to a group of numbers
 * (one line each, in the order they are shown).
 */
export function InfoDot({ label, lines, className, openByDefault }: { label: string; lines: ReactNode[]; className?: string; openByDefault?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(openByDefault === true);
  const panel = `${useId()}-info`;
  return (
    <span className={cx('inline-flex flex-wrap items-center', className)}>
      <InfoToggle open={open} controls={panel} label={t('console.marketing.infoLabel', { label })} onClick={() => setOpen((v) => !v)} icon={<Info className="size-4" aria-hidden />} className="-my-2" />
      <span id={panel} hidden={!open} data-marketing="info-panel" className="mt-2 basis-full rounded-lg bg-accent-soft px-3 py-2 text-[13px] font-normal leading-snug text-ink">
        <span className="flex flex-col gap-1.5">
          {lines.map((l, i) => (
            <span key={i} className="block">
              {l}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

/**
 * A big number with its name, a hint under it and an "i" with one plain line. `tone` colours only the hint (the words say the same thing without colour).
 */
export function MarketTile({ id, label, value, hint, tone, plain, children }: { id: string; label: string; value: ReactNode; hint?: ReactNode; tone?: 'ok' | 'warn'; plain: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panel = `${useId()}-tile`;
  return (
    <li data-marketing-tile={id} className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-semibold leading-snug text-ink-3">{label}</span>
        <InfoToggle open={open} controls={panel} label={t('console.marketing.infoLabel', { label })} onClick={() => setOpen((v) => !v)} icon={<Info className="size-4" aria-hidden />} className="-me-2.5 -mt-2.5 shrink-0" />
      </div>
      <p className="mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</p>
      {hint && <p className={cx('mt-2.5 text-[12.5px] font-medium', tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-ink-3')}>{hint}</p>}
      {children}
      <div id={panel} hidden={!open} className="mt-2.5 rounded-lg bg-accent-soft px-3 py-2 text-[13px] leading-snug text-ink">
        {plain}
      </div>
    </li>
  );
}

/** The line that stands where a number cannot honestly be shown yet. */
export function NotEnough({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-2" data-marketing="not-enough">
      {children}
    </p>
  );
}

export const egp = (minor: number, lang: string): string => formatMoney(minor, 'EGP', lang);
