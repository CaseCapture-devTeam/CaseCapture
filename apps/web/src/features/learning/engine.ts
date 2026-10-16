import { create } from 'zustand';
import { db, type LearnedItem, type PairItem } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { chipKey, chipSpellings, currentChipText, sameChip } from '@/lib/chipAlias';
import { noteLibraryChange } from '@/features/library/changes';

/**
 * On-device preference engine.
 *
 * Every value a dentist picks is counted per field ("ortho|plan.appliance"). Suggestions are ranked by
 * a blend of frequency, recency (30-day half-life) and co-occurrence with what is already in the case,
 * so the chips a dentist actually uses float to the front. Everything stays in IndexedDB on the device.
 */

const HALF_LIFE_MS = 30 * 86400_000;
const idOf = (field: string, value: string) => `${field}::${value.trim().toLowerCase()}`;
const pairId = (a: string, b: string) => (a < b ? `${a}||${b}` : `${b}||${a}`);
const qual = (field: string, value: string) => `${field}=${value.trim().toLowerCase()}`;

/**
 * The stored row of a learned value, whichever spelling it was filed under: a chip that was renamed (lib/chipAlias) is the same chip,
 * so its usage, pin and "dismissed" mark carry over. Rows are only read here, never moved or deleted.
 */
function findLearned(items: ReadonlyMap<string, LearnedItem>, field: string, value: string): LearnedItem[] {
  const out: LearnedItem[] = [];
  for (const spelling of chipSpellings(value)) {
    const hit = items.get(idOf(field, spelling));
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/** How often a value was seen together with `ctx` ("field=value"), counting every spelling of either (a renamed chip keeps its pairs). */
function pairBoost(pairs: ReadonlyMap<string, number>, field: string, value: string, ctx: string): number {
  const cut = ctx.indexOf('=');
  const ctxVariants = cut < 0 ? [ctx] : chipSpellings(ctx.slice(cut + 1)).map((v) => qual(ctx.slice(0, cut), v));
  let n = 0;
  const seen = new Set<string>();
  for (const mine of chipSpellings(value)) {
    for (const other of ctxVariants) {
      const id = pairId(qual(field, mine), other);
      if (seen.has(id)) continue;
      seen.add(id);
      n += pairs.get(id) ?? 0;
    }
  }
  return n;
}

export interface Suggestion {
  value: string;
  score: number;
  learned: boolean;
  custom: boolean;
  pinned: boolean;
}

interface LearningState {
  ready: boolean;
  items: Map<string, LearnedItem>;
  pairs: Map<string, number>;
  load: () => Promise<void>;
  use: (field: string, value: string, presets?: readonly string[]) => void;
  setFlag: (field: string, value: string, flag: 'pinned' | 'hidden', on: boolean) => void;
  forget: (field: string, value: string) => void;
  learnCase: (c: CaseRecord) => void;
  /** The dentist chose this treatment (plan row + value) for a problem that is not tied to a tooth: counted so it is suggested first next time. Vocabulary only. */
  learnProblemPick: (specialty: string, slot: string, problem: string, row: string, value: string, presets?: { problem?: readonly string[]; value?: readonly string[] }) => void;
  resetAll: () => Promise<void>;
}

export const useLearning = create<LearningState>((set, get) => ({
  ready: false,
  items: new Map(),
  pairs: new Map(),

  async load() {
    const [items, pairs] = await Promise.all([db.learned.toArray(), db.pairs.toArray()]);
    set({
      ready: true,
      items: new Map(items.map((i) => [i.id, i])),
      pairs: new Map(pairs.map((p) => [p.id, p.count])),
    });
  },

  use(field, value, presets = []) {
    const v = value.trim();
    if (!v) return;
    const items = new Map(get().items);
    const [prev, ...others] = findLearned(items, field, v);
    const id = prev?.id ?? idOf(field, v);
    const item: LearnedItem = prev
      ? { ...prev, count: prev.count + 1, lastUsed: Date.now(), hidden: false }
      : {
          id,
          field,
          value: v,
          count: 1,
          lastUsed: Date.now(),
          custom: !presets.some((p) => sameChip(p, v)),
          pinned: false,
          hidden: false,
        };
    items.set(id, item);
    void db.learned.put(item);
    // The same chip filed under another spelling (a renamed chip) is no longer dismissed either.
    for (const o of others) {
      if (!o.hidden) continue;
      const shown = { ...o, hidden: false };
      items.set(o.id, shown);
      void db.learned.put(shown);
    }
    set({ items });
    noteLibraryChange('learning');
  },

  setFlag(field, value, flag, on) {
    const items = new Map(get().items);
    // Every row of this chip (under any spelling) gets the mark, so a dismissed chip stays dismissed after a rename.
    const rows = findLearned(items, field, value);
    const targets: LearnedItem[] = rows.length
      ? rows
      : [{ id: idOf(field, value), field, value: value.trim(), count: 0, lastUsed: 0, custom: false, pinned: false, hidden: false }];
    for (const item of targets) {
      const next = { ...item, [flag]: on };
      items.set(next.id, next);
      void db.learned.put(next);
    }
    set({ items });
    noteLibraryChange('learning');
  },

  forget(field, value) {
    const items = new Map(get().items);
    const rows = findLearned(items, field, value);
    if (!rows.length) return;
    for (const it of rows) {
      if (it.custom) {
        items.delete(it.id);
        void db.learned.delete(it.id);
      } else {
        // Built-in preset: keep it but reset its learned weight.
        const reset = { ...it, count: 0, lastUsed: 0, pinned: false };
        items.set(it.id, reset);
        void db.learned.put(reset);
      }
    }
    set({ items });
    noteLibraryChange('learning');
  },

  /** Learn which values appear together in a finished case. */
  learnCase(c) {
    const vals = caseValues(c).slice(0, 48);
    if (vals.length < 2) return;
    const pairs = new Map(get().pairs);
    const rows: PairItem[] = [];
    for (let i = 0; i < vals.length; i++)
      for (let j = i + 1; j < vals.length; j++) {
        if (vals[i] === vals[j]) continue;
        const id = pairId(vals[i], vals[j]);
        const n = (pairs.get(id) ?? 0) + 1;
        pairs.set(id, n);
        const [a, b] = id.split('||');
        rows.push({ id, a, b, count: n });
      }
    set({ pairs });
    void db.pairs.bulkPut(rows);
    noteLibraryChange('learning');
  },

  learnProblemPick(specialty, slot, problem, row, value, presets = {}) {
    const [p, v] = [problem.trim(), value.trim()];
    if (!p || !v || !row.trim()) return;
    const [pf, tf] = [problemPickField(specialty, slot), planField(specialty, row)];
    // the two words are learned rows of their own (so they travel with the library when they are preset words), and the pair between them counts the choices
    get().use(pf, p, presets.problem ?? []);
    get().use(tf, v, presets.value ?? []);
    const id = pairId(qual(pf, pairWord(p)), qual(tf, v));
    const n = (get().pairs.get(id) ?? 0) + 1;
    const pairs = new Map(get().pairs);
    pairs.set(id, n);
    const [a, b] = id.split('||');
    set({ pairs });
    void db.pairs.put({ id, a: a!, b: b!, count: n });
    noteLibraryChange('learning');
  },

  async resetAll() {
    await Promise.all([db.learned.clear(), db.pairs.clear(), db.corrections.clear()]);
    set({ items: new Map(), pairs: new Map() });
    noteLibraryChange('learning');
  },
}));

/** All field-qualified values chosen in a case (used for co-occurrence). */
export function caseValues(c: CaseRecord): string[] {
  const sp = c.specialty;
  const out: string[] = [];
  c.findings.forEach((f) => f.text && out.push(qual(`${sp}|findings`, f.text)));
  Object.entries(c.problem).forEach(([k, tags]) => tags.forEach((t) => out.push(qual(`${sp}|problem.${k}`, t.text))));
  Object.entries(c.steps).forEach(([k, tags]) => tags.forEach((t) => out.push(qual(`${sp}|steps.${k}`, t.text))));
  c.plan.forEach((r) => r.values.forEach((v) => out.push(qual(planField(sp, r.label), v))));
  if (c.casetype) out.push(qual(`${sp}|casetype`, c.casetype));
  return [...new Set(out)];
}

export const planField = (sp: string, label: string) => `${sp}|plan.${label.trim().toLowerCase()}`;
/** Where the treatments chosen for a problem that is not tied to a tooth are counted: a field of its own, so the whole-case pairs of `learnCase` never mix in. */
export const problemPickField = (sp: string, slot: string) => `${sp}|problem.pt${slot.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30) || '0'}`;
/** A problem's words as a pair side keeps them (the separator of a pair cannot be part of them). */
const pairWord = (text: string) => text.replace(/\|\|+/g, '|').replace(/=/g, ' ');

export interface ProblemPick {
  /** The plan row's key as learned (lower-cased label or stable key) and the treatment's words. */
  rowKey: string;
  value: string;
  count: number;
  lastUsed: number;
}

/** The treatments the dentist chose for this problem's words before, the most chosen first (then the latest). Reads the learning store only. */
export function problemPicks(state: Pick<LearningState, 'items' | 'pairs'>, specialty: string, problem: string): ProblemPick[] {
  const want = `=${pairWord(problem.trim().toLowerCase())}`;
  const mine = `${specialty}|problem.pt`;
  const planPrefix = `${specialty}|plan.`;
  const out: ProblemPick[] = [];
  for (const [id, count] of state.pairs) {
    const [a, b] = id.split('||');
    if (!a || !b) continue;
    const [p, t] = a.startsWith(mine) && a.endsWith(want) ? [a, b] : b.startsWith(mine) && b.endsWith(want) ? [b, a] : ['', ''];
    if (!p || !t.startsWith(planPrefix)) continue;
    const cut = t.indexOf('=');
    if (cut < 0) continue;
    const [field, lowered] = [t.slice(0, cut), t.slice(cut + 1)];
    const row = state.items.get(`${field}::${lowered}`);
    if (!row || row.hidden) continue;
    out.push({ rowKey: field.slice(planPrefix.length), value: row.value, count, lastUsed: row.lastUsed });
  }
  return out.sort((x, y) => y.count - x.count || y.lastUsed - x.lastUsed);
}
export const whyField = (sp: string, label: string, value: string) =>
  `${sp}|why.${label.trim().toLowerCase()}.${value.trim().toLowerCase()}`;

export interface RankOpts {
  exclude?: readonly string[];
  context?: readonly string[];
  limit?: number;
  /**
   * Field prefix such as "ortho|". When set, values learned in EVERY other field that starts with it are suggested too
   * (after the ones learned in this exact field). Rationales, chief complaints and case types are never pooled.
   */
  pool?: string;
  /** Other exact fields whose learned values count like this field's own (e.g. an older key for the same field). */
  alsoFields?: readonly string[];
  /** Curated presets of the pooled fields; shown after the field's own presets. */
  poolPresets?: readonly string[];
}

/** Fields that only make sense on their own and are never mixed into another field's suggestions. */
const POOL_SKIP = /^(why\.|cc$|casetype$)/;

/**
 * Rank suggestions for a field. Presets keep their curated order when nothing has been learned;
 * learned values (and those that co-occur with `context`) move ahead of them.
 *
 * With `pool`, values learned in sibling fields are merged in (deduplicated by lower-cased value). The order is then:
 * learned in this field, learned elsewhere, unlearned presets of this field, unlearned presets of the pooled fields.
 */
export function rank(
  state: Pick<LearningState, 'items' | 'pairs'>,
  field: string,
  presets: readonly string[],
  opts: RankOpts = {},
): Suggestion[] {
  const now = Date.now();
  const excluded = new Set((opts.exclude ?? []).map(chipKey));
  const byKey = new Map<string, Suggestion & { tier: number }>();
  const exactFields = new Set([field, ...(opts.alsoFields ?? [])]);

  presets.forEach((p, i) => {
    byKey.set(chipKey(p), { value: p, score: 1 - i * 0.001, learned: false, custom: false, pinned: false, tier: 2 });
  });
  (opts.poolPresets ?? []).forEach((p, i) => {
    const key = chipKey(p);
    if (!byKey.has(key)) byKey.set(key, { value: p, score: 0.5 - i * 0.0001, learned: false, custom: false, pinned: false, tier: 3 });
  });

  const recencyOf = (it: LearnedItem) => (it.lastUsed ? Math.pow(0.5, (now - it.lastUsed) / HALF_LIFE_MS) : 0);
  const pool = opts.pool;
  // Usage of values learned in other fields, merged per value.
  const pooled = new Map<string, { value: string; count: number; last: number; custom: boolean }>();

  for (const it of state.items.values()) {
    const key = chipKey(it.value);
    if (exactFields.has(it.field)) {
      const base = byKey.get(key);
      const learnedNow = it.count > 0 || it.pinned;
      byKey.set(key, {
        value: base?.value ?? currentChipText(it.value),
        score:
          (base?.score ?? 0.5) + it.count * 2 + recencyOf(it) * 4 + (it.pinned ? 1000 : 0) - (it.hidden && it.field === field ? 1e6 : 0),
        learned: it.count > 0 || !!base?.learned,
        custom: it.custom,
        pinned: it.pinned || !!base?.pinned,
        tier: learnedNow ? 0 : (base?.tier ?? 2),
      });
    } else if (pool && it.field.startsWith(pool) && !POOL_SKIP.test(it.field.slice(pool.length)) && !it.hidden && it.count > 0) {
      const cur = pooled.get(key);
      if (cur) {
        cur.count += it.count;
        cur.last = Math.max(cur.last, it.lastUsed);
      } else pooled.set(key, { value: currentChipText(it.value), count: it.count, last: it.lastUsed, custom: it.custom });
    }
  }
  for (const [key, p] of pooled) {
    const own = byKey.get(key);
    if (own && own.tier <= 1) continue; // already learned in this field: it keeps its own place
    const recency = p.last ? Math.pow(0.5, (now - p.last) / HALF_LIFE_MS) : 0;
    // Curated wording wins over the learned spelling when both exist.
    byKey.set(key, {
      value: own?.value ?? p.value,
      score: (own ? own.score : 0.5) + p.count * 2 + recency * 4,
      learned: true,
      custom: own ? false : p.custom,
      pinned: false,
      tier: 1,
    });
  }

  if (opts.context?.length) {
    for (const s of byKey.values()) {
      let boost = 0;
      for (const ctx of opts.context) boost += pairBoost(state.pairs, field, s.value, ctx);
      s.score += Math.min(boost, 12) * 1.5;
    }
  }

  const list = [...byKey.values()].filter((s) => s.score > -1000 && !excluded.has(chipKey(s.value)));
  list.sort(pool ? (a, b) => a.tier - b.tier || b.score - a.score : (a, b) => b.score - a.score);
  const out: Suggestion[] = list.map(({ tier: _tier, ...s }) => s);
  return opts.limit ? out.slice(0, opts.limit) : out;
}

export function useSuggestions(field: string, presets: readonly string[], opts: RankOpts = {}) {
  const items = useLearning((s) => s.items);
  const pairs = useLearning((s) => s.pairs);
  return rank({ items, pairs }, field, presets, opts);
}

/** Pick the dentist's most frequent rationale for a plan value, if any. */
export function topWhy(state: Pick<LearningState, 'items'>, sp: string, label: string, value: string): string | null {
  const field = whyField(sp, label, value);
  let best: LearnedItem | null = null;
  for (const it of state.items.values()) if (it.field === field && !it.hidden && (!best || it.count > best.count)) best = it;
  return best?.value ?? null;
}
