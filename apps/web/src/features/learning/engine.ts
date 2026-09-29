import { create } from 'zustand';
import { db, type LearnedItem, type PairItem } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';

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
    const id = idOf(field, v);
    const items = new Map(get().items);
    const prev = items.get(id);
    const item: LearnedItem = prev
      ? { ...prev, count: prev.count + 1, lastUsed: Date.now(), hidden: false }
      : {
          id,
          field,
          value: v,
          count: 1,
          lastUsed: Date.now(),
          custom: !presets.some((p) => p.toLowerCase() === v.toLowerCase()),
          pinned: false,
          hidden: false,
        };
    items.set(id, item);
    set({ items });
    void db.learned.put(item);
  },

  setFlag(field, value, flag, on) {
    const id = idOf(field, value);
    const items = new Map(get().items);
    const item: LearnedItem = items.get(id) ?? {
      id, field, value: value.trim(), count: 0, lastUsed: 0, custom: false, pinned: false, hidden: false,
    };
    const next = { ...item, [flag]: on };
    items.set(id, next);
    set({ items });
    void db.learned.put(next);
  },

  forget(field, value) {
    const id = idOf(field, value);
    const items = new Map(get().items);
    const it = items.get(id);
    if (!it) return;
    if (it.custom) {
      items.delete(id);
      void db.learned.delete(id);
    } else {
      // Built-in preset: keep it but reset its learned weight.
      const reset = { ...it, count: 0, lastUsed: 0, pinned: false };
      items.set(id, reset);
      void db.learned.put(reset);
    }
    set({ items });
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
  },

  async resetAll() {
    await Promise.all([db.learned.clear(), db.pairs.clear(), db.corrections.clear()]);
    set({ items: new Map(), pairs: new Map() });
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
export const whyField = (sp: string, label: string, value: string) =>
  `${sp}|why.${label.trim().toLowerCase()}.${value.trim().toLowerCase()}`;

/**
 * Rank suggestions for a field. Presets keep their curated order when nothing has been learned;
 * learned values (and those that co-occur with `context`) move ahead of them.
 */
export function rank(
  state: Pick<LearningState, 'items' | 'pairs'>,
  field: string,
  presets: readonly string[],
  opts: { exclude?: readonly string[]; context?: readonly string[]; limit?: number } = {},
): Suggestion[] {
  const now = Date.now();
  const excluded = new Set((opts.exclude ?? []).map((x) => x.trim().toLowerCase()));
  const byKey = new Map<string, Suggestion>();

  presets.forEach((p, i) => {
    byKey.set(p.toLowerCase(), { value: p, score: 1 - i * 0.001, learned: false, custom: false, pinned: false });
  });
  for (const it of state.items.values()) {
    if (it.field !== field) continue;
    const key = it.value.toLowerCase();
    const base = byKey.get(key);
    const recency = it.lastUsed ? Math.pow(0.5, (now - it.lastUsed) / HALF_LIFE_MS) : 0;
    const s: Suggestion = {
      value: base?.value ?? it.value,
      score: (base?.score ?? 0.5) + it.count * 2 + recency * 4 + (it.pinned ? 1000 : 0) - (it.hidden ? 1e6 : 0),
      learned: it.count > 0,
      custom: it.custom,
      pinned: it.pinned,
    };
    byKey.set(key, s);
  }

  if (opts.context?.length) {
    for (const s of byKey.values()) {
      const me = qual(field, s.value);
      let boost = 0;
      for (const ctx of opts.context) boost += state.pairs.get(pairId(me, ctx)) ?? 0;
      s.score += Math.min(boost, 12) * 1.5;
    }
  }

  const list = [...byKey.values()].filter((s) => s.score > -1000 && !excluded.has(s.value.toLowerCase()));
  list.sort((a, b) => b.score - a.score);
  return opts.limit ? list.slice(0, opts.limit) : list;
}

export function useSuggestions(
  field: string,
  presets: readonly string[],
  opts: { exclude?: readonly string[]; context?: readonly string[]; limit?: number } = {},
) {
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
