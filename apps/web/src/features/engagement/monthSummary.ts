import type { CaseRecord, OutputFormat } from '@/domain/types';

/**
 * "Your practice in <month>": a few friendly numbers worked out on this device from the dentist's own cases.
 * Months are the DEVICE's local calendar months (a case made at 23:30 on the 31st belongs to that month for the dentist,
 * whatever UTC says). Pure: no React, no database, nothing leaves the device.
 *
 * Notes on what the numbers mean:
 *  - "exported" counts cases whose LAST export fell in the month (a case keeps only its latest export time).
 *  - "formats" are the formats those cases are set to produce.
 *  - the busiest weekday is the day of the week the most cases were started on.
 */

export interface MonthRef {
  year: number;
  /** 0 = January ... 11 = December (like `Date`). */
  month: number;
}

type CaseLike = Pick<CaseRecord, 'specialty' | 'createdAt' | 'exportedAt' | 'deletedAt'> & { output?: Pick<CaseRecord['output'], 'formats'> };

export interface MonthSummary {
  month: MonthRef;
  created: number;
  exported: number;
  photos: number;
  /** Specialty id of the most cases started in the month; null when none. Ties go to the one that comes first alphabetically. */
  topSpecialty: string | null;
  formats: OutputFormat[];
  /** 0 = Sunday ... 6 = Saturday; null when no case was started. Ties go to the earlier day of the week. */
  busiestWeekday: number | null;
  /** Months in a row (ending with this one) that had at least one export. */
  streak: number;
  /** True when there is nothing worth showing (no case started or exported, no photos). */
  empty: boolean;
}

export const monthKey = (m: MonthRef): string => `${m.year}-${String(m.month + 1).padStart(2, '0')}`;

export const monthOf = (d: Date): MonthRef => ({ year: d.getFullYear(), month: d.getMonth() });

/** The calendar month before `d` (local). */
export function previousMonth(d: Date): MonthRef {
  const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return monthOf(prev);
}

/** [start, end) of a local month in milliseconds. */
export function monthBounds(m: MonthRef): { start: number; end: number } {
  return { start: new Date(m.year, m.month, 1).getTime(), end: new Date(m.year, m.month + 1, 1).getTime() };
}

const FORMAT_ORDER: OutputFormat[] = ['pptx', 'pdf', 'html'];

export function monthSummary(cases: readonly CaseLike[], photos: readonly { createdAt: number }[], month: MonthRef): MonthSummary {
  const live = cases.filter((c) => !c.deletedAt);
  const { start, end } = monthBounds(month);
  const inMonth = (t: number | null | undefined) => typeof t === 'number' && t >= start && t < end;

  const created = live.filter((c) => inMonth(c.createdAt));
  const exported = live.filter((c) => inMonth(c.exportedAt));

  const bySpecialty = new Map<string, number>();
  for (const c of created) bySpecialty.set(c.specialty, (bySpecialty.get(c.specialty) ?? 0) + 1);
  const topSpecialty = [...bySpecialty.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  const days = new Array<number>(7).fill(0);
  for (const c of created) days[new Date(c.createdAt).getDay()]! += 1;
  const maxDay = Math.max(...days);
  const busiestWeekday = maxDay > 0 ? days.indexOf(maxDay) : null;

  const used = new Set<OutputFormat>();
  for (const c of exported) for (const f of c.output?.formats ?? []) used.add(f);
  const formats = FORMAT_ORDER.filter((f) => used.has(f));

  // Streak: walk back one month at a time while each month had an export (capped so a corrupt date cannot loop for long).
  let streak = 0;
  for (let i = 0; i < 240; i++) {
    const m = monthOf(new Date(month.year, month.month - i, 1));
    const b = monthBounds(m);
    if (!live.some((c) => typeof c.exportedAt === 'number' && c.exportedAt >= b.start && c.exportedAt < b.end)) break;
    streak += 1;
  }

  const photoCount = photos.filter((p) => inMonth(p.createdAt)).length;
  return {
    month,
    created: created.length,
    exported: exported.length,
    photos: photoCount,
    topSpecialty,
    formats,
    busiestWeekday,
    streak,
    empty: created.length === 0 && exported.length === 0 && photoCount === 0,
  };
}

/**
 * Should the summary of last month pop up now? On the first visit of a new month, when last month had something to show
 * and the dentist has not dismissed it. `dismissed` holds month keys.
 */
export function shouldAutoShowSummary(summary: MonthSummary, opts: { enabled: boolean; dismissed: readonly string[] }): boolean {
  return opts.enabled && !summary.empty && !opts.dismissed.includes(monthKey(summary.month));
}
