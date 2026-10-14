/**
 * "You use most": the options this dentist applies most often, learned per account on this device. A counter per side lives in the
 * account's own database (`teeth.usage.findings` / `teeth.usage.plan`: `{ [optionId]: count }`), raised whenever an option is APPLIED
 * (never when one is taken off) through either chart. Nothing leaves the device.
 *
 * The first time (no counter stored yet) the counters are seeded from the dentist's existing cases: the options on the newest 200 cases, once,
 * when the idle time comes; the pop-up never waits for it. Everything here is tolerant: a closed database or a bad value means "no counts".
 */
import { isSample } from '@/features/sample/flag';
import { useEffect, useState } from 'react';
import { TOOTH_OPTION_ID_RE, type ToothOptionSide } from '@casecapture/shared';
import { db, kvGet, kvSet } from '@/storage/db';
import { noteLibraryChange } from '@/features/library/changes';
import { parseToothChart } from './model';
import { parseToothPlan } from './planModel';

export type UsageCounts = Record<string, number>;

/** How many of the newest cases the first count reads. */
export const SEED_CASES = 200;
/** Options one counter keeps (the most used stay). */
export const USAGE_KEEP = 120;

export const usageKey = (side: ToothOptionSide): string => `teeth.usage.${side}`;

/** Whatever is stored → clean counts: only well-formed option ids with a positive whole number. */
export function readCounts(raw: unknown): UsageCounts {
  const out: UsageCounts = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, n] of Object.entries(raw)) if (TOOTH_OPTION_ID_RE.test(id) && typeof n === 'number' && Number.isFinite(n) && n >= 1) out[id] = Math.floor(n);
  return out;
}

/** One more use of `id`. A new counts object; at most `USAGE_KEEP` options are kept (the least used go). */
export function bump(counts: UsageCounts, id: string): UsageCounts {
  if (!TOOTH_OPTION_ID_RE.test(id)) return counts;
  const next = { ...counts, [id]: (counts[id] ?? 0) + 1 };
  const ids = Object.keys(next);
  if (ids.length <= USAGE_KEEP) return next;
  // the one just used stays; the least used of the others go
  const others = ids.filter((x) => x !== id).sort((a, b) => next[a]! - next[b]! || (a < b ? -1 : 1));
  for (const drop of others.slice(0, ids.length - USAGE_KEEP)) delete next[drop];
  return next;
}

/** The most used options: highest count first, then by id so the order is the same every time. `skip` and `offered` leave some out. */
export function topUsed(counts: UsageCounts, opts: { skip?: ReadonlySet<string>; offered?: (id: string) => boolean; limit?: number } = {}): string[] {
  const { skip, offered, limit = 4 } = opts;
  return Object.keys(counts)
    .filter((id) => !skip?.has(id) && (!offered || offered(id)))
    .sort((a, b) => counts[b]! - counts[a]! || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, limit);
}

/** Count the options on some cases: one per tooth that holds the option (the tolerant parsers read what is stored). */
export function countOptions(cases: readonly { widgets?: Record<string, unknown> | null }[]): Record<ToothOptionSide, UsageCounts> {
  const findings: UsageCounts = {};
  const plan: UsageCounts = {};
  for (const c of cases) {
    const w = c.widgets ?? {};
    for (const e of Object.values(parseToothChart(w.teeth).teeth)) for (const id of e.status) findings[id] = (findings[id] ?? 0) + 1;
    for (const e of Object.values(parseToothPlan(w.teethPlan).teeth)) for (const id of e.plan) plan[id] = (plan[id] ?? 0) + 1;
  }
  return { findings, plan };
}

// ---------------------------------------------------------------- the stored counters, shared by every open chart

type Cache = Partial<Record<ToothOptionSide, UsageCounts>>;
let cache: Cache = {};
let cacheDb: unknown = null;
/** Counts up when the memory is forgotten (another account, a sign-out): work started before it must not write after it. */
let generation = 0;
let seeding: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The cache belongs to one account's database: another account (or a fresh database in a test) starts empty. */
function fresh() {
  if (cacheDb !== db) {
    cache = {};
    cacheDb = db;
    seeding = null;
    generation += 1;
  }
}

/** Forget everything held in memory (tests, and a sign-out). The stored counters stay where they are. */
export function resetUsageCache() {
  cache = {};
  cacheDb = null;
  seeding = null;
  generation += 1;
  queue = Promise.resolve();
  notify();
}

const SIDES: readonly ToothOptionSide[] = ['findings', 'plan'];

/** Read both counters. A side with no stored counter yet is `undefined`; a closed database reads as "nothing stored". */
async function readStored(): Promise<Record<ToothOptionSide, UsageCounts | undefined>> {
  const out: Record<ToothOptionSide, UsageCounts | undefined> = { findings: undefined, plan: undefined };
  try {
    for (const s of SIDES) {
      const raw = await kvGet<unknown>(usageKey(s), undefined);
      out[s] = raw === undefined ? undefined : readCounts(raw);
    }
  } catch {
    /* no database to read: no counts */
  }
  return out;
}

/** The counts of one side as they stand now (memory first, then the stored counter). Seeds nothing. */
export async function loadUsage(side: ToothOptionSide): Promise<UsageCounts> {
  fresh();
  const have = cache[side];
  if (have) return have;
  const stored = await readStored();
  fresh();
  for (const s of SIDES) if (stored[s] && !cache[s]) cache[s] = stored[s];
  return cache[side] ?? {};
}

/**
 * Seed the counters from the dentist's newest cases, once: only when neither counter has been stored yet. Resolves when done (or when there was
 * nothing to do). Never throws.
 */
export function seedUsage(): Promise<void> {
  fresh();
  if (seeding) return seeding;
  const mine = generation;
  seeding = (async () => {
    try {
      const stored = await readStored();
      if (generation !== mine) return;
      if (stored.findings || stored.plan) {
        for (const s of SIDES) if (stored[s] && !cache[s]) cache[s] = stored[s];
        return;
      }
      const rows = await db.cases.orderBy('updatedAt').reverse().filter((c) => !c.deletedAt && !isSample(c)).limit(SEED_CASES).toArray();
      if (generation !== mine) return; // the account changed while we were counting
      const counted = countOptions(rows);
      for (const s of SIDES) {
        // whatever was applied meanwhile is on top of the counted past
        const now = cache[s] ?? {};
        const merged: UsageCounts = { ...counted[s] };
        for (const [id, n] of Object.entries(now)) merged[id] = (merged[id] ?? 0) + n;
        if (generation !== mine) return;
        cache[s] = merged;
        await kvSet(usageKey(s), merged);
      }
    } catch {
      if (generation === mine) seeding = null; // nothing was stored: the next use tries again
    } finally {
      notify();
    }
  })();
  return seeding;
}

/** Off the main path: when the browser is idle (or soon after, where there is no idle callback). */
function whenIdle(run: () => void) {
  const g = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (g.requestIdleCallback) g.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 50);
}

/** An option was APPLIED through a chart: one more use. Fire and forget; a failed write only loses the count. */
export function recordUse(side: ToothOptionSide, id: string): void {
  fresh();
  const mine = generation;
  queue = queue
    .then(async () => {
      await seedUsage(); // the past is counted before the present is added (and the stored counters are loaded)
      if (generation !== mine) return;
      const base = cache[side] ?? (await loadUsage(side));
      if (generation !== mine) return;
      const next = bump(base, id);
      cache[side] = next;
      notify();
      await kvSet(usageKey(side), next);
      noteLibraryChange('learning');
    })
    .catch(() => undefined);
}

/**
 * The counts of one side were changed from outside (the account's library brought in what another device counted): they are already stored; show them. Counts only ever
 * go up, so a count raised meanwhile on this device is kept. Does nothing when the open database is not the one the counts belong to.
 */
export function adoptUsage(side: ToothOptionSide, counts: UsageCounts): void {
  fresh();
  const have = cache[side] ?? {};
  const merged: UsageCounts = { ...counts };
  for (const [id, n] of Object.entries(have)) merged[id] = Math.max(merged[id] ?? 0, n);
  cache[side] = merged;
  notify();
}

/** The counts of one side, for a component: they arrive after the pop-up has opened, and follow every use. */
export function useUsage(side: ToothOptionSide): UsageCounts {
  const [counts, setCounts] = useState<UsageCounts>(() => (fresh(), cache[side] ?? {}));
  useEffect(() => {
    let live = true;
    const pull = () => {
      fresh();
      if (live) setCounts(cache[side] ?? {});
    };
    listeners.add(pull);
    void loadUsage(side).then(pull);
    whenIdle(() => {
      if (live) void seedUsage();
    });
    return () => {
      live = false;
      listeners.delete(pull);
    };
  }, [side]);
  return counts;
}
