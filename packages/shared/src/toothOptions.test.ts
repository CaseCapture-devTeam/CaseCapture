import { describe, expect, it } from 'vitest';
import {
  BUILTIN_ROOT_IDS,
  FINDING_SHAPES,
  GENERIC_SHAPES,
  MARK_COLORS,
  MARK_SHAPES,
  PLAN_SHAPES,
  TOOTH_OPTION_ID_RE,
  TOOTH_OPTION_LIMITS,
  ancestorsOf,
  flattenTree,
  isRelated,
  mergeTrees,
  optionScope,
  optionLabel,
  parentOf,
  parseToothLabels,
  parseToothOptionTree,
  pathLabel,
  pathLabels,
  plainOptionLabel,
  plainOptionLabels,
  rootOf,
  toothOptionLabelsSchema,
  toothOptionTreeSchema,
  walkOrder,
  withBuiltinsFilled,
  type ToothOption,
  type ToothOptionTree,
} from './toothOptions.js';

const l = (en: string, ar = `ع ${en}`) => ({ en, ar });
const node = (id: string, children?: ToothOption[], extra: Partial<ToothOption> = {}): ToothOption => ({ id, label: l(id), ...(children ? { children } : {}), ...extra });

function tree(over: Partial<ToothOptionTree> = {}): ToothOptionTree {
  return {
    v: 1,
    findings: BUILTIN_ROOT_IDS.findings.map((id) => node(id)),
    plan: BUILTIN_ROOT_IDS.plan.map((id) => (id === 'extraction' ? { id, label: l('Extraction'), short: l('Extraction'), children: [{ id: 'extraction.surgical', label: l('Surgical extraction'), short: l('surgical'), children: [{ id: 'extraction.surgical.cyst', label: l('With cyst removal'), short: l('with cyst') }, node('extraction.surgical.bone')] }, node('extraction.simple')] } : node(id))),
    firstBySpecialty: { ortho: { plan: ['extraction', 'orthoMove'] } },
    ...over,
  };
}

describe('constants', () => {
  it('give every mark shape and colour a unique name', () => {
    expect(new Set(MARK_SHAPES).size).toBe(MARK_SHAPES.length);
    expect(new Set(MARK_COLORS.map((c) => c.id)).size).toBe(MARK_COLORS.length);
    expect(FINDING_SHAPES).toHaveLength(13);
    expect(PLAN_SHAPES).toHaveLength(21);
    expect(GENERIC_SHAPES).toHaveLength(8);
    expect(MARK_COLORS.every((c) => /^[0-9A-F]{6}$/.test(c.print) && c.token.startsWith('--'))).toBe(true);
  });
  it('accepts built-in, dotted and own ids and nothing else', () => {
    for (const ok of ['extraction', 'postCore', 'u_ab12cd34', 'extraction.surgical', 'extraction.surgical.cyst', 'extraction.u_ab12cd34']) expect(TOOTH_OPTION_ID_RE.test(ok), ok).toBe(true);
    for (const bad of ['', '1x', 'a.b.c.d', 'a..b', '.a', 'a.', 'a b', 'a-b', 'x'.repeat(33), '<script>']) expect(TOOTH_OPTION_ID_RE.test(bad), bad).toBe(false);
  });
});

describe('the schema', () => {
  it('accepts a good tree', () => {
    expect(toothOptionTreeSchema.safeParse(tree()).success).toBe(true);
  });
  const bad = (t: unknown) => toothOptionTreeSchema.safeParse(t).success;
  it('refuses unknown keys, bad versions, empty names', () => {
    expect(bad({ ...tree(), extra: 1 })).toBe(false);
    expect(bad({ ...tree(), v: 2 })).toBe(false);
    expect(bad(tree({ findings: [...tree().findings.slice(1), { id: 'missing', label: { en: '', ar: 'x' } }] }))).toBe(false);
    expect(bad(tree({ findings: tree().findings.map((n, i) => (i === 0 ? { ...n, wat: 1 } : n)) as ToothOption[] }))).toBe(false);
  });
  it('requires a child to be its parent’s id plus one word, and at most three levels', () => {
    const wrongParent = tree().plan.map((n) => (n.id === 'extraction' ? { ...n, children: [node('crown.x')] } : n));
    expect(bad(tree({ plan: wrongParent }))).toBe(false);
    const skipped = tree().plan.map((n) => (n.id === 'extraction' ? { ...n, children: [node('extraction.a.b')] } : n));
    expect(bad(tree({ plan: skipped }))).toBe(false);
    const four = tree().plan.map((n) => (n.id === 'extraction' ? { ...n, children: [node('extraction.a', [node('extraction.a.b', [node('extraction.a.b.c')])])] } : n));
    expect(bad(tree({ plan: four }))).toBe(false);
  });
  it('refuses duplicate ids and a missing built-in root', () => {
    expect(bad(tree({ plan: [...tree().plan, node('crown')] }))).toBe(false);
    expect(bad(tree({ plan: tree().plan.filter((n) => n.id !== 'crown') }))).toBe(false);
    expect(bad(tree({ findings: tree().findings.filter((n) => n.id !== 'caries') }))).toBe(false);
  });
  it('lets a built-in root be retired, not removed', () => {
    expect(bad(tree({ plan: tree().plan.map((n) => (n.id === 'sealant' ? { ...n, retired: true } : n)) }))).toBe(true);
  });
  it('checks marks: a shape of this side, a colour from the palette, a badge of one to three letters', () => {
    const withMark = (mark: unknown) => tree({ plan: [...tree().plan, { ...node('u_abc12345'), mark } as ToothOption] });
    expect(bad(withMark({ shape: 'star', color: 'red' }))).toBe(true);
    expect(bad(withMark({ shape: 'onlay' }))).toBe(true);
    expect(bad(withMark({ badge: 'Mx', color: 'violet' }))).toBe(true);
    expect(bad(withMark({ badge: 'ح' }))).toBe(true);
    expect(bad(withMark({ shape: 'abutment' }))).toBe(false); // a findings shape on the plan side
    expect(bad(withMark({ shape: 'star', color: 'pink' }))).toBe(false);
    expect(bad(withMark({ badge: 'ABCD' }))).toBe(false);
    expect(bad(withMark({ badge: '<b>' }))).toBe(false);
    expect(bad(withMark({ badge: '' }))).toBe(false);
    expect(bad(withMark({ shape: 'star', badge: 'A' }))).toBe(false);
  });
  it('enforces the limits', () => {
    const many = Array.from({ length: TOOTH_OPTION_LIMITS.children + 1 }, (_, i) => node(`extraction.c${i}`));
    expect(bad(tree({ plan: tree().plan.map((n) => (n.id === 'extraction' ? { ...n, children: many } : n)) }))).toBe(false);
    expect(bad(tree({ plan: tree().plan.map((n) => (n.id === 'extraction' ? { ...n, label: l('x'.repeat(TOOTH_OPTION_LIMITS.label + 1)) } : n)) }))).toBe(false);
    expect(bad(tree({ plan: tree().plan.map((n) => (n.id === 'extraction' ? { ...n, short: l('x'.repeat(TOOTH_OPTION_LIMITS.short + 1)) } : n)) }))).toBe(false);
  });
  it('makes first-shown lists point at roots of the same side', () => {
    expect(bad(tree({ firstBySpecialty: { ortho: { plan: ['nope'] } } }))).toBe(false);
    expect(bad(tree({ firstBySpecialty: { 'Not valid': { plan: ['crown'] } } }))).toBe(false);
    expect(bad(tree({ firstBySpecialty: { ortho: { findings: ['caries'], plan: ['crown'] } } }))).toBe(true);
  });
  it('checks the label snapshot of a chart', () => {
    expect(toothOptionLabelsSchema.safeParse({ 'extraction.u_ab12cd34': { en: 'Mini', ar: 'صغير', mark: { badge: 'M' } } }).success).toBe(true);
    expect(toothOptionLabelsSchema.safeParse({ 'bad id': { en: 'x', ar: 'x' } }).success).toBe(false);
    const many = Object.fromEntries(Array.from({ length: TOOTH_OPTION_LIMITS.snapshotLabels + 1 }, (_, i) => [`u_${i}`, { en: 'x', ar: 'x' }]));
    expect(toothOptionLabelsSchema.safeParse(many).success).toBe(false);
  });
});

describe('parseToothOptionTree', () => {
  it('never throws and gives an empty tree for garbage', () => {
    for (const raw of [undefined, null, 5, 'x', [], {}, { findings: 'no' }]) {
      const t = parseToothOptionTree(raw);
      expect(t).toEqual({ v: 1, findings: [], plan: [], firstBySpecialty: {} });
    }
  });
  it('keeps a good tree as it is', () => {
    expect(parseToothOptionTree(tree())).toEqual(tree());
  });
  it('drops a bad option with its sub-options only', () => {
    const t = tree();
    const raw = {
      ...t,
      plan: t.plan.map((n) =>
        n.id === 'extraction'
          ? { ...n, children: [{ id: 'extraction.a', label: { en: '', ar: '' }, children: [node('extraction.a.x')] }, node('extraction.ok'), { id: 'crown.stray', label: l('x') }] }
          : n,
      ),
    };
    const out = parseToothOptionTree(raw);
    const ext = out.plan.find((n) => n.id === 'extraction')!;
    expect(ext.children?.map((c) => c.id)).toEqual(['extraction.ok']);
    expect(out.plan.filter((n) => n.id !== 'extraction')).toEqual(t.plan.filter((n) => n.id !== 'extraction'));
  });
  it('drops duplicates (the first stays), bad marks (the option stays) and over-long text is cut', () => {
    const out = parseToothOptionTree({
      findings: [
        { id: 'a', label: l('First'), mark: { shape: 'star', color: 'nope' } },
        { id: 'a', label: l('Second') },
        { id: 'b', label: l('B'), mark: { shape: 'onlay' } },
        { id: 'c', label: { en: 'x'.repeat(100), ar: 'ي' }, mark: { badge: 'TOOLONG' } },
      ],
    });
    expect(out.findings.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(out.findings[0]).toEqual({ id: 'a', label: l('First'), mark: { shape: 'star' } });
    expect(out.findings[1].mark).toBeUndefined();
    expect(out.findings[2].label.en).toHaveLength(TOOTH_OPTION_LIMITS.label);
    expect(out.findings[2].mark).toBeUndefined();
  });
  it('fills a missing language from the other one and drops a name with neither', () => {
    const out = parseToothOptionTree({ plan: [{ id: 'a', label: { en: 'Only English' } }, { id: 'b', label: {} }, { id: 'c' }] });
    expect(out.plan).toEqual([{ id: 'a', label: { en: 'Only English', ar: 'Only English' } }]);
  });
  it('keeps first-shown lists that point at roots, drops the rest', () => {
    const out = parseToothOptionTree({ ...tree(), firstBySpecialty: { ortho: { plan: ['extraction', 'ghost'], findings: 'x' }, 'Bad Id': { plan: ['crown'] }, endo: {} } });
    expect(out.firstBySpecialty).toEqual({ ortho: { plan: ['extraction'] } });
  });
  it('cuts a tree that is too big', () => {
    const roots = Array.from({ length: 120 }, (_, i) => node(`r${i}`));
    expect(parseToothOptionTree({ plan: roots }).plan).toHaveLength(TOOTH_OPTION_LIMITS.roots);
  });
  it('passes the strict schema when the built-in roots are there', () => {
    expect(toothOptionTreeSchema.safeParse(parseToothOptionTree(tree())).success).toBe(true);
  });
});

describe('parseToothLabels', () => {
  it('keeps good entries only, and only the ids asked for', () => {
    const raw = { 'a.u_1': { en: 'One', ar: 'واحد', mark: { badge: 'X', color: 'red' } }, 'bad id': { en: 'x', ar: 'x' }, 'u_2': { en: '', ar: '' }, u_3: { en: 'Three' }, u_4: 5 };
    expect(parseToothLabels(raw)).toEqual({ 'a.u_1': { en: 'One', ar: 'واحد', mark: { badge: 'X', color: 'red' } }, u_3: { en: 'Three', ar: 'Three' } });
    expect(Object.keys(parseToothLabels(raw, new Set(['u_3'])))).toEqual(['u_3']);
    expect(parseToothLabels('x')).toEqual({});
  });
});

describe('reading a tree', () => {
  const t = tree();
  it('walkOrder is pre-order and flattenTree knows depth, parent and root', () => {
    const ids = walkOrder(t.plan);
    expect(ids.slice(0, 6)).toEqual(['extraction', 'extraction.surgical', 'extraction.surgical.cyst', 'extraction.surgical.bone', 'extraction.simple', 'restoration']);
    const flat = flattenTree(t.plan);
    expect(flat).toHaveLength(ids.length);
    expect(flat[2]).toMatchObject({ id: 'extraction.surgical.cyst', depth: 3, parentId: 'extraction.surgical', rootId: 'extraction' });
    expect(flat[0]).toMatchObject({ depth: 1, rootId: 'extraction' });
    expect(flat[0].parentId).toBeUndefined();
  });
  it('rootOf, parentOf and ancestorsOf work on the id alone', () => {
    expect(rootOf('extraction.surgical.cyst')).toBe('extraction');
    expect(rootOf('crown')).toBe('crown');
    expect(rootOf('extraction.u_ab12cd34')).toBe('extraction');
    expect(parentOf('extraction.surgical.cyst')).toBe('extraction.surgical');
    expect(parentOf('extraction')).toBeUndefined();
    expect(ancestorsOf('a.b.c')).toEqual(['a', 'a.b', 'a.b.c']);
    expect(isRelated('a', 'a.b')).toBe(true);
    expect(isRelated('a.b.c', 'a.b')).toBe(true);
    expect(isRelated('a.b', 'a.c')).toBe(false);
    expect(isRelated('a', 'ab')).toBe(false);
  });
  it('pathLabel joins the short names from the root down, in each language', () => {
    expect(pathLabel(t.plan, undefined, 'extraction', 'en')).toBe('Extraction');
    expect(pathLabel(t.plan, undefined, 'extraction.surgical.cyst', 'en')).toBe('Extraction · surgical · with cyst');
    expect(pathLabel(t.plan, undefined, 'extraction.surgical.cyst', 'ar')).toBe('ع Extraction · ع surgical · ع with cyst');
    expect(pathLabels(t.plan, undefined, 'extraction.surgical', ' / ')).toEqual({ en: 'Extraction / surgical', ar: 'ع Extraction / ع surgical' });
  });
  it('pathLabel falls back to the chart’s snapshot, then to the raw word, and is never empty', () => {
    const labels = { 'extraction.u_ab12cd34': { en: 'Mini', ar: 'صغير' } };
    expect(pathLabel(t.plan, labels, 'extraction.u_ab12cd34', 'en')).toBe('Extraction · Mini');
    expect(pathLabel(t.plan, labels, 'extraction.u_ab12cd34', 'ar')).toBe('ع Extraction · صغير');
    expect(pathLabel(t.plan, undefined, 'extraction.u_ab12cd34', 'en')).toBe('Extraction · u_ab12cd34');
    expect(pathLabel(t.plan, undefined, 'u_zzzzzzzz', 'en')).toBe('u_zzzzzzzz');
    expect(pathLabel(t.plan, { u_1: { en: 'Own', ar: '' } }, 'u_1', 'ar')).toBe('Own');
  });
  it('optionLabel: tree, then snapshot, then root label plus the raw word', () => {
    expect(optionLabel(t.plan, undefined, 'extraction.surgical')).toEqual(l('Surgical extraction'));
    expect(optionLabel(t.plan, { 'extraction.u_9': { en: 'Mine', ar: 'لي' } }, 'extraction.u_9')).toEqual({ en: 'Mine', ar: 'لي' });
    expect(optionLabel(t.plan, undefined, 'extraction.gone')).toEqual({ en: 'Extraction · gone', ar: 'ع Extraction · gone' });
    expect(optionLabel(t.plan, undefined, 'u_none')).toEqual({ en: 'u_none', ar: 'u_none' });
  });
});

describe('mergeTrees', () => {
  const base = tree();
  it('returns the base for no overlay and never changes its input', () => {
    const before = JSON.stringify(base);
    expect(mergeTrees(base)).toBe(base);
    mergeTrees(base, { plan: [{ id: 'extraction', retired: true }] });
    expect(JSON.stringify(base)).toBe(before);
  });
  it('replaces by id, field by field, keeping the rest', () => {
    const out = mergeTrees(base, { plan: [{ id: 'crown', label: l('Cap'), mark: { shape: 'ring', color: 'green' } }] });
    const crown = out.plan.find((n) => n.id === 'crown')!;
    expect(crown).toMatchObject({ label: l('Cap'), mark: { shape: 'ring', color: 'green' } });
    expect(out.plan.map((n) => n.id)).toEqual(base.plan.map((n) => n.id));
  });
  it('appends new options at the end, and children under their parent', () => {
    const out = mergeTrees(base, {
      plan: [
        { id: 'u_new12345', label: l('Own item'), mark: { badge: 'ON' } },
        { id: 'extraction', children: [{ id: 'extraction.u_ab12cd34', label: l('Mini') }, { id: 'extraction.surgical', children: [{ id: 'extraction.surgical.rootTip', label: l('Root tip') }] }] },
      ],
    });
    expect(out.plan.at(-1)).toMatchObject({ id: 'u_new12345', mark: { badge: 'ON' } });
    expect(walkOrder(out.plan).slice(0, 8)).toEqual(['extraction', 'extraction.surgical', 'extraction.surgical.cyst', 'extraction.surgical.bone', 'extraction.surgical.rootTip', 'extraction.simple', 'extraction.u_ab12cd34', 'restoration']);
  });
  it('ignores a new option without a name, with a bad id, or under the wrong parent', () => {
    const out = mergeTrees(base, { plan: [{ id: 'u_noname' }, { id: 'bad id', label: l('x') }, { id: 'extraction', children: [{ id: 'crown.stray', label: l('x') }, { id: 'extraction.a.b', label: l('x') }] }] });
    expect(walkOrder(out.plan)).toEqual(walkOrder(base.plan));
  });
  it('retires and un-retires (a hidden built-in option stays in the tree)', () => {
    const hidden = mergeTrees(base, { plan: [{ id: 'sealant', retired: true }] });
    expect(hidden.plan.find((n) => n.id === 'sealant')?.retired).toBe(true);
    const shown = mergeTrees(hidden, { plan: [{ id: 'sealant', retired: false }] });
    expect(shown.plan.find((n) => n.id === 'sealant')?.retired).toBeUndefined();
    const kept = mergeTrees(hidden, { plan: [{ id: 'sealant', label: l('Sealant!') }] });
    expect(kept.plan.find((n) => n.id === 'sealant')?.retired).toBe(true);
  });
  it('lets the overlay’s first-shown lists win per specialty and per side', () => {
    const out = mergeTrees(base, { firstBySpecialty: { ortho: { findings: ['caries'] }, endo: { plan: ['crown'] } } });
    expect(out.firstBySpecialty).toEqual({ ortho: { plan: ['extraction', 'orthoMove'], findings: ['caries'] }, endo: { plan: ['crown'] } });
  });
  it('still passes the schema after a merge', () => {
    const out = mergeTrees(base, { findings: [{ id: 'u_f1234567', label: l('Own finding'), mark: { shape: 'dot' } }], plan: [{ id: 'sealant', retired: true }] });
    expect(toothOptionTreeSchema.safeParse(out).success).toBe(true);
  });
});

describe('withBuiltinsFilled (a tree published before the app gained built-in options)', () => {
  /** What the app ships today: the old roots, a new one before "other", and a new branch under "extraction". */
  const builtin = (): ToothOptionTree => {
    const t = tree();
    const findings = [...t.findings.filter((n) => n.id !== 'other'), node('pulp', [node('pulp.necrosis')], { mark: { shape: 'triangle', color: 'red' } }), ...t.findings.filter((n) => n.id === 'other')];
    const plan = t.plan.map((n) => (n.id === 'extraction' ? { ...n, children: [...n.children!, node('extraction.coronectomy')] } : n));
    return { ...t, findings, plan };
  };

  it('puts a missing root just before "other" and a missing branch at the end of its parent, and keeps the old tree’s own order and options', () => {
    const old = tree();
    old.findings.splice(0, 0, node('u_ab12cd34')); // the owner's own option, first
    old.findings.reverse(); // and his own order
    const filled = withBuiltinsFilled(old, builtin());
    const ids = filled.findings.map((n) => n.id);
    expect(ids.indexOf('pulp')).toBe(ids.indexOf('other') - 1);
    expect(ids.filter((i) => i !== 'pulp')).toEqual(old.findings.map((n) => n.id));
    expect(filled.plan.find((n) => n.id === 'extraction')!.children!.map((c) => c.id)).toEqual(['extraction.surgical', 'extraction.simple', 'extraction.coronectomy']);
    // merged over the built-in tree, the owner's order wins and the new options are there
    const out = mergeTrees(builtin(), filled);
    expect(out.findings.map((n) => n.id)).toEqual(ids);
    expect(toothOptionTreeSchema.safeParse(out).success).toBe(true);
  });

  it('changes nothing for a tree that already has everything, and never throws on junk', () => {
    const b = builtin();
    expect(withBuiltinsFilled(b, b)).toEqual(b);
    expect(() => withBuiltinsFilled({ v: 1, findings: 'x', plan: [null, 5, { id: 'extraction', children: 'y' }], firstBySpecialty: {} } as unknown as ToothOptionTree, b)).not.toThrow();
  });
});

describe('plainOptionLabel (how a dentist says an option on its own)', () => {
  const perio = tree({
    findings: [
      node('caries', [node('caries.root', undefined, { label: l('Root caries', 'تسوس جذري'), short: l('root caries', 'تسوس جذري') }), node('caries.deep', undefined, { label: l('Deep (near the pulp)'), short: l('deep') })], { label: l('Caries', 'تسوس'), short: l('Caries', 'تسوس') }),
      node(
        'periodontal',
        [
          node('periodontal.calculus', undefined, { label: l('Calculus', 'جير'), short: l('calculus', 'جير'), plain: l('Calculus', 'جير') }),
          node('periodontal.furcation', [node('periodontal.furcation.grade1', undefined, { label: l('Grade 1'), short: l('grade 1'), plain: l('Furcation · grade 1') })], { label: l('Furcation involvement'), short: l('furcation involvement') }),
        ],
        { label: l('Pocket / bone loss'), short: l('Pocket') },
      ),
      ...BUILTIN_ROOT_IDS.findings.filter((id) => id !== 'caries').map((id) => node(id)),
    ],
  });

  it('is the option’s own plain name where it has one, in both languages', () => {
    expect(plainOptionLabel(perio.findings, undefined, 'periodontal.calculus', 'en')).toBe('Calculus');
    expect(plainOptionLabel(perio.findings, undefined, 'periodontal.calculus', 'ar')).toBe('جير');
    expect(pathLabel(perio.findings, undefined, 'periodontal.calculus', 'en')).toBe('Pocket · calculus'); // the path is untouched
    expect(plainOptionLabel(perio.findings, undefined, 'periodontal.furcation.grade1', 'en')).toBe('Furcation · grade 1');
  });

  it('is the leaf’s own name when it already carries a word of its main option, else the path', () => {
    expect(plainOptionLabel(perio.findings, undefined, 'caries.root', 'en')).toBe('Root caries'); // "Caries · root caries" says the word twice
    expect(plainOptionLabel(perio.findings, undefined, 'caries.root', 'ar')).toBe('تسوس جذري');
    expect(plainOptionLabel(perio.findings, undefined, 'caries.deep', 'en')).toBe('Caries · deep'); // nothing better than the path
    expect(plainOptionLabel(perio.findings, undefined, 'periodontal.furcation', 'en')).toBe('Pocket · furcation involvement');
  });

  it('is a root’s short name, and never empty for an id the tree does not know', () => {
    expect(plainOptionLabel(perio.findings, undefined, 'caries', 'en')).toBe('Caries');
    expect(plainOptionLabel(perio.findings, undefined, 'caries.gone', 'en')).toBe('Caries · gone');
    expect(plainOptionLabels(perio.findings, { 'u_x': { en: 'Own', ar: 'خاص' } }, 'u_x')).toEqual({ en: 'Own', ar: 'خاص' });
  });

  it('is kept by the tolerant reader, the schema and a merge, and an overlay without it leaves it alone', () => {
    const read = parseToothOptionTree(JSON.parse(JSON.stringify(perio)));
    expect(plainOptionLabel(read.findings, undefined, 'periodontal.calculus', 'en')).toBe('Calculus');
    expect(toothOptionTreeSchema.safeParse(perio).success).toBe(true);
    const merged = mergeTrees(perio, { findings: [{ id: 'periodontal', children: [{ id: 'periodontal.calculus', label: l('Calculus', 'جير') }] }] });
    expect(plainOptionLabel(merged.findings, undefined, 'periodontal.calculus', 'en')).toBe('Calculus');
    const renamed = mergeTrees(perio, { findings: [{ id: 'periodontal', children: [{ id: 'periodontal.calculus', plain: l('Tartar', 'جير') }] }] });
    expect(plainOptionLabel(renamed.findings, undefined, 'periodontal.calculus', 'en')).toBe('Tartar');
  });
});

describe('option scope (where an option is used)', () => {
  const t = tree({ plan: [...tree().plan, node('mGroup', [node('mGroup.rme', undefined, { scope: 'mouth' }), node('mGroup.plain')], { scope: 'mouth' })] });
  it('is optional: a tree without it reads as before and every option is a tooth option', () => {
    expect(toothOptionTreeSchema.safeParse(tree()).success).toBe(true);
    expect(optionScope(tree().plan, 'extraction.surgical.cyst')).toBe('tooth');
    expect(optionScope(tree().plan, 'nothingThere')).toBe('tooth');
  });
  it('is accepted by the strict schema and kept by the tolerant parser, bad values are dropped', () => {
    expect(toothOptionTreeSchema.safeParse(t).success).toBe(true);
    const kept = parseToothOptionTree(JSON.parse(JSON.stringify(t)));
    expect(kept.plan.find((n) => n.id === 'mGroup')?.scope).toBe('mouth');
    const damaged = JSON.parse(JSON.stringify(t));
    damaged.plan.find((n: ToothOption) => n.id === 'mGroup').scope = 'everywhere';
    expect(parseToothOptionTree(damaged).plan.find((n) => n.id === 'mGroup')?.scope).toBeUndefined();
  });
  it('a sub-option follows its parent, and survives a merge with a published tree that does not know it', () => {
    expect(optionScope(t.plan, 'mGroup.plain')).toBe('mouth');
    const merged = mergeTrees(t, { plan: [{ id: 'mGroup', label: l('Renamed') }] });
    expect(optionScope(merged.plan, 'mGroup.rme')).toBe('mouth');
    expect(merged.plan.find((n) => n.id === 'mGroup')?.scope).toBe('mouth');
  });
});
