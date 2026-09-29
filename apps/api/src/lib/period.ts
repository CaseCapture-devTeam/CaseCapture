export interface Period {
  /** ms epoch, inclusive. */
  start: number;
  /** ms epoch, exclusive (= the start of the next period). */
  end: number;
}

/** The instant `k` calendar months after `start` (UTC), clamping the day to the target month's length (Jan 31 + 1 month = Feb 28/29). */
export function addMonthsClamped(start: number, k: number): number {
  const d = new Date(start);
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + k;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), daysInMonth);
  return Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/**
 * The monthly allowance window containing `now`, for a subscription that began at `start`.
 * Windows renew on each monthly anniversary of `start`, always measured from the original
 * start (so a Jan 31 start gives Feb 28, then Mar 31 - not Mar 28). Before `start`, the
 * first window is returned.
 */
export function monthlyPeriod(start: number, now: number): Period {
  const s = new Date(start);
  const n = new Date(now);
  let k = (n.getUTCFullYear() - s.getUTCFullYear()) * 12 + (n.getUTCMonth() - s.getUTCMonth());
  if (k < 0) k = 0;
  while (k > 0 && addMonthsClamped(start, k) > now) k -= 1;
  while (addMonthsClamped(start, k + 1) <= now) k += 1;
  return { start: addMonthsClamped(start, k), end: addMonthsClamped(start, k + 1) };
}
