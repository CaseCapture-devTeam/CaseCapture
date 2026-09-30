/** Pure helpers behind the console's tables and filter bars (no React), so sorting, filtering and paging are testable. */

export type SortDir = 'asc' | 'desc';
export interface SortState {
  id: string;
  dir: SortDir;
}

/** Click on a column header: a new column starts ascending (or descending for `firstDir`), the same column flips. */
export function nextSort(current: SortState | null, id: string, firstDir: SortDir = 'asc'): SortState {
  if (current?.id === id) return { id, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { id, dir: firstDir };
}

type SortValue = string | number | null | undefined;

/** Sort rows on the client (used for tables that hold their whole list). Missing values go last; text compares by locale. */
export function sortRows<T>(rows: readonly T[], sort: SortState | null, value: (row: T, id: string) => SortValue, lang = 'en'): T[] {
  if (!sort) return [...rows];
  const factor = sort.dir === 'asc' ? 1 : -1;
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' });
  return rows
    .map((row, index) => ({ row, index, v: value(row, sort.id) }))
    .sort((a, b) => {
      const aMissing = a.v === null || a.v === undefined || a.v === '';
      const bMissing = b.v === null || b.v === undefined || b.v === '';
      if (aMissing || bMissing) return aMissing === bMissing ? a.index - b.index : aMissing ? 1 : -1;
      const cmp = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : collator.compare(String(a.v), String(b.v));
      return cmp !== 0 ? cmp * factor : a.index - b.index;
    })
    .map((x) => x.row);
}

/** Case-insensitive "contains" over a few text fields. */
export function matchesText(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => (f ?? '').toLowerCase().includes(q));
}

/** How many filters are switched on (empty strings, null and undefined do not count) - drives the "Clear filters" button. */
export function activeFilterCount(filter: Record<string, unknown>, ignore: readonly string[] = []): number {
  return Object.entries(filter).filter(([k, v]) => !ignore.includes(k) && v !== undefined && v !== null && v !== '' && v !== false).length;
}

/** Append a page of results to what is already shown, skipping rows that are already there (a refresh may overlap). */
export function mergePage<T>(existing: readonly T[], incoming: readonly T[], key: (row: T) => string): T[] {
  const seen = new Set(existing.map(key));
  return [...existing, ...incoming.filter((r) => !seen.has(key(r)))];
}

/** Add or remove one id from a selection (returns a new Set). */
export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** "Select all" over the rows that can be selected: everything selected → clear, otherwise select them all. */
export function toggleAll(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  return ids.length > 0 && ids.every((id) => selected.has(id)) ? new Set() : new Set(ids);
}

/** Keep only the selected ids that still exist in the list (after a reload). */
export function pruneSelection(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const live = new Set(ids);
  return new Set([...selected].filter((id) => live.has(id)));
}
