import { describe, expect, it } from 'vitest';
import { teamI18n } from './i18n';

/** Every text of the team screens exists in English AND Arabic, with the same blanks to fill ({{name}}, {{count}} ...). */

type Tree = { [k: string]: string | Tree };
const PLURAL = /_(zero|one|two|few|many|other)$/;
function flat(tree: Tree, prefix = '', out = new Map<string, Set<string>>()): Map<string, Set<string>> {
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') {
      const key = (prefix + k).replace(PLURAL, '');
      const slots = out.get(key) ?? new Set<string>();
      for (const m of v.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) slots.add(m[1]!);
      out.set(key, slots);
    } else flat(v, `${prefix}${k}.`, out);
  }
  return out;
}

describe('team texts', () => {
  const en = flat(teamI18n.en as unknown as Tree);
  const ar = flat(teamI18n.ar as unknown as Tree);

  it('have the same keys in both languages', () => {
    expect([...en.keys()].filter((k) => !ar.has(k))).toEqual([]);
    expect([...ar.keys()].filter((k) => !en.has(k))).toEqual([]);
  });

  it('fill the same blanks in both languages', () => {
    const odd = [...en].filter(([k, slots]) => [...slots].some((s) => s !== 'count' && !ar.get(k)?.has(s))).map(([k]) => k);
    expect(odd).toEqual([]);
  });

  it('never say sample, demo, "not ready" or Google in the real screens\' wording', () => {
    const real = ['dialog', 'chip', 'bar', 'teaser', 'list', 'view', 'addPhoto', 'export', 'specialist'] as const;
    const text = JSON.stringify(real.map((g) => (teamI18n.en as Record<string, unknown>)[g]));
    expect(text).not.toMatch(/\bdemo\b|\bsample\b|not ready|google/i);
  });
});
