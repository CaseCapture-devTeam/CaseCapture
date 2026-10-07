import type { OptionL10n, ToothMark, ToothOption, ToothOptionSide } from '@casecapture/shared';

/**
 * What the two tooth-option editors (the owner's console tab and the dentist's "Tooth chart" tab) share: one list-of-cards editor that
 * knows nothing about where the options are stored. Each screen turns its own data into `EditorNode`s and answers the editor's
 * `EditorActions` with its own pure operations.
 */

export type EditorSide = ToothOptionSide;

/**
 * Where a node comes from.
 *  - owner screen: `builtin` (shipped with the app), `published` (already in the owner's published tree), `new` (added in this draft);
 *  - dentist screen: `standard` (built-in or published by the owner: read-only for the dentist), `own` (made by this dentist).
 */
export type NodeOrigin = 'builtin' | 'published' | 'new' | 'standard' | 'own';

export interface EditorNode {
  id: string;
  /** 1 = a root, 3 = the deepest level. */
  depth: number;
  /** The node's path in the document (`toothOptions.plan.3.children.1`), the start of every field's `data-path` and issue path. */
  path: string;
  label: OptionL10n;
  short?: OptionL10n;
  /** The mark the node itself carries (not the one it inherits). */
  mark?: ToothMark;
  /** Hidden from the picker (the owner "retired" it, or the dentist hid it / retired their own). */
  retired: boolean;
  origin: NodeOrigin;
  /** Name, short name and mark can be changed. */
  editable: boolean;
  /** The option is retired by the standard itself (the owner): the dentist cannot bring it back here. */
  locked?: boolean;
  /** "Remove" is offered; otherwise only "Retire" / "Hide" (an option some case may hold is never deleted). */
  removable: boolean;
  /** A sub-option can be added under it (depth, count and total limits already looked at). */
  canAddChild: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  children: EditorNode[];
}

export interface NodeChange {
  label?: OptionL10n;
  /** `null` removes the short name. */
  short?: OptionL10n | null;
  /** `null` removes the mark (a sub-option then inherits its parent's). */
  mark?: ToothMark | null;
}

export interface EditorActions {
  onChange: (id: string, change: NodeChange) => void;
  /** `null` = a new root. */
  onAdd: (parentId: string | null) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  /** Only called for a node with `removable`. */
  onRemove: (id: string) => void;
  /** Retire / hide (true) or bring back (false). */
  onRetire: (id: string, retired: boolean) => void;
}

/** Builds the editor's nodes from a list of `ToothOption`s, deciding what each one may do through `describe`. */
export function nodesFrom(
  list: readonly ToothOption[],
  base: string,
  describe: (node: ToothOption, depth: number, index: number, siblings: number) => Pick<EditorNode, 'origin' | 'editable' | 'removable' | 'canAddChild' | 'canMoveUp' | 'canMoveDown'>,
  depth = 1,
): EditorNode[] {
  return list.map((n, i) => ({
    id: n.id,
    depth,
    path: `${base}.${i}`,
    label: n.label,
    ...(n.short ? { short: n.short } : {}),
    ...(n.mark ? { mark: n.mark } : {}),
    retired: n.retired === true,
    ...describe(n, depth, i, list.length),
    children: n.children?.length ? nodesFrom(n.children, `${base}.${i}.children`, describe, depth + 1) : [],
  }));
}
