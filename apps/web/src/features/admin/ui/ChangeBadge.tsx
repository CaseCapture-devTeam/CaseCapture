import { useTranslation } from 'react-i18next';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { formatNumber, formatPercent, percentChange } from '../format';

/**
 * How a number changed against the same number in the previous period: an arrow AND a sign (colour is never the only signal), "New" when the
 * previous period had nothing to compare with, and a dash when both are zero. A screen reader hears the previous value too.
 */
export function ChangeBadge({ current, previous, lang, className, previousText, inverse }: { current: number; previous: number; lang: string; className?: string; /** How the previous value is written for a screen reader (default: a plain number); money passes its own text. */ previousText?: string; /** A rise is bad news (a cost): it is coloured as a warning, a fall as good news. The arrow and the sign stay the same. */ inverse?: boolean }) {
  const { t } = useTranslation();
  const change = percentChange(current, previous);
  const flat = change === 0 || (change === null && current === 0);
  const text = change === null ? (current === 0 ? '—' : t('console.insights.change.new')) : flat ? '0%' : formatPercent(change, lang, true);
  const up = change === null ? current > 0 : change > 0;
  return (
    <span
      data-change={flat ? 'flat' : up ? 'up' : 'down'}
      className={cx(
        'inline-flex items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[12px] font-semibold tnum',
        flat ? 'bg-surface-2 text-ink-2' : up !== !!inverse ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger',
        className,
      )}
    >
      {flat ? <Minus className="size-3" aria-hidden /> : up ? <ArrowUpRight className="size-3" aria-hidden /> : <ArrowDownRight className="size-3" aria-hidden />}
      <span aria-hidden>{text}</span>
      <span className="sr-only">{t('console.insights.change.sr', { text, previous: previousText ?? formatNumber(previous, lang) })}</span>
    </span>
  );
}
