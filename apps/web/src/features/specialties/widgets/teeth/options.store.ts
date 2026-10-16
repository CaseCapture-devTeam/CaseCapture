/**
 * WHICH option tree the tooth charts use. Three layers, the later one on top:
 *   1. the tree built into the app (`builtinTree.ts`, plus the whole-mouth treatments: `appTree.ts`),
 *   2. the one the owner published in the content document (`standardToothTree`),
 *   3. this dentist's own options and hidden ones, with what each specialty shows first (`mine.store.ts`, My templates > Tooth chart).
 * Nothing else asks "which tree?": the pickers, the charts, the legends, the plan chips and every export go through the functions below.
 *
 *  - `effectiveToothTree(specialtyId)`: the tree the editor shows for a specialty (the pickers, the legends). Read inside a React render,
 *    through `useToothTree`, which draws again when the published content or the dentist's options change.
 *  - `treeFor(c)`: the tree an export of this case reads (a pure read of the stores, no React, no database access). The tables, the pictures
 *    and the web page of the export all go through it, so what the editor showed is what the file says. A case that holds an option the
 *    tree lacks (another device's own option, one that was retired or whose settings are gone) still reads right: it carries its own label
 *    snapshot (`labels`), which the models and the drawing fall back to.
 *
 * This file imports the built-in tree, so it lives in the tooth chart's own download (the first download only holds `mine.store.ts`).
 */
import { useMemo } from 'react';
import { mergeTrees, withoutUntouchedFirst, type ContentDoc, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import { useContent } from '@/features/content/store';
import { standardToothTree } from '@/features/content/merge';
import { isMyToothOptionsEmpty, overlayOf, wholeOf, type MyToothOptions } from '../toothOptionsConfig';
import { APP_BASE_TREE } from './appTree';
import { wholeRootsOf } from './mouthItems';
import { LEGACY_FIRST_BY_SPECIALTY } from './builtinLegacy';
import { useToothOptions } from './mine.store';

export { useToothOptions } from './mine.store';

/** The standard tree (built-in + published) with a dentist's changes on top. One result per (document, copy of the dentist's options). */
const NO_DOC = {} as ContentDoc;
const cache = new WeakMap<ContentDoc, WeakMap<MyToothOptions, ToothOptionTree>>();
export function effectiveTreeOf(doc: ContentDoc | null | undefined, mine: MyToothOptions | null | undefined): ToothOptionTree {
  const std = standardToothTree(doc, APP_BASE_TREE);
  if (!mine || isMyToothOptionsEmpty(mine)) return std;
  const key = doc ?? NO_DOC;
  let per = cache.get(key);
  if (!per) {
    per = new WeakMap();
    cache.set(key, per);
  }
  let tree = per.get(mine);
  if (!tree) {
    const overlay = overlayOf(mine);
    // a "shown first" list the dentist saved that is still the old built-in one was never a choice: the current built-in list shows
    tree = overlay ? mergeTrees(std, overlay.firstBySpecialty ? { ...overlay, firstBySpecialty: withoutUntouchedFirst(overlay.firstBySpecialty, LEGACY_FIRST_BY_SPECIALTY) } : overlay) : std;
    // his own whole-mouth treatments are roots of the same plan tree (scope: whole mouth), so both pop-ups list them in "My own"
    const whole = wholeRootsOf(wholeOf(mine)).filter((w) => !tree!.plan.some((n) => n.id === w.id));
    if (whole.length) tree = { ...tree, plan: [...tree.plan, ...whole] };
    per.set(mine, tree);
  }
  return tree;
}

const nowTree = (): ToothOptionTree => effectiveTreeOf(useContent.getState().doc, useToothOptions.getState().mine);

/** The tree the editor uses for this specialty: the picker's first-shown order and every option the dentist can choose. */
export function effectiveToothTree(_specialtyId?: string): ToothOptionTree {
  return nowTree();
}

/** The tree an export of this case reads. A case that holds an option the tree lacks still reads right: it carries its own label snapshot. */
export function treeFor(_c?: Partial<Pick<CaseRecord, 'specialty' | 'widgets'>>): ToothOptionTree {
  return nowTree();
}

/** `effectiveToothTree` for a component: the same tree on every render until the published content or the dentist's options change. */
export function useToothTree(specialtyId?: string): ToothOptionTree {
  const doc = useContent((s) => s.doc);
  const mine = useToothOptions((s) => s.mine);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the specialty does not change the tree (each specialty's first-shown lists are inside it)
  return useMemo(() => effectiveTreeOf(doc, mine), [doc, mine, specialtyId]);
}
