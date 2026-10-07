import { TOOTH_OPTION_LIMITS, TOOTH_OPTION_MAX_DEPTH, depthOf, flattenTree, parentOf, rootOf, type ToothMark, type ToothOption, type ToothOptionSide, type ToothOptionTree } from '@casecapture/shared';
import type { NodeChange } from '@/features/toothOptions/types';
import { moveItem } from './chips';

/**
 * Pure edits of the owner's tooth-option tree (the console tab). Every function returns a new tree and never changes its input.
 * A node that ships with the app, or is already published, can only be RETIRED (hidden from the picker): a saved case may hold its id.
 * Only a node added in the current draft can be removed.
 */

type Side = ToothOptionSide;

function mapNode(list: readonly ToothOption[], id: string, fn: (n: ToothOption) => ToothOption): ToothOption[] {
  return list.map((n) => {
    if (n.id === id) return fn(n);
    if (n.children?.length && id.startsWith(`${n.id}.`)) return { ...n, children: mapNode(n.children, id, fn) };
    return n;
  });
}

const withSide = (tree: ToothOptionTree, side: Side, list: ToothOption[]): ToothOptionTree => ({ ...tree, [side]: list });

/** Every id of one chart. */
export const idsOf = (tree: ToothOptionTree, side: Side): Set<string> => new Set(flattenTree(tree[side]).map((f) => f.id));

/** The options of one chart counted (roots and sub-options). */
export const countOf = (tree: ToothOptionTree, side: Side): number => flattenTree(tree[side]).length;

export function findNode(list: readonly ToothOption[], id: string): ToothOption | undefined {
  return flattenTree(list).find((f) => f.id === id)?.node;
}

/** Can a sub-option (or, with no `id`, a root) be added? */
export function canAdd(tree: ToothOptionTree, side: Side, id?: string): boolean {
  if (countOf(tree, side) >= TOOTH_OPTION_LIMITS.perTree) return false;
  if (!id) return tree[side].length < TOOTH_OPTION_LIMITS.roots;
  const node = findNode(tree[side], id);
  return !!node && depthOf(id) < TOOTH_OPTION_MAX_DEPTH && (node.children?.length ?? 0) < TOOTH_OPTION_LIMITS.children;
}

/** Add an option with the given (new) id at the end of its level. Its name is empty until the owner types it; a new root starts with a plain dot. */
export function addOption(tree: ToothOptionTree, side: Side, id: string): ToothOptionTree {
  const parent = parentOf(id);
  const fresh: ToothOption = { id, label: { en: '', ar: '' }, ...(parent ? {} : { mark: { shape: 'dot' } as ToothMark }) };
  if (!parent) return withSide(tree, side, [...tree[side], fresh]);
  return withSide(tree, side, mapNode(tree[side], parent, (n) => ({ ...n, children: [...(n.children ?? []), fresh] })));
}

export function changeOption(tree: ToothOptionTree, side: Side, id: string, change: NodeChange): ToothOptionTree {
  return withSide(
    tree,
    side,
    mapNode(tree[side], id, (n) => {
      const next: ToothOption = { ...n };
      if (change.label) next.label = change.label;
      if (change.short === null) delete next.short;
      else if (change.short) next.short = change.short;
      if (change.mark === null) delete next.mark;
      else if (change.mark) next.mark = change.mark;
      return next;
    }),
  );
}

export function retireOption(tree: ToothOptionTree, side: Side, id: string, retired: boolean): ToothOptionTree {
  return withSide(
    tree,
    side,
    mapNode(tree[side], id, (n) => {
      const { retired: _old, ...rest } = n;
      return retired ? { ...rest, retired: true } : rest;
    }),
  );
}

/** Move an option one place among its siblings. */
export function moveOption(tree: ToothOptionTree, side: Side, id: string, dir: -1 | 1): ToothOptionTree {
  const parent = parentOf(id);
  const shift = (list: readonly ToothOption[]): ToothOption[] => {
    const at = list.findIndex((n) => n.id === id);
    return at < 0 ? [...list] : moveItem([...list], at, dir);
  };
  if (!parent) return withSide(tree, side, shift(tree[side]));
  return withSide(tree, side, mapNode(tree[side], parent, (n) => ({ ...n, children: shift(n.children ?? []) })));
}

/** Remove an option with everything under it (the screen only offers this for an option added in this draft). */
export function removeOption(tree: ToothOptionTree, side: Side, id: string): ToothOptionTree {
  const parent = parentOf(id);
  const drop = (list: readonly ToothOption[]) => list.filter((n) => n.id !== id);
  if (!parent) return withSide(tree, side, drop(tree[side]));
  return withSide(
    tree,
    side,
    mapNode(tree[side], parent, (n) => {
      const kids = drop(n.children ?? []);
      const { children: _old, ...rest } = n;
      return kids.length ? { ...rest, children: kids } : rest;
    }),
  );
}

/** The options that must never be removed: those built into the app and those the owner has already published. */
export const protectedIds = (builtin: ToothOptionTree, published: ToothOptionTree | undefined, side: Side): Set<string> =>
  new Set([...idsOf(builtin, side), ...(published ? idsOf(published, side) : [])]);

/** The root ids a specialty shows first for one chart. */
export const firstShown = (tree: ToothOptionTree, specialty: string, side: Side): string[] => [...(tree.firstBySpecialty[specialty]?.[side] ?? [])];

/** Set the first-shown root ids of one specialty and chart (an empty list falls back to the built-in order, which a plain removal cannot express: it stays as an empty list). */
export function setFirstShown(tree: ToothOptionTree, specialty: string, side: Side, ids: readonly string[]): ToothOptionTree {
  const roots = new Set(tree[side].map((n) => n.id));
  const clean = [...new Set(ids)].filter((id) => roots.has(id) && rootOf(id) === id);
  return { ...tree, firstBySpecialty: { ...tree.firstBySpecialty, [specialty]: { ...tree.firstBySpecialty[specialty], [side]: clean } } };
}

/** Put one specialty's first-shown list back the way `reference` (the built-in tree) has it. */
export function resetFirstShown(tree: ToothOptionTree, reference: ToothOptionTree, specialty: string, side: Side): ToothOptionTree {
  return setFirstShown(tree, specialty, side, reference.firstBySpecialty[specialty]?.[side] ?? []);
}

/** Do two trees say the same thing? (Key order never matters.) */
export function sameTree(a: ToothOptionTree, b: ToothOptionTree): boolean {
  const stable = (x: unknown): string =>
    JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) : v));
  return stable(a) === stable(b);
}
