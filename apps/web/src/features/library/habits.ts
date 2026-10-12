import {
  HABIT_KEY_TAUGHT_RE,
  HABIT_WAY_TAUGHT_RE,
  HABIT_WEEK_RE,
  LIBRARY_HABIT_KEY_TAUGHT_MAX,
  LIBRARY_HABIT_USAGE_MAX,
  LIBRARY_HABIT_WAY_TAUGHT_MAX,
  LIBRARY_HABIT_WEEKS_MAX,
  TOOTH_OPTION_ID_RE,
  type LibraryHabits,
  type ToothOptionSide,
} from '@casecapture/shared';
import { kvGet, kvSet } from '@/storage/db';
import { KEY_TAUGHT_AT_KV, KEY_TAUGHT_KV, cleanKeyTaught, useKeyTaught } from '@/features/cases/cycle/keyTaught';
import { WAY_TAUGHT_AT_KV, WAY_TAUGHT_KV, cleanWayTaught, useWayTaught } from '@/features/cases/cycle/wayTaught';
import { cleanTimes } from '@/features/cases/cycle/taughtAt';
import { USAGE_KEEP, adoptUsage, readCounts, usageKey, type UsageCounts } from '@/features/specialties/widgets/teeth/usage';
import { WEEKS_KEY, WEEKS_KEEP_DAYS, weekKey } from '@/features/engagement/weekStreak';
import type { StepWay } from '@/features/cases/stepWay';

/**
 * The dentist's HABITS, carried in the account's library file (section `habits`, see `habitsSchema` in packages/shared) so a second device works the way the first one
 * has learned: the key findings they starred or un-starred, whether they prefer one step for all teeth or one per tooth, how often they use each tooth-chart
 * option, and the weeks of their weekly streak. Pure rules first, then the reading and writing of the on-device rows.
 *
 * PRIVACY: ids, fixed words, whole counts and dates only. The keys are filtered by the shared patterns before anything is sent; the server refuses the rest.
 *
 * THE RULES (each is commutative, associative and idempotent, so devices that merge in any order agree):
 *  - a key-finding or one-step-or-each choice: per key the NEWER one wins (its time; a choice from before times were kept counts as time 0; at the same time
 *    the "on" / "all" word wins so every device picks the same);
 *  - option counts: per option the HIGHER of the two counts;
 *  - weeks: the union.
 */

export interface TaughtEntry<V extends string> {
  v: V;
  at: number;
}
export interface Habits {
  keyTaught: Record<string, TaughtEntry<'on' | 'off'>>;
  wayTaught: Record<string, TaughtEntry<StepWay>>;
  toothUsage: Record<ToothOptionSide, UsageCounts>;
  weeks: string[];
}

export const emptyHabits = (): Habits => ({ keyTaught: {}, wayTaught: {}, toothUsage: { findings: {}, plan: {} }, weeks: [] });

export const isEmptyHabits = (h: Habits): boolean =>
  Object.keys(h.keyTaught).length === 0 && Object.keys(h.wayTaught).length === 0 && Object.keys(h.toothUsage.findings).length === 0 && Object.keys(h.toothUsage.plan).length === 0 && h.weeks.length === 0;

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10_000_000_000_000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const byKey = ([a]: [string, unknown], [b]: [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0);

/** The newest `max` entries of a taught map (a tie goes by key), as a map written oldest first so the order still means "the newest is last". */
function newest<V extends string>(map: Record<string, TaughtEntry<V>>, max: number): Record<string, TaughtEntry<V>> {
  const entries = Object.entries(map).sort(([ka, a], [kb, b]) => b.at - a.at || (ka < kb ? -1 : ka > kb ? 1 : 0));
  return Object.fromEntries(entries.slice(0, max).sort(([ka, a], [kb, b]) => a.at - b.at || (ka < kb ? -1 : ka > kb ? 1 : 0)));
}

function mergeTaught<V extends string>(a: Record<string, TaughtEntry<V>>, b: Record<string, TaughtEntry<V>>, max: number, preferred: V): Record<string, TaughtEntry<V>> {
  const out: Record<string, TaughtEntry<V>> = {};
  for (const src of [a, b]) {
    for (const [k, e] of Object.entries(src)) {
      const have = Object.hasOwn(out, k) ? out[k]! : undefined;
      if (!have || e.at > have.at || (e.at === have.at && e.v === preferred && have.v !== preferred)) out[k] = e;
    }
  }
  return newest(out, max);
}

function mergeCounts(a: UsageCounts, b: UsageCounts, max: number): UsageCounts {
  const out: UsageCounts = {};
  for (const src of [a, b]) for (const [id, n] of Object.entries(src)) out[id] = Math.max(out[id] ?? 0, n);
  const top = Object.entries(out).sort(([ia, a1], [ib, b1]) => b1 - a1 || (ia < ib ? -1 : ia > ib ? 1 : 0)).slice(0, max);
  return Object.fromEntries(top.sort(byKey));
}

/** The weeks of both, once each, oldest first, nothing older than two years and at most {@link LIBRARY_HABIT_WEEKS_MAX}. */
export function mergeWeeks(a: readonly string[], b: readonly string[], now: number = Date.now()): string[] {
  const oldest = weekKey(now - WEEKS_KEEP_DAYS * 24 * 60 * 60 * 1000);
  const all = [...new Set([...a, ...b])].filter((w) => HABIT_WEEK_RE.test(w) && w >= oldest).sort();
  return all.slice(Math.max(0, all.length - LIBRARY_HABIT_WEEKS_MAX));
}

/**
 * The merge of two devices' habits. `now` only matters for the weeks (nothing older than two years is kept). `usageMax` is how many options a counter keeps
 * on this device (the file allows more, so a newer app may send more).
 */
export function mergeHabits(a: Habits, b: Habits, opts: { now?: number; usageMax?: number } = {}): Habits {
  const usageMax = opts.usageMax ?? USAGE_KEEP;
  return {
    keyTaught: mergeTaught(a.keyTaught, b.keyTaught, LIBRARY_HABIT_KEY_TAUGHT_MAX, 'on'),
    wayTaught: mergeTaught(a.wayTaught, b.wayTaught, LIBRARY_HABIT_WAY_TAUGHT_MAX, 'all'),
    toothUsage: { findings: mergeCounts(a.toothUsage.findings, b.toothUsage.findings, usageMax), plan: mergeCounts(a.toothUsage.plan, b.toothUsage.plan, usageMax) },
    weeks: mergeWeeks(a.weeks, b.weeks, opts.now),
  };
}

/** Compare two habits as the same text (maps in key order). */
export function sameHabits(a: Habits, b: Habits): boolean {
  const canon = (h: Habits) =>
    JSON.stringify([
      Object.entries(h.keyTaught).sort(byKey),
      Object.entries(h.wayTaught).sort(byKey),
      Object.entries(h.toothUsage.findings).sort(byKey),
      Object.entries(h.toothUsage.plan).sort(byKey),
      h.weeks,
    ]);
  return canon(a) === canon(b);
}

/** A file's section (or anything else) → well-formed habits: every entry that does not fit the shared patterns is dropped, never repaired. */
export function sanitizeHabits(raw: unknown): Habits {
  const out = emptyHabits();
  if (!isObj(raw)) return out;
  if (isObj(raw.keyTaught)) {
    for (const [k, e] of Object.entries(raw.keyTaught)) if (HABIT_KEY_TAUGHT_RE.test(k) && isObj(e) && (e.v === 'on' || e.v === 'off')) out.keyTaught[k] = { v: e.v, at: isTime(e.at) ? Math.floor(e.at) : 0 };
    out.keyTaught = newest(out.keyTaught, LIBRARY_HABIT_KEY_TAUGHT_MAX);
  }
  if (isObj(raw.wayTaught)) {
    for (const [k, e] of Object.entries(raw.wayTaught)) if (HABIT_WAY_TAUGHT_RE.test(k) && isObj(e) && (e.v === 'all' || e.v === 'each')) out.wayTaught[k] = { v: e.v, at: isTime(e.at) ? Math.floor(e.at) : 0 };
    out.wayTaught = newest(out.wayTaught, LIBRARY_HABIT_WAY_TAUGHT_MAX);
  }
  if (isObj(raw.toothUsage)) {
    for (const side of ['findings', 'plan'] as const) {
      const src = raw.toothUsage[side];
      if (!isObj(src)) continue;
      const counts: UsageCounts = {};
      for (const [id, n] of Object.entries(src)) if (TOOTH_OPTION_ID_RE.test(id) && typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 1_000_000_000) counts[id] = Math.floor(n);
      out.toothUsage[side] = mergeCounts(counts, {}, LIBRARY_HABIT_USAGE_MAX);
    }
  }
  if (Array.isArray(raw.weeks)) out.weeks = [...new Set((raw.weeks as unknown[]).filter((w): w is string => typeof w === 'string' && HABIT_WEEK_RE.test(w)))].sort().slice(-LIBRARY_HABIT_WEEKS_MAX);
  return out;
}

/** The section to put in the file, or undefined when there is nothing to say (the file then has no `habits` at all). */
export function habitsForSend(h: Habits | LibraryHabits): LibraryHabits | undefined {
  const clean = sanitizeHabits(h);
  if (isEmptyHabits(clean)) return undefined;
  const out: LibraryHabits = {};
  if (Object.keys(clean.keyTaught).length) out.keyTaught = clean.keyTaught;
  if (Object.keys(clean.wayTaught).length) out.wayTaught = clean.wayTaught;
  const usage: NonNullable<LibraryHabits['toothUsage']> = {};
  if (Object.keys(clean.toothUsage.findings).length) usage.findings = clean.toothUsage.findings;
  if (Object.keys(clean.toothUsage.plan).length) usage.plan = clean.toothUsage.plan;
  if (Object.keys(usage).length) out.toothUsage = usage;
  if (clean.weeks.length) out.weeks = clean.weeks;
  return out;
}

/* ------------------------------ the on-device rows ------------------------------ */

/** What this device holds. Never throws (an unreadable row reads as nothing). */
export async function readHabits(): Promise<Habits> {
  const out = emptyHabits();
  try {
    const [keyMap, keyAt, wayMap, wayAt, findings, plan, weeks] = await Promise.all([
      kvGet<unknown>(KEY_TAUGHT_KV, {}),
      kvGet<unknown>(KEY_TAUGHT_AT_KV, {}),
      kvGet<unknown>(WAY_TAUGHT_KV, {}),
      kvGet<unknown>(WAY_TAUGHT_AT_KV, {}),
      kvGet<unknown>(usageKey('findings'), undefined),
      kvGet<unknown>(usageKey('plan'), undefined),
      kvGet<unknown>(WEEKS_KEY, []),
    ]);
    const keyTimes = cleanTimes(keyAt);
    for (const [k, v] of Object.entries(cleanKeyTaught(keyMap))) out.keyTaught[k] = { v, at: keyTimes[k] ?? 0 };
    const wayTimes = cleanTimes(wayAt);
    for (const [k, v] of Object.entries(cleanWayTaught(wayMap))) out.wayTaught[k] = { v, at: wayTimes[k] ?? 0 };
    out.toothUsage.findings = readCounts(findings);
    out.toothUsage.plan = readCounts(plan);
    out.weeks = Array.isArray(weeks) ? (weeks as unknown[]).filter((w): w is string => typeof w === 'string' && HABIT_WEEK_RE.test(w)).sort() : [];
  } catch {
    /* no database open: no habits */
  }
  return sanitizeHabits(out);
}

/**
 * Merge the file's habits into this device and show them in the screens (the key-finding and step-way stores, the option counts, the streak). Writes only what
 * changed. Returns true when something on this device changed. Never throws.
 */
export async function applyHabits(incoming: LibraryHabits | undefined): Promise<boolean> {
  if (!incoming) return false;
  try {
    const theirs = sanitizeHabits(incoming);
    if (isEmptyHabits(theirs)) return false;
    const mine = await readHabits();
    const merged = mergeHabits(mine, theirs);
    if (sameHabits(merged, mine)) return false;

    if (JSON.stringify(Object.entries(merged.keyTaught)) !== JSON.stringify(Object.entries(mine.keyTaught))) {
      const map = Object.fromEntries(Object.entries(merged.keyTaught).map(([k, e]) => [k, e.v]));
      await kvSet(KEY_TAUGHT_KV, map);
      await kvSet(KEY_TAUGHT_AT_KV, Object.fromEntries(Object.entries(merged.keyTaught).map(([k, e]) => [k, e.at])));
      useKeyTaught.setState({ taught: map });
    }
    if (JSON.stringify(Object.entries(merged.wayTaught)) !== JSON.stringify(Object.entries(mine.wayTaught))) {
      const map = Object.fromEntries(Object.entries(merged.wayTaught).map(([k, e]) => [k, e.v]));
      await kvSet(WAY_TAUGHT_KV, map);
      await kvSet(WAY_TAUGHT_AT_KV, Object.fromEntries(Object.entries(merged.wayTaught).map(([k, e]) => [k, e.at])));
      useWayTaught.setState({ taught: map });
    }
    for (const side of ['findings', 'plan'] as const) {
      if (JSON.stringify(Object.entries(merged.toothUsage[side])) === JSON.stringify(Object.entries(mine.toothUsage[side]))) continue;
      await kvSet(usageKey(side), merged.toothUsage[side]);
      adoptUsage(side, merged.toothUsage[side]);
    }
    if (JSON.stringify(merged.weeks) !== JSON.stringify(mine.weeks)) await kvSet(WEEKS_KEY, merged.weeks);
    return true;
  } catch {
    return false;
  }
}
