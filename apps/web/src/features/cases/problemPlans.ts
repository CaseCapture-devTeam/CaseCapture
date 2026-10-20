import { TOOTH_OPTION_ID_RE } from '@casecapture/shared';
import type { CaseRecord, ProblemPlan, ProblemPlanItem, ProblemPlans } from '@/domain/types';
import { chipKey as chipKeyOf, sameChip } from '@/lib/chipAlias';
import { isPointKey as isPhotoKey, POINTS_MAX, POINT_KEY_MAX } from './pointPhotos';

/** A problem is told apart by a point key of the diagnosis (`i:` a record's item, `c:` a typed chip) or by a reading of a clinical tool (`r:<tool>|<field>`). */
export const isReadingKey = (k: unknown): k is string => typeof k === 'string' && k.startsWith('r:') && k.length > 4 && k.length <= POINT_KEY_MAX;
const isPointKey = (k: unknown): k is string => isPhotoKey(k) || isReadingKey(k);

/**
 * The treatments the dentist chose for the problems that are NOT tied to a tooth ("Increased overjet", "Gummy smile"), as pure functions: no React, no storage, no clock (the
 * editor, the backup reader, the two-device merge, the fingerprint and the shared team copy use them). The record is `Record<point key, { items, at }>` (see `ProblemPlans`).
 * A change always writes the whole list of that problem with a new `at`, and an emptied list stays as a note, so two devices merge by key and a removal travels too.
 * Read tolerantly like every optional field of a case: what is damaged is dropped, the rest kept.
 */

const ITEMS_MAX = 8;
const WORDS_MAX = 160;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const words = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= WORDS_MAX ? v.trim() : null);

function parseItem(raw: unknown): ProblemPlanItem | null {
  if (!isObj(raw)) return null;
  const row = words(raw.row);
  const value = words(raw.value);
  if (!row || !value) return null;
  const step = words(raw.step);
  const item = typeof raw.item === 'string' && TOOTH_OPTION_ID_RE.test(raw.item) ? raw.item : null;
  const teeth = item && Array.isArray(raw.teeth) ? [...new Set(raw.teeth.filter((f): f is string => typeof f === 'string' && /^\d{2}$/.test(f)))].slice(0, 52) : [];
  return { row, value, ...(step ? { step } : {}), ...(raw.guess === true ? { guess: true as const } : {}), ...(item && teeth.length ? { item, teeth } : {}) };
}

/** A value read from anywhere (the editor, a backup file, Google Drive, a shared copy): what is usable is kept. Not an object = undefined. */
export function parseProblemPlans(raw: unknown): ProblemPlans | undefined {
  if (!isObj(raw)) return undefined;
  const out: ProblemPlans = {};
  for (const [key, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= POINTS_MAX) break;
    if (!isPointKey(key) || key.length > POINT_KEY_MAX || !isObj(v) || typeof v.at !== 'number' || !Number.isFinite(v.at) || !Array.isArray(v.items)) continue;
    const items: ProblemPlanItem[] = [];
    for (const it of v.items) {
      const item = parseItem(it);
      if (item && !items.some((x) => sameChip(x.row, item.row) && sameChip(x.value, item.value))) items.push(item);
      if (items.length >= ITEMS_MAX) break;
    }
    const [label, group] = [words(v.label), words(v.group)];
    out[key] = { items, at: v.at, ...(label ? { label } : {}), ...(group ? { group } : {}) };
  }
  return out;
}

/** Nothing recorded at all (so the case keeps NO `problemPlans`). Notes of removed treatments count as something: they carry the removal to another device. */
export const isEmptyProblemPlans = (pp: ProblemPlans | undefined | null): boolean => !pp || Object.keys(pp).length === 0;

/** Does any problem hold a treatment right now? (What the files and the fingerprint care about; an emptied note does not.) */
export const hasProblemPlans = (c: Pick<CaseRecord, 'problemPlans'>): boolean => Object.values(parseProblemPlans(c.problemPlans) ?? {}).some((p) => p.items.length > 0);

/** Only the problems that hold a treatment now, in a fresh value (undefined when none). */
export function liveProblemPlans(pp: unknown): ProblemPlans | undefined {
  const d = parseProblemPlans(pp);
  if (!d) return undefined;
  const live = Object.fromEntries(Object.entries(d).filter(([, p]) => p.items.length > 0));
  return isEmptyProblemPlans(live) ? undefined : live;
}

/** The treatments chosen for one problem (empty when none). */
export const itemsOf = (pp: unknown, key: string): ProblemPlanItem[] => parseProblemPlans(pp)?.[key]?.items ?? [];

/** The treatments chosen for one problem told by several keys (the key it has now and the older ones it joined), each treatment once, the first key's first. */
export function itemsOfAny(pp: unknown, keys: readonly string[]): ProblemPlanItem[] {
  const out: ProblemPlanItem[] = [];
  for (const key of keys) for (const i of itemsOf(pp, key)) if (!out.some((x) => sameChip(x.row, i.row) && sameChip(x.value, i.value))) out.push(i);
  return out;
}

/** Set the field on a case draft, or remove it when nothing is recorded. */
export function writeProblemPlans(d: Pick<CaseRecord, 'problemPlans'>, pp: ProblemPlans | undefined): void {
  if (isEmptyProblemPlans(pp)) delete d.problemPlans;
  else d.problemPlans = pp;
}

/** A new value with this problem's list replaced (an old note of an emptied list is kept as a note). A case already holding the most problems keeps what it had. */
export function setProblemItems(pp: unknown, key: string, items: readonly ProblemPlanItem[], at: number, about?: { label?: string; group?: string }): ProblemPlans {
  const d = parseProblemPlans(pp) ?? {};
  if (!isPointKey(key) || key.length > POINT_KEY_MAX) return d;
  if (!(key in d) && Object.keys(d).length >= POINTS_MAX) return d;
  const old = d[key];
  const [label, group] = [about?.label ?? old?.label, about?.group ?? old?.group];
  d[key] = { items: items.slice(0, ITEMS_MAX).map((i) => ({ ...i })), at, ...(label ? { label } : {}), ...(group ? { group } : {}) };
  return d;
}

/**
 * A step was renamed (`from` -> `to`): every treatment that named it follows, so the link between a problem and its step never breaks on a rename. Only the problems that name the step are
 * written again (a new `at`, so the change travels to the other devices). The same value when no treatment named the step.
 */
export function renamePlanStep(pp: unknown, from: string, to: string, at: number): ProblemPlans | undefined {
  const d = parseProblemPlans(pp);
  if (!d || chipKeyOf(from) === chipKeyOf(to)) return d ?? undefined;
  let moved = false;
  const out: ProblemPlans = {};
  for (const [key, p] of Object.entries(d)) {
    if (!p.items.some((i) => i.step && sameChip(i.step, from))) {
      out[key] = p;
      continue;
    }
    moved = true;
    out[key] = { ...p, at: Math.max(at, p.at + 1), items: p.items.map((i) => (i.step && sameChip(i.step, from) ? { ...i, step: to } : i)) };
  }
  return moved ? out : d;
}

/** Is the plan line `row` + `value` the treatment of any problem other than `except`? */
export function usedByOther(pp: unknown, row: string, value: string, except: string): boolean {
  return Object.entries(parseProblemPlans(pp) ?? {}).some(([key, p]) => key !== except && p.items.some((i) => sameChip(i.row, row) && sameChip(i.value, value)));
}

/**
 * Two copies of a case chose treatments: per problem, the list written LAST wins (a tie keeps the winner's). A problem only one copy knows is kept. Always a fresh, well-formed
 * value (or undefined when neither has anything).
 */
export function mergeProblemPlans(winner: unknown, loser: unknown): ProblemPlans | undefined {
  const w = parseProblemPlans(winner) ?? {};
  const l = parseProblemPlans(loser) ?? {};
  const out: ProblemPlans = { ...l };
  for (const [key, p] of Object.entries(w)) {
    const other: ProblemPlan | undefined = l[key];
    out[key] = other && other.at > p.at ? other : p;
  }
  return isEmptyProblemPlans(out) ? undefined : out;
}

/**
 * The app re-worded some of the words it wrote (a language switch, see appWords.ts): a problem typed or preset under new words keeps its treatments, and a plan line or a step that
 * was re-worded is still the one the treatment names. `chips` (old problem words → new), `lines` (old plan line → new), `steps` (old step words → new). The same value when nothing moves.
 */
export function renameProblemPlans(pp: unknown, renames: { chips: ReadonlyMap<string, string>; lines: ReadonlyMap<string, string>; steps: ReadonlyMap<string, string> }): ProblemPlans | undefined {
  const d = parseProblemPlans(pp);
  if (!d) return undefined;
  const find = (m: ReadonlyMap<string, string>, text: string): string | undefined => {
    for (const [from, to] of m) if (sameChip(from, text)) return to;
    return undefined;
  };
  let moved = false;
  const out: ProblemPlans = {};
  for (const [key, p] of Object.entries(d)) {
    const items = p.items.map((i) => {
      const value = find(renames.lines, i.value);
      const step = i.step ? find(renames.steps, i.step) : undefined;
      if (!value && !step) return i;
      moved = true;
      return { ...i, ...(value ? { value } : {}), ...(step ? { step } : {}) };
    });
    let to = key;
    for (const [from, next] of renames.chips) if (key === `c:${chipKeyOf(from)}` && `c:${chipKeyOf(next)}` !== key && !(`c:${chipKeyOf(next)}` in d)) to = `c:${chipKeyOf(next)}`;
    if (to !== key) moved = true;
    out[to] = { ...p, items };
  }
  return moved ? out : d;
}
