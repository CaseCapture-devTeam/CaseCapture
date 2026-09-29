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
    const d = Date.now() - ts;
    if (d < 60_000) return t('time.justNow');
    if (d < 3_600_000) return t('time.minutes', { count: Math.floor(d / 60_000) });
    if (d < 86_400_000) return t('time.hours', { count: Math.floor(d / 3_600_000) });
    if (d < 7 * 86_400_000) return t('time.days', { count: Math.floor(d / 86_400_000) });
    return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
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
