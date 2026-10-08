import { WHATS_NEW_ENTRIES, type WhatsNewEntry } from './entries';

/** The device-only note (in the dentist's own database) of the id of the newest line of the list they opened it with. */
export const SEEN_ENTRY_KEY = 'whatsNew.seenEntry';

/** The lines this dentist can see: the team-only ones only while Team cases is on. Newest first, as in the list. */
export function visibleEntries(teams: boolean, list: readonly WhatsNewEntry[] = WHATS_NEW_ENTRIES): WhatsNewEntry[] {
  return list.filter((e) => teams || !e.teamsOnly);
}

/** What a stored seen-note really holds: an id string, else nothing (a damaged note counts as nothing seen). */
export function parseSeenEntry(raw: unknown): string | null {
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

/**
 * The ids of the lines this dentist has not opened yet. `seenId` is the newest line they had seen: the lines ABOVE it in the list are new (new lines are added at the
 * top, so this stays right however many are added). No note at all: every visible line is new. A note whose line is not in the list any more (it was removed, or the note comes
 * from a newer version of the app): nothing is new, so nobody is nagged about lines they may well have seen.
 */
export function unseenEntryIds(seenId: string | null, teams: boolean, list: readonly WhatsNewEntry[] = WHATS_NEW_ENTRIES): string[] {
  const above = seenId === null ? list.length : list.findIndex((e) => e.id === seenId);
  if (above < 0) return [];
  return visibleEntries(teams, list.slice(0, above)).map((e) => e.id);
}

/** The lines grouped under their month, newest month first (the list is already newest first, so the order is kept). */
export function groupByMonth(entries: readonly WhatsNewEntry[]): { month: string; entries: WhatsNewEntry[] }[] {
  const groups: { month: string; entries: WhatsNewEntry[] }[] = [];
  for (const e of entries) {
    const last = groups[groups.length - 1];
    if (last && last.month === e.month) last.entries.push(e);
    else groups.push({ month: e.month, entries: [e] });
  }
  return groups;
}

/** "2026-10" as "October 2026" (or in Arabic) in the app language. The year keeps Western digits in Arabic, like every other number in the app. */
export function monthLabel(month: string, lang: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, (m ?? 1) - 1, 1)));
}

/** The scene a line can be watched at, when this dentist has that scene (a line about a team scene shows no link without Team cases). */
export function watchableScene(entry: WhatsNewEntry, scenes: readonly number[]): number | null {
  return entry.scene !== undefined && scenes.includes(entry.scene) ? entry.scene : null;
}
