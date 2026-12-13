// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { rewardsI18n } from './i18n';

/** "a.b_one" and "a.b_other" are the plural forms of "a.b". */
const PLURAL = /_(zero|one|two|few|many|other)$/;

function flatten(obj: unknown, prefix = '', out = new Map<string, Set<string>>()): Map<string, Set<string>> {
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else {
      const base = key.replace(PLURAL, '');
      const form = PLURAL.exec(key)?.[1] ?? '';
      (out.get(base) ?? out.set(base, new Set()).get(base)!).add(form);
    }
  }
  return out;
}

describe('the rewards texts', () => {
  const en = flatten(rewardsI18n.en);
  const ar = flatten(rewardsI18n.ar);

  it('English and Arabic have exactly the same keys (a plural counts as one key)', () => {
    expect([...en.keys()].filter((k) => !ar.has(k))).toEqual([]);
    expect([...ar.keys()].filter((k) => !en.has(k))).toEqual([]);
  });

  it('every plural has the forms its language needs: English one and other, Arabic zero, one, two, few, many and other', () => {
    const missing = (map: Map<string, Set<string>>, lang: string) => {
      const need = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      const out: string[] = [];
      for (const [key, forms] of map) {
        if (forms.size === 1 && forms.has('')) continue; // not a plural
        for (const c of need) if (!forms.has(c)) out.push(`${key}_${c}`);
        // Arabic is spelled out in full, also the "zero" form that Intl does not always list.
        if (lang === 'ar' && !forms.has('zero')) out.push(`${key}_zero`);
      }
      return out;
    };
    expect(missing(en, 'en')).toEqual([]);
    expect(missing(ar, 'ar')).toEqual([]);
  });

  it('a plural exists in Arabic exactly where it exists in English', () => {
    const plurals = (map: Map<string, Set<string>>) => [...map].filter(([, f]) => !(f.size === 1 && f.has(''))).map(([k]) => k).sort();
    expect(plurals(ar)).toEqual(plurals(en));
  });

  it('uses no emoji', () => {
    const all = JSON.stringify(rewardsI18n);
    expect(/\p{Extended_Pictographic}/u.test(all)).toBe(false);
  });

  it('every medal of the card has a name in both languages', () => {
    for (const n of [1, 10, 25, 50, 100, 250, 500, 1000]) {
      expect(en.has(`medals.name.${n}`)).toBe(true);
      expect(ar.has(`medals.name.${n}`)).toBe(true);
    }
  });
});
