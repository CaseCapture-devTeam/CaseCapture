import { describe, expect, it } from 'vitest';
import { flattenTree, mergeTrees, pathLabel } from '@casecapture/shared';
import { BUILTIN_TREE } from './teeth/builtinTree';
import {
  MY_TOOTH_OPTION_LIMITS,
  activeCount,
  addOwn,
  canAddOwn,
  changeOwn,
  emptyMyToothOptions,
  hasMyToothOptions,
  isHidden,
  issueMapOf,
  newerOf,
  overlayOf,
  parseMyToothOptions,
  resetAll,
  resetFirst,
  retireOwn,
  setFirst,
  setHidden,
  validateMyToothOptions,
  type MyToothOptions,
} from './toothOptionsConfig';

/** The pure rules behind My templates > Tooth chart. */

const l = (x: string, ar = x) => ({ en: x, ar });
const T0 = 1_790_000_000_000;
const base = (): MyToothOptions => emptyMyToothOptions();
const named = (m: MyToothOptions, side: 'findings' | 'plan', id: string, name: string, at = T0) => changeOwn(addOwn(m, side, id, at), side, id, { label: l(name) }, at + 1);
const effective = (m: MyToothOptions) => mergeTrees(BUILTIN_TREE, overlayOf(m));

describe('own options on top of the standard tree', () => {
  it('an own root is appended after the standard roots, with its name and mark', () => {
    let m = named(base(), 'plan', 'u_aaaaaaa1', 'Splint');
    m = changeOwn(m, 'plan', 'u_aaaaaaa1', { mark: { badge: 'SP', color: 'violet' } }, T0 + 5);
    const tree = effective(m);
    expect(tree.plan.at(-1)).toMatchObject({ id: 'u_aaaaaaa1', label: l('Splint'), mark: { badge: 'SP', color: 'violet' } });
    expect(tree.plan.slice(0, -1).map((n) => n.id)).toEqual(BUILTIN_TREE.plan.map((n) => n.id));
    expect(tree.findings).toEqual(BUILTIN_TREE.findings);
  });

  it('an own sub-option of a built-in option joins its parent, and a sub-option of an own option joins that', () => {
    let m = named(base(), 'plan', 'crown.u_aaaaaaa2', 'Gold crown');
    m = named(m, 'plan', 'u_aaaaaaa3', 'Splint');
    m = named(m, 'plan', 'u_aaaaaaa3.u_aaaaaaa4', 'Night splint');
    const tree = effective(m);
    const crown = tree.plan.find((n) => n.id === 'crown')!;
    expect(crown.children!.at(-1)).toMatchObject({ id: 'crown.u_aaaaaaa2', label: l('Gold crown') });
    expect(crown.children!.length).toBe(BUILTIN_TREE.plan.find((n) => n.id === 'crown')!.children!.length + 1);
    expect(pathLabel(tree.plan, undefined, 'u_aaaaaaa3.u_aaaaaaa4', 'en')).toBe('Splint · Night splint');
    // the parent's own label survives (a bare patch does not rename it)
    expect(crown.label).toEqual(BUILTIN_TREE.plan.find((n) => n.id === 'crown')!.label);
  });

  it('an option without a name yet is not offered (nor anything under it), but the editor view shows it', () => {
    let m = addOwn(base(), 'plan', 'u_aaaaaaa5', T0);
    m = named(m, 'plan', 'u_aaaaaaa5.u_aaaaaaa6', 'Child');
    expect(effective(m).plan.some((n) => n.id === 'u_aaaaaaa5')).toBe(false);
    const view = mergeTrees(BUILTIN_TREE, overlayOf(m, { includeUnnamed: true }));
    expect(view.plan.some((n) => n.id === 'u_aaaaaaa5')).toBe(true);
  });

  it('hiding a standard option marks it retired in ITS chart only (the two charts may share an id)', () => {
    const shared = flattenTree(BUILTIN_TREE.findings).map((f) => f.id).find((id) => id.includes('.') && flattenTree(BUILTIN_TREE.plan).some((p) => p.id === id));
    const id = shared ?? 'crown.zirconia';
    const m = setHidden(base(), 'plan', id, true, T0);
    const tree = effective(m);
    expect(flattenTree(tree.plan).find((f) => f.id === id)!.node.retired).toBe(true);
    if (flattenTree(BUILTIN_TREE.findings).some((f) => f.id === id)) expect(flattenTree(tree.findings).find((f) => f.id === id)!.node.retired).toBeUndefined();
    expect(isHidden(m, 'plan', id)).toBe(true);
    expect(isHidden(m, 'findings', id)).toBe(false);
    expect(setHidden(m, 'plan', id, true, T0 + 9)).toBe(m); // nothing changes
    expect(effective(setHidden(m, 'plan', id, false, T0 + 10)).plan).toEqual(BUILTIN_TREE.plan);
  });

  it('hiding every sub-option of a node does not reorder them', () => {
    const kids = BUILTIN_TREE.plan.find((n) => n.id === 'crown')!.children!;
    let m = base();
    for (const k of [...kids].reverse()) m = setHidden(m, 'plan', k.id, true, T0);
    const merged = effective(m).plan.find((n) => n.id === 'crown')!.children!;
    expect(merged.map((c) => c.id)).toEqual(kids.map((c) => c.id));
    expect(merged.every((c) => c.retired)).toBe(true);
  });

  it('a retired own option stays in the tree, retired (a tooth may hold it)', () => {
    let m = named(base(), 'plan', 'u_aaaaaaa7', 'Old thing');
    m = retireOwn(m, 'plan', 'u_aaaaaaa7', true, T0 + 9);
    expect(effective(m).plan.find((n) => n.id === 'u_aaaaaaa7')).toMatchObject({ retired: true, label: l('Old thing') });
    expect(effective(retireOwn(m, 'plan', 'u_aaaaaaa7', false, T0 + 10)).plan.find((n) => n.id === 'u_aaaaaaa7')!.retired).toBeUndefined();
  });

  it('first-shown lists of the dentist win per specialty and chart; the rest keep the standard', () => {
    const m = setFirst(base(), 'ortho', 'plan', ['observe', 'extraction'], T0);
    const tree = effective(m);
    expect(tree.firstBySpecialty.ortho!.plan).toEqual(['observe', 'extraction']);
    expect(tree.firstBySpecialty.ortho!.findings).toEqual(BUILTIN_TREE.firstBySpecialty.ortho!.findings);
    expect(tree.firstBySpecialty.endo).toEqual(BUILTIN_TREE.firstBySpecialty.endo);
    const back = resetFirst(m, 'ortho', 'plan', T0 + 1);
    expect(back.firstBySpecialty).toEqual({});
    expect(effective(back).firstBySpecialty.ortho).toEqual(BUILTIN_TREE.firstBySpecialty.ortho);
  });

  it('an empty set changes nothing at all', () => {
    expect(overlayOf(base())).toBeUndefined();
    expect(overlayOf(null)).toBeUndefined();
  });
});

describe('changing', () => {
  it('moves the time forward on every change, and never goes back', () => {
    const m = addOwn(base(), 'plan', 'u_aaaaaaa8', T0);
    expect(m.updatedAt).toBe(T0);
    expect(changeOwn(m, 'plan', 'u_aaaaaaa8', { label: l('x') }, T0 - 500).updatedAt).toBe(T0 + 1);
  });

  it('a new root starts with a plain dot, a new sub-option inherits (no mark)', () => {
    expect(addOwn(base(), 'plan', 'u_aaaaaaa9', T0).plan[0]!.mark).toEqual({ shape: 'dot' });
    expect(addOwn(base(), 'plan', 'crown.u_aaaaaaaa', T0).plan[0]!.mark).toBeUndefined();
  });

  it('changes the name, the short name and the mark, and can take the short name and the mark away', () => {
    let m = named(base(), 'findings', 'u_bbbbbbb1', 'Erosion');
    m = changeOwn(m, 'findings', 'u_bbbbbbb1', { short: l('ero'), mark: { shape: 'star', color: 'red' } }, T0 + 5);
    expect(m.findings[0]).toMatchObject({ short: l('ero'), mark: { shape: 'star', color: 'red' } });
    m = changeOwn(m, 'findings', 'u_bbbbbbb1', { short: null, mark: null }, T0 + 6);
    expect(m.findings[0]!.short).toBeUndefined();
    expect(m.findings[0]!.mark).toBeUndefined();
  });

  it('a reset empties everything but still moves the time on (so other devices take it)', () => {
    let m = named(base(), 'plan', 'u_bbbbbbb2', 'x');
    m = setHidden(m, 'plan', 'crown.zirconia', true, T0 + 3);
    const r = resetAll(m, T0 + 4);
    expect(r).toMatchObject({ findings: [], plan: [], hidden: [], firstBySpecialty: {} });
    expect(r.updatedAt).toBeGreaterThan(m.updatedAt);
    expect(hasMyToothOptions(r)).toBe(true);
    expect(overlayOf(r)).toBeUndefined();
  });

  it('keeps the newer of two copies as a whole', () => {
    const a = { ...base(), updatedAt: 5, hidden: ['plan:crown'] };
    const b = { ...base(), updatedAt: 9 };
    expect(newerOf(a, b)).toBe(b);
    expect(newerOf(b, a)).toBe(b);
    expect(newerOf(a, base())).toBe(a);
    expect(newerOf(base(), null)).toBeNull();
  });
});

describe('limits', () => {
  it('allows 40 active own options per chart; a retired one gives its place back; the charts count apart', () => {
    let m = base();
    for (let i = 0; i < MY_TOOTH_OPTION_LIMITS.active; i++) m = named(m, 'plan', `u_${String(i).padStart(8, '0')}`, `Option ${i}`);
    expect(activeCount(m, 'plan')).toBe(40);
    expect(canAddOwn(m, 'plan')).toBe(false);
    expect(canAddOwn(m, 'findings')).toBe(true);
    m = retireOwn(m, 'plan', 'u_00000000', true, T0 + 99);
    expect(canAddOwn(m, 'plan')).toBe(true);
    expect(activeCount(m, 'plan')).toBe(39);
  });

  it('does not allow a sub-option under a third-level option', () => {
    expect(canAddOwn(base(), 'plan', 'extraction.surgical.cyst')).toBe(false);
    expect(canAddOwn(base(), 'plan', 'extraction.surgical')).toBe(true);
  });
});

describe('checking', () => {
  it('a name still empty is a problem at its own field; a good value has none', () => {
    const m = addOwn(base(), 'plan', 'u_cccccccc', T0);
    expect(issueMapOf(validateMyToothOptions(m))).toMatchObject({ 'plan.0.label.en': 'required', 'plan.0.label.ar': 'required' });
    expect(validateMyToothOptions(changeOwn(m, 'plan', 'u_cccccccc', { label: l('Splint') }, T0 + 1))).toEqual([]);
  });

  it('flags a bad badge and a too-long name with their codes', () => {
    let m = named(base(), 'plan', 'u_cccccccd', 'x');
    m = changeOwn(m, 'plan', 'u_cccccccd', { mark: { badge: 'toolong' } }, T0 + 4);
    expect(Object.entries(issueMapOf(validateMyToothOptions(m))).some(([p, c]) => p.startsWith('plan.0.mark') && (c === 'invalid_format' || c === 'too_long' || c === 'invalid_value'))).toBe(true);
    m = changeOwn(m, 'plan', 'u_cccccccd', { mark: null, label: l('x'.repeat(61)) }, T0 + 5);
    expect(issueMapOf(validateMyToothOptions(m))['plan.0.label.en']).toBe('too_long');
  });

  it('reads garbage tolerantly and never throws', () => {
    expect(parseMyToothOptions({ findings: 'nope', hidden: 7 })).toEqual(base());
  });
});
