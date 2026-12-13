/**
 * "Add your own" inside the tooth pop-up: the pure rules of the small form (what a draft is, what makes it valid, the six colours and the eight
 * plain shapes it offers) and the one place that writes a new or changed item into the dentist's own list (`mine.store.ts`, the same list
 * My templates > Tooth chart edits). Nothing here is React.
 *
 * An item made here is an own ROOT of the chart it was made in, named once (the same text is its English and its Arabic name, like the dentist
 * variant of My templates), with a mark of letters or one of the plain shapes. A chart that holds it carries its name and mark in its own label
 * snapshot, so it reads right on another device and in every export.
 */
import {
  BADGE_RE,
  GENERIC_SHAPES,
  TOOTH_OPTION_LIMITS,
  walkOrder,
  type MarkColorId,
  type MarkShape,
  type ToothMark,
  type ToothOption,
  type ToothOptionSide,
} from '@casecapture/shared';
import { newOptionId } from '@/features/toothOptions/ids';
import { suggestBadge } from '@/features/toothOptions/markBits';
import { MY_TOOTH_OPTION_LIMITS, addOwn, canAddOwn, canAddWhole, changeOwn, retireOwn, retireWhole, setWhole, validateMyToothOptions, wholeOf, type MyToothOptions } from '../toothOptionsConfig';
import { effectiveToothTree } from './options.store';
import { useToothOptions } from './mine.store';

/** The six colours the form offers: clearly different in light and dark and in print (red, amber, green, teal, violet, slate). */
export const OWN_COLORS: readonly MarkColorId[] = ['red', 'amber', 'green', 'cyan', 'violet', 'slate'];
/** The plain shapes (they mean nothing by themselves), in the order the form shows them. */
export const OWN_SHAPES: readonly MarkShape[] = GENERIC_SHAPES;
export const OWN_NAME_MAX = TOOTH_OPTION_LIMITS.label;
export const OWN_BADGE_MAX = TOOTH_OPTION_LIMITS.badge;

export interface OwnDraft {
  name: string;
  kind: 'badge' | 'shape';
  /** Letters or digits (kept while the dentist looks at the shapes). */
  badge: string;
  shape: MarkShape;
  color: MarkColorId;
  /** The dentist typed the letters themselves: the name no longer suggests them. */
  badgeTouched: boolean;
}

export type OwnProblem = 'name' | 'badge' | 'limit' | 'invalid' | 'blocked';

export const emptyDraft = (): OwnDraft => ({ name: '', kind: 'badge', badge: '', shape: 'dot', color: 'cyan', badgeTouched: false });

/** The draft of an item that exists already (the pencil): its name, mark and colour. */
export function draftOf(node: ToothOption): OwnDraft {
  const name = node.label.en || node.label.ar;
  const mark = node.mark;
  const color = (mark?.color ?? 'cyan') as MarkColorId;
  if (mark && 'badge' in mark) return { name, kind: 'badge', badge: mark.badge, shape: 'dot', color, badgeTouched: true };
  return { name, kind: 'shape', badge: suggestBadge(name), shape: mark && 'shape' in mark ? mark.shape : 'dot', color, badgeTouched: false };
}

export const markOfDraft = (d: OwnDraft): ToothMark => (d.kind === 'badge' ? { badge: d.badge.trim(), color: d.color } : { shape: d.shape, color: d.color });

/** The letters the name suggests (none while the name is empty). */
export const suggestFor = (name: string): string => (name.trim() ? suggestBadge(name) : '');

/** What is wrong with the draft itself (the list's own rules come later, when it is saved). */
export function checkDraft(d: OwnDraft): OwnProblem | null {
  const name = d.name.trim();
  if (!name || name.length > OWN_NAME_MAX) return 'name';
  if (d.kind === 'badge' && !BADGE_RE.test(d.badge.trim())) return 'badge';
  return null;
}

/** The own ROOTS of one chart, in the order they were made. */
export const ownRootIds = (m: MyToothOptions, side: ToothOptionSide): string[] => m[side].filter((o) => !o.id.includes('.')).map((o) => o.id);

const idsOf = (list: readonly ToothOption[]): string[] => walkOrder(list);
const issueKey = (i: { path: string; code: string }) => `${i.path}|${i.code}`;

export type SaveResult = { ok: true; id: string } | { ok: false; problem: OwnProblem };

/**
 * Add the draft as a new own root (`editId` undefined), or change the own root `editId`. The list is checked BEFORE it changes: a draft that
 * would break a rule adds nothing. Works offline: the list is kept on this device and travels with the library later, as always.
 */
export function saveOwnItem(side: ToothOptionSide, draft: OwnDraft, editId?: string): SaveResult {
  const problem = checkDraft(draft);
  if (problem) return { ok: false, problem };
  const store = useToothOptions.getState();
  const before = store.mine;
  if (!editId && !canAddOwn(before, side)) return { ok: false, problem: 'limit' };
  const tree = effectiveToothTree();
  const taken = new Set([...idsOf(tree.findings), ...idsOf(tree.plan), ...before.findings.map((o) => o.id), ...before.plan.map((o) => o.id)]);
  const id = editId ?? newOptionId(taken);
  const name = draft.name.trim();
  const change = { label: { en: name, ar: name }, mark: markOfDraft(draft) };
  const make = (m: MyToothOptions, at: number): MyToothOptions => changeOwn(editId ? m : addOwn(m, side, id, at), side, id, change, at);
  // another item of the dentist's is still unfinished (My templates): nothing would be saved, so say so instead of pretending
  const was = validateMyToothOptions(before);
  if (was.length) return { ok: false, problem: 'blocked' };
  if (validateMyToothOptions(make(before, Date.now())).length) return { ok: false, problem: 'invalid' };
  store.edit(make);
  // the store keeps what it could not accept in `issues`; nothing here should ever reach it, but never leave a half-added item behind
  const after = useToothOptions.getState();
  if (after.issues.some((i) => !was.some((w) => issueKey(w) === issueKey(i)))) {
    store.edit(() => before);
    return { ok: false, problem: 'invalid' };
  }
  return { ok: true, id };
}

/** "Stop offering it": the item leaves the picker; a tooth that holds it keeps drawing it. */
export function retireOwnItem(side: ToothOptionSide, id: string): void {
  useToothOptions.getState().edit((m, at) => retireOwn(m, side, id, true, at));
}

export const ownLimit = (): number => MY_TOOTH_OPTION_LIMITS.active;

/**
 * The same for a treatment of the problems that are NOT on a tooth (Plan > Other problems > Choose a treatment): a new own item of the dentist's list (`whole`), named once, with a mark and
 * the plan row it goes in (`row`: its label, as the plan names it). `editId` changes one that exists. Returns the new item's id.
 */
export function saveWholeItem(draft: OwnDraft, row: string, editId?: string): SaveResult {
  const problem = checkDraft(draft);
  if (problem) return { ok: false, problem };
  const store = useToothOptions.getState();
  const before = store.mine;
  if (!editId && !canAddWhole(before)) return { ok: false, problem: 'limit' };
  const taken = new Set([...idsOf(effectiveToothTree().plan), ...before.plan.map((o) => o.id), ...before.findings.map((o) => o.id), ...wholeOf(before).map((o) => o.id)]);
  const id = editId ?? newOptionId(taken);
  const name = draft.name.trim();
  const retired = !!editId && !!wholeOf(before).find((o) => o.id === editId)?.retired;
  const entry = { id, label: { en: name, ar: name }, mark: markOfDraft(draft), ...(row.trim() ? { row: row.trim().slice(0, OWN_NAME_MAX) } : {}), ...(retired ? { retired: true as const } : {}) };
  if (validateMyToothOptions(before).length) return { ok: false, problem: 'blocked' };
  const next = setWhole(before, entry, Date.now());
  if (validateMyToothOptions(next).length) return { ok: false, problem: 'invalid' };
  store.edit(() => next);
  return { ok: true, id };
}

/** "Stop offering it": a whole-mouth item leaves the pop-up; a case that holds its words keeps them. */
export function retireWholeItem(id: string): void {
  useToothOptions.getState().edit((m, at) => retireWhole(m, id, true, at));
}
