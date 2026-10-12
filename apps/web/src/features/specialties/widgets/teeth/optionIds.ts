/**
 * What the two chart models (findings and plan) share about option ids: reading a list of ids tolerantly, ranking by the tree, keeping
 * no option together with its own ancestor or descendant, the label snapshot a chart carries for options outside the built-in tree, and the "which teeth hold what"
 * grouping. Pure; no React. The built-in tree is the default everywhere a tree is optional, so a call without one reads like it always did.
 */
import {
  TOOTH_OPTION_ID_RE,
  TOOTH_OPTION_LIMITS,
  ancestorsOf,
  isRelated,
  cleanMark,
  flattenTree,
  optionLabel,
  parseToothLabels,
  pathLabels,
  plainOptionLabels,
  rootOf,
  walkOrder,
  type ToothMark,
  type ToothOption,
  type ToothOptionLabels,
} from '@casecapture/shared';
import type { L10n } from '../schema';
import { BUILTIN_TREE } from './builtinTree';

export type OptionSide = 'findings' | 'plan';

const BUILTIN_IDS: Record<OptionSide, ReadonlySet<string>> = {
  findings: new Set(walkOrder(BUILTIN_TREE.findings)),
  plan: new Set(walkOrder(BUILTIN_TREE.plan)),
};
/** Is this id part of the built-in tree (so it needs no label snapshot)? */
export const isBuiltinId = (side: OptionSide, id: string): boolean => BUILTIN_IDS[side].has(id);

const indexCache = new WeakMap<readonly ToothOption[], Map<string, ToothOption>>();
/** id → option, for one list of roots (cached per list, so drawing a chart does not walk the tree for every tooth). */
export function indexOf(nodes: readonly ToothOption[]): Map<string, ToothOption> {
  let m = indexCache.get(nodes);
  if (!m) {
    m = new Map(flattenTree(nodes).map((f) => [f.id, f.node]));
    indexCache.set(nodes, m);
  }
  return m;
}

const rankCache = new WeakMap<readonly ToothOption[], Map<string, number>>();
function rankMap(nodes: readonly ToothOption[]): Map<string, number> {
  let m = rankCache.get(nodes);
  if (!m) {
    m = new Map(walkOrder(nodes).map((id, i) => [id, i]));
    rankCache.set(nodes, m);
  }
  return m;
}

/**
 * The rank of an id: its place in the tree walk. An id the tree does not know sorts right after its root (or, when even the root is
 * unknown, after every known option), then alphabetically, so the order is the same on every device.
 */
export function makeRank(nodes: readonly ToothOption[]): (id: string) => number {
  const m = rankMap(nodes);
  const rank = (id: string): number => {
    const known = m.get(id);
    if (known !== undefined) return known;
    const root = m.get(rootOf(id));
    return root === undefined ? m.size + 1 : root + 0.5;
  };
  return rank;
}

export function sortIds(nodes: readonly ToothOption[], ids: readonly string[]): string[] {
  const rank = makeRank(nodes);
  return [...ids].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * A stored list of ids → a clean, ranked list: ids that look like option ids stay (even ones the tree does not know), repeats go, and a
 * tooth never holds an option together with its own ancestor or descendant (the deeper one stays).
 */
export function readIds(raw: unknown, nodes: readonly ToothOption[]): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const ids = [...new Set(list.filter((x): x is string => typeof x === 'string' && TOOTH_OPTION_ID_RE.test(x)))];
  const kept = ids.filter((a) => !ids.some((b) => b !== a && b.startsWith(`${a}.`)));
  return sortIds(nodes, kept);
}

/**
 * Add one id to a tooth's list. A tooth never holds an option together with its own ancestor or descendant (that would count the same
 * thing twice), so those go; siblings stay (mesial AND distal caries, "with bone graft" AND "with sinus lift").
 */
export function withId(nodes: readonly ToothOption[], current: readonly string[], id: string): string[] {
  return sortIds(nodes, [...current.filter((x) => !isRelated(x, id)), id]);
}

/** Is `id` held, or one of its descendants? (A root "holds" its whole branch.) */
export const holdsBranch = (current: readonly string[], id: string): boolean => current.some((x) => x === id || x.startsWith(`${id}.`));

/** Does a tooth's list contain exactly this id? */
export const holdsId = (current: readonly string[], id: string): boolean => current.includes(id);

/** The snapshot to carry for `id` and every one of its ancestors that is outside the built-in tree and known to `nodes`. */
export function snapshotFor(side: OptionSide, nodes: readonly ToothOption[], id: string): ToothOptionLabels {
  const index = indexOf(nodes);
  const out: ToothOptionLabels = {};
  for (const a of ancestorsOf(id)) {
    if (isBuiltinId(side, a)) continue;
    const node = index.get(a);
    if (!node) continue;
    const l = node.short ?? node.label;
    out[a] = { en: l.en, ar: l.ar, ...(node.mark ? { mark: node.mark } : {}) };
  }
  return out;
}

/** The label snapshot kept for the ids a chart really holds (outside the built-in tree); nothing else stays. */
export function pruneLabels(side: OptionSide, labels: ToothOptionLabels | undefined, inUse: Iterable<string>): ToothOptionLabels | undefined {
  if (!labels) return undefined;
  const needed = new Set<string>();
  for (const id of inUse) for (const a of ancestorsOf(id)) if (!isBuiltinId(side, a)) needed.add(a);
  const out: ToothOptionLabels = {};
  for (const [id, v] of Object.entries(labels)) if (needed.has(id)) out[id] = v;
  return Object.keys(out).length ? out : undefined;
}

/** Read a stored snapshot: only ids in use and outside the built-in tree stay. */
export function readLabels(side: OptionSide, raw: unknown, inUse: Iterable<string>): ToothOptionLabels | undefined {
  const needed = new Set<string>();
  for (const id of inUse) for (const a of ancestorsOf(id)) if (!isBuiltinId(side, a)) needed.add(a);
  const got = parseToothLabels(raw, needed);
  return Object.keys(got).length ? got : undefined;
}

/** Merge a snapshot into a chart's (the newest wins), keeping the limit. */
export function addLabels(labels: ToothOptionLabels | undefined, add: ToothOptionLabels): ToothOptionLabels | undefined {
  const next = { ...(labels ?? {}), ...add };
  const keys = Object.keys(next);
  if (!keys.length) return undefined;
  if (keys.length > TOOTH_OPTION_LIMITS.snapshotLabels) for (const k of keys.slice(0, keys.length - TOOTH_OPTION_LIMITS.snapshotLabels)) delete next[k];
  return next;
}

/** The mark an id carries on its own: the tree's, else the chart's snapshot (an option this device does not know). */
export function ownMark(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string): ToothMark | undefined {
  const node = indexOf(nodes).get(id);
  if (node) return node.mark;
  return cleanMark(labels?.[id]?.mark);
}

/** The names of an id for summaries: `label` is the full name for a root and the path for a child; `short` and `path` are the path. */
export function namesOf(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, id: string): { label: L10n; short: L10n; path: L10n; plain: L10n } {
  const path = pathLabels(nodes, labels, id);
  const root = !id.includes('.');
  // `plain` is how a dentist says it on its own ("Calculus", "Stains"): the problem chips, rows and summaries print it where they used to print the path
  return { label: root ? optionLabel(nodes, labels, id) : path, short: path, path, plain: plainOptionLabels(nodes, labels, id) };
}

/** The ids in use across teeth, ranked, each with the teeth (in the order given) that hold it. */
export function groupByOption(nodes: readonly ToothOption[], teeth: readonly string[], idsOf: (tooth: string) => readonly string[]): { id: string; teeth: string[] }[] {
  const by = new Map<string, string[]>();
  for (const t of teeth) for (const id of idsOf(t)) by.set(id, [...(by.get(id) ?? []), t]);
  return sortIds(nodes, [...by.keys()]).map((id) => ({ id, teeth: by.get(id)! }));
}
