import { dateText } from '@/lib/dates';
import { isRealTime } from '@casecapture/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const urls = new WeakMap<Blob, string>();
const registry = typeof FinalizationRegistry !== 'undefined' ? new FinalizationRegistry<string>((u) => URL.revokeObjectURL(u)) : null;

/** Stable object URL for a Blob (cached per Blob, revoked when the Blob is garbage-collected). */
export function objectUrl(b: Blob | null | undefined): string | undefined {
  if (!b) return undefined;
  let u = urls.get(b);
  if (!u) {
    u = URL.createObjectURL(b);
    urls.set(b, u);
    registry?.register(b, u);
  }
  return u;
}

export function useRelativeTime() {
  const { t } = useTranslation();
  return (ts: number) => {
    // A moment that is not real (0 / missing) says nothing instead of "1 Jan 1970".
    if (!isRealTime(ts)) return '';
    const d = Date.now() - ts;
    if (d < 60_000) return t('time.justNow');
    if (d < 3_600_000) return t('time.minutes', { count: Math.floor(d / 60_000) });
    if (d < 86_400_000) return t('time.hours', { count: Math.floor(d / 3_600_000) });
    if (d < 7 * 86_400_000) return t('time.days', { count: Math.floor(d / 86_400_000) });
    return dateText(ts, undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };
}

/** Re-render every `ms` (for "saved 2 min ago" labels). */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/**
 * "Phone": below Tailwind's md breakpoint, which is where the side rail is hidden and the bottom bar is shown. A rem query on
 * purpose: md is 48rem, and a media query in rem counts the browser's own default font size, so with a larger default font a
 * pixel query (767px) would disagree with the rail over a band of widths (no rail, and no phone layout either). The hair under
 * 48rem leaves no visible gap for fractional widths and no overlap with md.
 */
export const PHONE_QUERY = '(max-width: 47.999rem)';

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => typeof window !== 'undefined' && matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    on();
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

/** Is the main pointer a finger (phones and tablets)? False without matchMedia (tests, old browsers). */
export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Whether a text field may grab focus the moment it appears. True only with a mouse or keyboard: on a phone or tablet
 * focusing a field opens the on-screen keyboard, which covers half the screen before the person asked to type.
 */
export function useAutoFocus(): boolean {
  return !isCoarsePointer();
}
