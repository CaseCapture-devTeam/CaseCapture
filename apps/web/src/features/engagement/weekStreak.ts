import { db, kvGet, kvSet } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';

/**
 * The weekly streak: how many weeks in a row the dentist exported at least one case.
 *
 * Only the LAST export time of a case is stored on the case, so the weeks are kept in a tiny list of their own: `engage.weeks`
 * (week keys, oldest first). It is plain data and travels with the dentist in a backup, in Google Drive, and in the account's library file (the union of every device's weeks). A week starts on
 * SATURDAY (the Egyptian work week) in the device's own time; its key is the date of that Saturday, "2026-10-03".
 * Only the week dates go to our server (inside the library file's `habits`), never a case.
 */

export const WEEKS_KEY = 'engage.weeks';
/** Device-only (the `hero.` prefix): how many exported cases the list was last rebuilt from. */
export const WEEKS_SEEDED_KEY = 'hero.weeksSeeded';
/** Keep two years of weeks, no more. */
export const WEEKS_KEEP_DAYS = 730;

const pad = (n: number) => String(n).padStart(2, '0');
const keyOfDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOfKey = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

/** How many days into its week `ms` falls, in local time: Saturday 0, Sunday 1, ... Friday 6. */
export function weekDay(ms: number): number {
  return (new Date(ms).getDay() + 1) % 7;
}

/** The key of the week that `ms` falls in: the date of the Saturday that started it, in local time. */
export function weekKey(ms: number): string {
  const d = new Date(ms);
  return keyOfDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - weekDay(ms)));
}

/** The key of the week before `key` (calendar arithmetic, so daylight-saving changes and year ends are no problem). */
export function previousWeekKey(key: string): string {
  const d = dateOfKey(key);
  return keyOfDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7));
}

/** The most weeks the library file carries (about two years). */
export const WEEKS_FILE_MAX = 120;

/**
 * The weeks of two copies (this device and a backup / Drive library / the account's file): once each, oldest first, the newest {@link WEEKS_FILE_MAX} kept, anything
 * that is not a week key ignored. Pure (no clock), so it can be used by the merge rules; the order of the two copies does not matter.
 */
export function mergeWeekLists(a: unknown, b: unknown): string[] {
  const valid = (x: unknown): string[] => (Array.isArray(x) ? (x as unknown[]).filter((w): w is string => typeof w === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(w)) : []);
  const all = [...new Set([...valid(a), ...valid(b)])].sort();
  return all.slice(Math.max(0, all.length - WEEKS_FILE_MAX));
}

/** Add a week to a sorted list: no duplicates, oldest first, nothing older than two years. */
export function addWeek(weeks: readonly string[], key: string, now: number): string[] {
  const oldest = weekKey(now - WEEKS_KEEP_DAYS * 24 * 60 * 60 * 1000);
  return [...new Set([...weeks, key])].filter((k) => k >= oldest).sort();
}

export interface WeekStreak {
  /** Consecutive weeks with an export, ending with this week (or with last week while this week has none yet). */
  weeks: number;
  doneThisWeek: boolean;
}

/**
 * Consecutive weeks with an export. This week not being done yet does not break the streak: it still shows last week's count
 * (the screen then says "do one this week to keep it"). Two missed weeks in a row end it.
 */
export function weekStreak(weeks: readonly string[], now: number): WeekStreak {
  const have = new Set(weeks);
  const current = weekKey(now);
  const doneThisWeek = have.has(current);
  let key = doneThisWeek ? current : previousWeekKey(current);
  let count = 0;
  while (have.has(key)) {
    count += 1;
    key = previousWeekKey(key);
  }
  return { weeks: count, doneThisWeek };
}

/** Called after every successful export (a new case or a re-export): this week now has one. Never throws. */
export async function recordExportWeek(now: number = Date.now()): Promise<void> {
  try {
    const weeks = await kvGet<string[]>(WEEKS_KEY, []);
    const key = weekKey(now);
    if (weeks.includes(key)) return;
    await kvSet(WEEKS_KEY, addWeek(weeks, key, now));
    noteLibraryChange('learning');
  } catch {
    /* the streak must never get in the way of an export */
  }
}

/**
 * Fill the list from the cases already on this device (their last export time), so a dentist who exported before this feature
 * existed, or who just restored a backup, does not start from zero. It only ever adds weeks, and runs again only when the number
 * of exported cases is not the one it last saw (a restore brings new cases). Returns true when it did the work.
 */
export async function seedExportWeeks(now: number = Date.now()): Promise<boolean> {
  try {
    const exported = (await db.cases.toArray()).filter((c) => !!c.exportedAt);
    const seen = await kvGet<number | null>(WEEKS_SEEDED_KEY, null);
    if (seen === exported.length) return false;
    let weeks = await kvGet<string[]>(WEEKS_KEY, []);
    for (const c of exported) weeks = addWeek(weeks, weekKey(c.exportedAt!), now);
    await kvSet(WEEKS_KEY, weeks);
    await kvSet(WEEKS_SEEDED_KEY, exported.length);
    return true;
  } catch {
    return false;
  }
}
