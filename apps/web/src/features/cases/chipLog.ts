import type { CaseRecord, ChipLog } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';

/**
 * The memory of when a chip appeared in a case and when it was removed (see `ChipLog`). The editor writes it after every one of the dentist's own actions
 * (`noteChipChanges`, called by the editor store with the case before and after); two copies of one case that meet read it (`mergeCaseFields`) to tell a chip
 * one device REMOVED from a chip the other device ADDED.
 *
 * It is never computed from a comparison with the database: a service may save an older copy in memory, and that would record removals nobody made.
 */

/** At most this many entries are kept in each map (the newest ones): they only matter until the devices have met. */
export const CHIP_LOG_MAX = 300;
const KEY_MAX = 400;

/** The parts of a case that hold chips. */
export type ChipHolder = Partial<Pick<CaseRecord, 'steps' | 'journey' | 'findings' | 'problem' | 'plan'>>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The text of a chip-like value (a tag or a finding), or '' when it has none. */
const textOf = (x: unknown): string => (isObj(x) && typeof x.text === 'string' && x.text.trim() !== '' ? x.text : '');

/** The key of a whole added stage (`g:<stageId>`, e.g. `g:x:ab12`) and of a whole plan row (`r:<rowId>`) in the memory (see `ChipLog`). */
export const stageLogKey = (stageId: string): string => `g:${stageId}`;
export const rowLogKey = (rowId: string): string => `r:${rowId}`;

/** Every chip of a case as a key (see `ChipLog`), and every added stage and plan row as a key of its own. Hidden stages count: hiding a stage is not removing its steps. */
export function chipKeysOf(c: ChipHolder): Set<string> {
  const keys = new Set<string>();
  if (isObj(c.steps)) {
    for (const [slot, list] of Object.entries(c.steps)) {
      if (!Array.isArray(list)) continue;
      for (const t of list) if (textOf(t)) keys.add(`s:${slot}|${chipKey(textOf(t))}`);
    }
  }
  const added: unknown = isObj(c.journey) ? c.journey.added : undefined;
  if (Array.isArray(added)) {
    for (const a of added) {
      if (!isObj(a) || typeof a.id !== 'string' || !Array.isArray(a.steps)) continue;
      keys.add(stageLogKey(a.id));
      for (const t of a.steps) if (textOf(t)) keys.add(`${a.id}|${chipKey(textOf(t))}`);
    }
  }
  if (Array.isArray(c.findings)) for (const f of c.findings) if (textOf(f)) keys.add(`f|${chipKey(textOf(f))}`);
  if (isObj(c.problem)) {
    for (const [col, list] of Object.entries(c.problem)) {
      if (!Array.isArray(list)) continue;
      for (const t of list) if (textOf(t)) keys.add(`p:${col}|${chipKey(textOf(t))}`);
    }
  }
  if (Array.isArray(c.plan)) {
    for (const row of c.plan) {
      if (!isObj(row) || typeof row.id !== 'string' || !Array.isArray(row.values)) continue;
      keys.add(rowLogKey(row.id));
      for (const v of row.values) if (typeof v === 'string' && v.trim() !== '') keys.add(`v:${row.id}|${chipKey(v)}`);
    }
  }
  return keys;
}

/** The newest `CHIP_LOG_MAX` entries of a map (ties broken by key, so two devices cut at the same place). */
export function capChipMap(m: Record<string, number>): Record<string, number> {
  const entries = Object.entries(m);
  if (entries.length <= CHIP_LOG_MAX) return m;
  return Object.fromEntries(entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, CHIP_LOG_MAX));
}

/** A log made from two maps: empty maps are left out, an empty log is `undefined`. */
export function makeChipLog(born: Record<string, number>, gone: Record<string, number>): ChipLog | undefined {
  const hasBorn = Object.keys(born).length > 0;
  const hasGone = Object.keys(gone).length > 0;
  if (!hasBorn && !hasGone) return undefined;
  return { v: 1, ...(hasBorn ? { born: capChipMap(born) } : {}), ...(hasGone ? { gone: capChipMap(gone) } : {}) };
}

function readMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k !== '' && k.length <= KEY_MAX && typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  return capChipMap(out);
}

/**
 * A log read from anywhere (the editor, a backup file, Google Drive): what is usable is kept, anything damaged is dropped, and what comes out is always a fresh,
 * well-formed object. Not an object, a different version, or nothing usable = no log (undefined).
 */
export function parseChipLog(raw: unknown): ChipLog | undefined {
  if (!isObj(raw) || raw.v !== 1) return undefined;
  return makeChipLog(readMap(raw.born), readMap(raw.gone));
}

/**
 * The log after one action of the dentist: the chips that are in `after` and were not in `before` are born `now` (and are no longer "gone"), the chips that
 * were in `before` and are not in `after` are gone `now` (and no longer "born"). Starts from the log `before` carries; when no chip changed that log is returned as it
 * is (read tolerantly), so an action that touches no chip leaves it untouched.
 */
export function noteChipChanges(before: ChipHolder & { chipLog?: unknown }, after: ChipHolder, now: number): ChipLog | undefined {
  const base = parseChipLog(before.chipLog);
  const was = chipKeysOf(before);
  const is = chipKeysOf(after);
  const born = { ...(base?.born ?? {}) };
  const gone = { ...(base?.gone ?? {}) };
  let changed = false;
  const at = Math.max(1, Math.floor(now));
  for (const k of is) {
    if (was.has(k)) continue;
    changed = true;
    born[k] = at;
    delete gone[k];
  }
  for (const k of was) {
    if (is.has(k)) continue;
    changed = true;
    gone[k] = at;
    delete born[k];
  }
  return changed ? makeChipLog(born, gone) : base;
}
