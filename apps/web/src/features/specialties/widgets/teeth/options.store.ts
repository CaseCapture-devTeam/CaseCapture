/**
 * WHICH option tree the tooth charts use. Today it is always the built-in tree. The next two steps (the owner's published tree that
 * arrives through the content document, and the dentist's own options kept in My templates) only need to change the two functions
 * below; nothing else asks "which tree?".
 *
 *  - `effectiveToothTree(specialtyId)`: the tree the editor shows for a specialty (the pickers, the legends). It may be read inside a
 *    React render; a hook (`useToothTree`) wraps it so a later version can re-render when the dentist's options change.
 *  - `treeFor(c)`: the tree an export of this case reads (a pure function of the case, no React, no database). The tables, the pictures
 *    and the web page of the export all go through it, so what the editor showed is what the file says.
 */
import { useMemo } from 'react';
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from './builtinTree';

/** The tree the editor uses for this specialty: the picker's first-shown order and every option the dentist can choose. */
export function effectiveToothTree(_specialtyId?: string): ToothOptionTree {
  return BUILTIN_TREE;
}

/** The tree an export of this case reads. A case that holds an option the tree lacks still reads right: it carries its own label snapshot. */
export function treeFor(_c?: Partial<Pick<CaseRecord, 'specialty' | 'widgets'>>): ToothOptionTree {
  return BUILTIN_TREE;
}

/** `effectiveToothTree` for a component: the same tree on every render until the options change. */
export function useToothTree(specialtyId?: string): ToothOptionTree {
  return useMemo(() => effectiveToothTree(specialtyId), [specialtyId]);
}
