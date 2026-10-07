import { describe, expect, it } from 'vitest';
import { defaultContentDoc, diffContent, parseContentDraft, sameContent, validateContent } from './content.js';
import { BUILTIN_ROOT_IDS, mergeTrees, type ToothOption, type ToothOptionTree } from './toothOptions.js';

const paths = (doc: unknown) => validateContent(doc).map((i) => `${i.path}:${i.code}`);
const roots = (ids: readonly string[]): ToothOption[] => ids.map((id) => ({ id, label: { en: id, ar: id } }));
const tree = (): ToothOptionTree => ({ v: 1, findings: roots(BUILTIN_ROOT_IDS.findings), plan: roots(BUILTIN_ROOT_IDS.plan), firstBySpecialty: {} });

describe('toothOptions in the content document', () => {
  it('is absent from the built-in document, which stays valid (= the tree built into the app)', () => {
    const doc = defaultContentDoc();
    expect('toothOptions' in doc).toBe(false);
    expect(validateContent(doc)).toEqual([]);
  });

  it('accepts a document with a valid tree, and carries it through the draft parser', () => {
    const doc = { ...defaultContentDoc(), toothOptions: tree() };
    expect(validateContent(doc)).toEqual([]);
    const draft = parseContentDraft({ ...doc, version: undefined, publishedAt: undefined, note: undefined }, 3);
    expect(draft.ok && draft.doc.toothOptions).toEqual(doc.toothOptions);
    const without = parseContentDraft({ ...defaultContentDoc() }, 0);
    expect(without.ok && 'toothOptions' in without.doc).toBe(false);
  });

  it('names the exact place of a problem: a long label of a sub-option, a bad mark, a missing built-in root', () => {
    const t = tree();
    const idx = t.plan.findIndex((n) => n.id === 'extraction');
    const plan = t.plan.map((n) =>
      n.id === 'extraction'
        ? { ...n, children: [{ id: 'extraction.a', label: { en: 'x', ar: 'y' } }, { id: 'extraction.b', label: { en: 'x'.repeat(61), ar: 'y' }, mark: { badge: 'toolong' } }] }
        : n,
    );
    const got = paths({ ...defaultContentDoc(), toothOptions: { ...t, plan } });
    expect(got).toContain(`toothOptions.plan.${idx}.children.1.label.en:too_long`);
    expect(got.some((p) => p.startsWith(`toothOptions.plan.${idx}.children.1.mark`))).toBe(true);
    expect(paths({ ...defaultContentDoc(), toothOptions: { ...t, findings: t.findings.slice(1) } })).toContain('toothOptions.findings:required');
  });

  it('refuses unknown keys inside the tree and a first-shown list that names an unknown root', () => {
    const t = tree();
    expect(paths({ ...defaultContentDoc(), toothOptions: { ...t, extra: 1 } })).toContain('toothOptions.extra:unknown_key');
    expect(paths({ ...defaultContentDoc(), toothOptions: { ...t, firstBySpecialty: { ortho: { plan: ['nope'] } } } })).toContain('toothOptions.firstBySpecialty.ortho.plan.0:unknown_ref');
  });

  it('is part of "same content" and of the diff; a document without it equals another without it', () => {
    const a = defaultContentDoc();
    const b = { ...defaultContentDoc(), toothOptions: tree() };
    expect(sameContent(a, defaultContentDoc())).toBe(true);
    expect(sameContent(a, b)).toBe(false);
    expect(diffContent(a, b).toothOptionsChanged).toBe(true);
    expect(diffContent(a, defaultContentDoc()).toothOptionsChanged).toBe(false);
    expect(diffContent(b, { ...b, toothOptions: structuredClone(b.toothOptions) }).toothOptionsChanged).toBe(false);
  });
});

const l = (x: string) => ({ en: x, ar: x });
describe('mergeTrees: order', () => {
  const tree = (ids: string[]): ToothOptionTree => ({ v: 1, findings: ids.map((id) => ({ id, label: l(id) })), plan: [], firstBySpecialty: {} });
  it('a partial overlay keeps the base order and appends new options', () => {
    const merged = mergeTrees(tree(['a', 'b', 'c']), { findings: [{ id: 'c', retired: true }, { id: 'u_new00001', label: l('n') }] });
    expect(merged.findings.map((n) => n.id)).toEqual(['a', 'b', 'c', 'u_new00001']);
  });
  it('hiding every option of a level does not reorder it', () => {
    const merged = mergeTrees(tree(['a', 'b', 'c']), { findings: [{ id: 'c', retired: true }, { id: 'a', retired: true }, { id: 'b', retired: true }] });
    expect(merged.findings.map((n) => n.id)).toEqual(['a', 'b', 'c']);
  });
  it("an overlay that names every option decides the order (the owner's published tree)", () => {
    const merged = mergeTrees(tree(['a', 'b', 'c']), { findings: [{ id: 'c', label: l('c') }, { id: 'u_new00001', label: l('n') }, { id: 'a', label: l('a') }, { id: 'b', label: l('b') }] });
    expect(merged.findings.map((n) => n.id)).toEqual(['c', 'u_new00001', 'a', 'b']);
  });
});
