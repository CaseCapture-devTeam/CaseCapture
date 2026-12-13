/**
 * THE CALENDAR FILE OF A VISIT (`.ics`), made on the patient's phone from the date and time the page already shows: nothing is sent anywhere, and the file holds only the clinic's name, the date and
 * the time. A visit with a time lasts 30 minutes and has two reminders (the day before and two hours before); a visit with no time is an all-day entry. Times are "floating" (the clinic's own clock,
 * no time zone), which is what a phone calendar shows as the same wall-clock time wherever the patient is.
 */

export interface IcsInput {
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`, or none. */
  time?: string | null;
  title: string;
  description?: string;
  /** A stable id (the page id and the date), so adding the same visit twice updates one entry. */
  uid: string;
  /** Minutes the visit lasts (default 30). */
  minutes?: number;
  /** Words of the two alarms. */
  alarm?: string;
  /** When the file was made (ms), for DTSTAMP. */
  now?: number;
}

/** A line of text as iCalendar writes it: escaped, never longer than 75 octets on one line (folded with a space). */
function esc(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function fold(line: string): string {
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (bytes.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l)).join('\r\n');
}

const compactDate = (d: string): string => d.replace(/-/g, '');

function addMinutes(date: string, time: string, minutes: number): { date: string; time: string } {
  const [y, mo, da] = date.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  const t = new Date(Date.UTC(y, mo - 1, da, h, mi + minutes));
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`, time: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}` };
}

function nextDay(date: string): string {
  const [y, mo, da] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, mo - 1, da + 1));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

/** The text of the file. */
export function buildIcs(i: IcsInput): string {
  const stamp = new Date(i.now ?? Date.now()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const timed = i.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(i.time) ? i.time : null;
  const alarm = i.alarm ?? i.title;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CaseCapture//Patient page//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${i.uid}@casecapture`, `DTSTAMP:${stamp}`];
  if (timed) {
    const end = addMinutes(i.date, timed, i.minutes ?? 30);
    lines.push(`DTSTART:${compactDate(i.date)}T${timed.replace(':', '')}00`, `DTEND:${compactDate(end.date)}T${end.time.replace(':', '')}00`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${compactDate(i.date)}`, `DTEND;VALUE=DATE:${compactDate(nextDay(i.date))}`);
  }
  lines.push(`SUMMARY:${esc(i.title)}`);
  if (i.description) lines.push(`DESCRIPTION:${esc(i.description)}`);
  if (timed) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(alarm)}`, 'TRIGGER:-PT2H', 'END:VALARM');
  lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(alarm)}`, timed ? 'TRIGGER:-P1D' : 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
