import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { cx } from '@/ui/primitives';

/**
 * THE STARS, the same everywhere a rating is drawn (the case's "What this patient told you", the Home "Patient ratings" card). Five stars; `value` is rounded to the nearest whole star for the fill; the accessible
 * name says the real number ("4.2 of 5"). Colour comes from tokens; a low rating (3 or less) is drawn warm so it reads as "look at this" even without colour (the number is always written next to it).
 */
export function Stars({ value, className, size = 'size-4' }: { value: number; className?: string; size?: string }) {
  const { t } = useTranslation();
  const filled = Math.max(0, Math.min(5, Math.round(value)));
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return (
    <span role="img" aria-label={t('patientRetention.told.stars', { n: text })} className={cx('inline-flex items-center gap-0.5', filled <= 3 ? 'text-warn' : 'text-ok', className)} data-testid="stars" data-stars={text}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} aria-hidden className={cx(size, n <= filled ? 'fill-current' : 'opacity-30')} />
      ))}
    </span>
  );
}
