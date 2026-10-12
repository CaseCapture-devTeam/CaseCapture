import { describe, expect, it } from 'vitest';
import { mergeTrees } from '@casecapture/shared';
import { BUILTIN_TREE } from './builtinTree';
import { buildSearchIndex, normalizeQuery, searchOptions } from './optionSearch';

const index = (side: 'findings' | 'plan', tree = BUILTIN_TREE, held: string[] = []) =>
  buildSearchIndex(tree[side], undefined, (n) => !n.retired || held.some((h) => h === n.id || h.startsWith(`${n.id}.`)));
const PLAN = index('plan');
const FINDINGS = index('findings');
const find = (idx: typeof PLAN, q: string, limit = 8) => searchOptions(idx, q, limit).map((e) => e.id);

describe('normalising a query', () => {
  it('ignores case, spaces and punctuation, and reads Arabic lightly', () => {
    expect(normalizeQuery('  Root   CANAL ')).toBe('root canal');
    expect(normalizeQuery('Onlay / inlay')).toBe('onlay inlay');
    expect(normalizeQuery('أنسي')).toBe(normalizeQuery('انسي')); // alef forms
    expect(normalizeQuery('إزالة')).toBe(normalizeQuery('ازاله')); // alef + ta marbuta
    expect(normalizeQuery('تَاج')).toBe('تاج'); // diacritics
    expect(normalizeQuery('عـلاج')).toBe('علاج'); // tatweel
    expect(normalizeQuery('')).toBe('');
  });
});

describe('searching the options', () => {
  it('finds a root by its name in English, ranks it before its kinds, and ignores case', () => {
    expect(find(PLAN, 'crown')[0]).toBe('crown');
    expect(find(PLAN, 'CROWN')[0]).toBe('crown');
    expect(find(PLAN, 'crown')).toContain('crown.zirconia');
  });

  it('finds a kind by a word of its path, with the full path as the row', () => {
    const hit = searchOptions(PLAN, 'zirconia', 8).find((e) => e.id === 'crown.zirconia')!;
    expect(hit.path).toEqual({ en: 'Crown · zirconia', ar: 'تاج · زركون' });
    expect(find(PLAN, 'crown zirconia')[0]).toBe('crown.zirconia');
    expect(find(PLAN, 'surgical cyst')).toContain('extraction.surgical.cyst');
  });

  it('matches BOTH languages whatever the screen speaks', () => {
    expect(find(PLAN, 'تاج')[0]).toBe('crown');
    expect(find(PLAN, 'زركون')).toContain('crown.zirconia');
    expect(find(FINDINGS, 'caries')[0]).toBe('caries');
    expect(find(FINDINGS, 'تسوس')[0]).toBe('caries');
    expect(find(FINDINGS, 'deep')).toContain('caries.deep');
  });

  it('reads Arabic lightly: another alef, ta marbuta as ha, and diacritics find the same options', () => {
    expect(find(PLAN, 'اونلاي')[0]).toBe('onlay'); // the label is أونلاي / إنلاي
    expect(find(PLAN, 'حَشْوَة')).toContain('restoration');
    expect(find(PLAN, 'حشوه')).toContain('restoration'); // ta marbuta typed as ha
    expect(find(PLAN, 'ازاله')).toEqual(find(PLAN, 'إزالة'));
  });

  it('knows everyday words', () => {
    expect(find(PLAN, 'filling')[0]).toBe('restoration');
    expect(find(PLAN, 'cap')[0]).toBe('crown');
    expect(find(PLAN, 'cleaning')[0]).toBe('scaling');
    expect(find(PLAN, 'ext')[0]).toBe('extraction');
    expect(find(PLAN, 'root canal')[0]).toBe('rct');
    expect(find(PLAN, 'endo')).toContain('rct');
    expect(find(PLAN, 'rct')[0]).toBe('rct');
    expect(find(FINDINGS, 'rct')[0]).toBe('rct');
    expect(find(FINDINGS, 'filling')[0]).toBe('restoration');
  });

  it('“bridge” finds both the abutment and the pontic, on both sides', () => {
    const plan = find(PLAN, 'bridge', 20);
    expect(plan).toContain('bridgeAbutment');
    expect(plan).toContain('bridgePontic');
    const findings = find(FINDINGS, 'bridge', 20);
    expect(findings).toContain('abutment');
    expect(findings).toContain('pontic');
    expect(find(FINDINGS, 'جسر', 20)).toEqual(expect.arrayContaining(['abutment', 'pontic']));
  });

  it('returns at most the rows asked for, and nothing for an empty query or no match', () => {
    expect(searchOptions(PLAN, 'e', 8).length).toBe(8);
    expect(searchOptions(PLAN, 'c', 3).length).toBe(3);
    expect(find(PLAN, '')).toEqual([]);
    expect(find(PLAN, '   ')).toEqual([]);
    expect(find(PLAN, 'qqqqzzzz')).toEqual([]);
  });

  it('never offers a retired option (or its kinds), unless the tooth holds it; an own option is found', () => {
    const tree = mergeTrees(BUILTIN_TREE, {
      plan: [
        { id: 'sealant', retired: true },
        { id: 'extraction', children: [{ id: 'extraction.simple', retired: true }] },
        { id: 'u_splint01', label: { en: 'Night splint', ar: 'جبيرة ليلية' }, mark: { badge: 'NS' } },
      ],
    });
    const idx = index('plan', tree);
    expect(find(idx, 'sealant')).not.toContain('sealant');
    expect(find(idx, 'sealant')).not.toContain('sealant.resin'); // its kinds go with it
    expect(find(idx, 'simple')).not.toContain('extraction.simple');
    expect(find(idx, 'night')).toEqual(['u_splint01']);
    expect(find(idx, 'جبيرة ليلية')).toEqual(['u_splint01']);
    // held: shown again
    expect(find(index('plan', tree, ['sealant.resin']), 'sealant')).toContain('sealant.resin');
  });
});

describe('ranking a search (plain names first)', () => {
  const plainIndex = buildSearchIndex(BUILTIN_TREE.findings, undefined, (n) => !n.retired, { plain: true, side: 'findings' });
  const top = (q: string, n = 8) => searchOptions(plainIndex, q, n, 'findings').map((e) => e.id);

  it('"stain" lists the stains before the stainless steel crown', () => {
    const ids = top('stain');
    expect(ids[0]).toBe('discoloured.stain');
    expect(ids).toContain('crown.ssc');
    expect(ids.indexOf('discoloured.tetracycline')).toBeLessThan(ids.indexOf('crown.ssc'));
    const row = searchOptions(plainIndex, 'stain', 1)[0]!;
    expect(row.plain).toEqual({ en: 'Stains', ar: 'تصبغات' });
    expect(row.path.en).toBe('Discoloured · surface stain');
  });

  it('"calc" finds the calculus before the calcified canal', () => {
    const ids = top('calc');
    expect(ids[0]).toBe('periodontal.calculus');
    expect(ids).toContain('pulp.calcified');
  });

  it('"root": a name that starts with root comes before the kinds of Root canal', () => {
    const ids = top('root', 40);
    const kinds = ['rct.adequate', 'rct.missedCanal'].map((k) => ids.indexOf(k)).filter((i) => i >= 0);
    expect(kinds.length).toBeGreaterThan(0);
    for (const id of ['caries.root', 'fractured.root']) {
      expect(ids.indexOf(id)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(id)).toBeLessThan(Math.min(...kinds));
    }
  });

  it('still finds the everyday words first, and prefers the chart own kind when two are as close', () => {
    expect(top('cap')[0]).toBe('crown');
    const both = [...buildSearchIndex(BUILTIN_TREE.plan, undefined, (n) => !n.retired, { side: 'plan' }), ...buildSearchIndex(BUILTIN_TREE.findings, undefined, (n) => !n.retired, { side: 'findings' })];
    expect(searchOptions(both, 'implant', 2, 'findings')[0]!.side).toBe('findings');
    expect(searchOptions(both, 'implant', 2, 'plan')[0]!.side).toBe('plan');
  });
});
