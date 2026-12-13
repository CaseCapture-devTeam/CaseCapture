import { isRealTime, localDay } from '@casecapture/shared';
import { dateTimeText, timeText, userTimeZone } from '@/lib/dates';

/** "10:42" today, "3 Oct, 10:42" another day, in the language in use and the dentist's own time zone. A moment that is not real (0, missing) prints nothing. */
export function lastUpdatedText(lang: string, at: number, now = Date.now()): string {
  if (!isRealTime(at)) return '';
  const zone = userTimeZone();
  const sameDay = localDay(at, zone) === localDay(now, zone);
  return sameDay ? timeText(at, lang) : dateTimeText(at, lang);
}
