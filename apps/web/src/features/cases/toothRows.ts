import { PERMANENT_FDI, PRIMARY_FDI, compareFdi, isValidFdi } from '@/features/specialties/widgets/teeth/numbering';

/**
 * The ROWS of the tooth chart in the diagnosis, as pure functions with nothing heavy to import (the diagnosis items, the links of a point and the repair of old data use them).
 *
 * A row is one option on the teeth that were chosen together ("Irreversible pulpitis" on 16 and 46 chosen in one go is ONE row; chosen one by one it is two rows). Its ID is
 *   `<option>`            when the option has ONE row (the id every older version gave it: nothing to move),
 *   `<option>@<teeth>`    when the option has several rows; `<teeth>` is the row's own teeth: "16,46" (chart order), or, from 9 teeth on, `m` + a short code of the set.
 * The point key of a row is `i:teeth|<id>` (see pointPhotos.ts).
 */

/** The most teeth written out in an id; a bigger row is written as a code (the id stays short, whatever the row). */
export const ID_TEETH_MAX = 8;

const PERM_BITS = new Map(PERMANENT_FDI.map((f, i) => [f, i]));
const PRIM_BITS = new Map(PRIMARY_FDI.map((f, i) => [f, i]));
const hex = (n: number, width: number): string => n.toString(16).padStart(width, '0');

/** The teeth of a row as the tail of its id. */
export function tailOf(teeth: readonly string[]): string {
  const sorted = [...new Set(teeth.filter(isValidFdi))].sort(compareFdi);
  if (sorted.length <= ID_TEETH_MAX) return sorted.join(',');
  let perm = 0;
  let prim = 0;
  for (const f of sorted) {
    const p = PERM_BITS.get(f);
    if (p !== undefined) perm += 2 ** p;
    else prim += 2 ** (PRIM_BITS.get(f) ?? 0);
  }
  return `m${hex(perm, 8)}${hex(prim, 5)}`;
}

/** The teeth a tail names (chart order), or null when it is not a tail. */
export function teethOfTail(tail: string): string[] | null {
  if (/^m[0-9a-f]{13}$/.test(tail)) {
    const perm = parseInt(tail.slice(1, 9), 16);
    const prim = parseInt(tail.slice(9), 16);
    const out = [...PERMANENT_FDI.filter((_, i) => Math.floor(perm / 2 ** i) % 2 === 1), ...PRIMARY_FDI.filter((_, i) => Math.floor(prim / 2 ** i) % 2 === 1)];
    return out.length ? out.sort(compareFdi) : null;
  }
  const list = tail.split(',');
  return list.length && list.every(isValidFdi) ? [...new Set(list)].sort(compareFdi) : null;
}

/** The id of a row: the option alone when the option has one row, else the option and the row's teeth. */
export const rowIdOf = (option: string, teeth: readonly string[], rowsOfOption: number): string => (rowsOfOption > 1 ? `${option}@${tailOf(teeth)}` : option);

/** The option a row id is about ("caries.deep@16,46" is "caries.deep"; an id of an older version is the option itself). */
export const optionOfRowId = (id: string): string => (id.includes('@') ? id.slice(0, id.indexOf('@')) : id);

/** The teeth a row id names, or undefined (the id of an option with one row names none: its teeth are the option's own). */
export function teethOfRowId(id: string): string[] | undefined {
  const at = id.indexOf('@');
  return at < 0 ? undefined : (teethOfTail(id.slice(at + 1)) ?? undefined);
}

const TEETH_PREFIX = 'i:teeth|';

/** The row id of a point key of the tooth chart (`i:teeth|caries.deep@16` is "caries.deep@16"), or null for any other key. */
export const rowIdOfKey = (key: string): string | null => (key.startsWith(TEETH_PREFIX) && key.length > TEETH_PREFIX.length ? key.slice(TEETH_PREFIX.length) : null);

/** The option a tooth-chart point key is about, or null for any other key. */
export function optionOfKey(key: string): string | null {
  const id = rowIdOfKey(key);
  return id === null ? null : optionOfRowId(id);
}

/** What the repair of links needs to know about a row: its id, its option and its teeth (chart order). */
export interface RowRef {
  id: string;
  option: string;
  teeth: readonly string[];
}
