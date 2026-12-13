import { describe, expect, it } from 'vitest';
import { defaultContentDoc, flattenTree, mergeTrees, parseContent, type ContentDoc, type ToothOptionTree } from '@casecapture/shared';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { standardToothTree } from './merge';

/** The published tooth-chart tree on top of the one built into the app. */

const l = (en: string, ar = `ع ${en}`) => ({ en, ar });
const withTree = (edit: (t: ToothOptionTree) => ToothOptionTree): ContentDoc => ({ ...defaultContentDoc(), version: 4, toothOptions: edit(structuredClone(BUILTIN_TREE)) });

describe('standardToothTree', () => {
  it('is the built-in tree itself when the document has no tooth options (or there is no document)', () => {
    expect(standardToothTree(null, BUILTIN_TREE)).toBe(BUILTIN_TREE);
    expect(standardToothTree(undefined, BUILTIN_TREE)).toBe(BUILTIN_TREE);
    expect(standardToothTree({ ...defaultContentDoc(), version: 1 }, BUILTIN_TREE)).toBe(BUILTIN_TREE);
  });

  it('puts the published tree on top: a renamed option, a new sub-option, a retired option, a new first-shown list', () => {
    const doc = withTree((t) => ({
      ...t,
      plan: t.plan.map((n) => (n.id === 'crown' ? { ...n, label: l('Crown (owner)'), children: [...(n.children ?? []), { id: 'crown.u_ab12cd34', label: l('Lithium disilicate'), mark: { badge: 'LD' } }] } : n.id === 'whitening' ? { ...n, retired: true } : n)),
      firstBySpecialty: { ...t.firstBySpecialty, ortho: { ...t.firstBySpecialty.ortho, plan: ['observe', 'extraction'] } },
    }));
    expect(parseContent(doc).ok).toBe(true);
    const tree = standardToothTree(doc, BUILTIN_TREE);
    const crown = tree.plan.find((n) => n.id === 'crown')!;
    expect(crown.label.en).toBe('Crown (owner)');
    expect(crown.children!.some((c) => c.id === 'crown.u_ab12cd34' && 'badge' in c.mark!)).toBe(true);
    expect(tree.plan.find((n) => n.id === 'whitening')!.retired).toBe(true);
    expect(tree.firstBySpecialty.ortho!.plan).toEqual(['observe', 'extraction']);
    // everything the app ships with is still there
    expect(flattenTree(BUILTIN_TREE.plan).every((f) => flattenTree(tree.plan).some((g) => g.id === f.id))).toBe(true);
  });

  it("follows the owner's order for options and sub-options", () => {
    const doc = withTree((t) => ({ ...t, findings: [...t.findings].reverse() }));
    const tree = standardToothTree(doc, BUILTIN_TREE);
    expect(tree.findings.map((n) => n.id)).toEqual([...BUILTIN_TREE.findings].reverse().map((n) => n.id));
  });

  it('gives the same tree object for the same document (so screens can compare by identity)', () => {
    const doc = withTree((t) => t);
    expect(standardToothTree(doc, BUILTIN_TREE)).toBe(standardToothTree(doc, BUILTIN_TREE));
  });

  it('falls back to the built-in tree when the published tree does not read (damaged on the device)', () => {
    const broken = { ...withTree((t) => t), toothOptions: { v: 1, findings: [{ id: 'caries' }], plan: [], firstBySpecialty: {} } } as unknown as ContentDoc;
    expect(standardToothTree(broken, BUILTIN_TREE)).toBe(BUILTIN_TREE);
    const noRoots = { ...withTree((t) => t), toothOptions: { ...BUILTIN_TREE, findings: BUILTIN_TREE.findings.slice(1) } } as ContentDoc;
    expect(standardToothTree(noRoots, BUILTIN_TREE)).toBe(BUILTIN_TREE);
  });

  it('merges like mergeTrees does for a valid tree', () => {
    const doc = withTree((t) => ({ ...t, plan: t.plan.map((n) => (n.id === 'veneer' ? { ...n, short: l('veneers') } : n)) }));
    expect(standardToothTree(doc, BUILTIN_TREE)).toEqual(mergeTrees(BUILTIN_TREE, doc.toothOptions));
  });
});
