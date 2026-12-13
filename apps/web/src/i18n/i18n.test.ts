// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from './en';
import ar from './ar';
// the Owner Console's words are not part of en / ar (they load when the console opens, see consoleText.ts): they count as `console.*` here
import { consoleAr, consoleEn } from './console';
import { publicAr, publicEn } from './console/public';
// the home page film's words are added to the translations when the film loads (see features/home/film/i18n.ts): they count as `home.film.*` here
import { FILM_WORDS } from '../features/home/film/words';

/** "a.b_one" and "a.b_other" are the plural forms of "a.b". */
const PLURAL = /_(zero|one|two|few|many|other)$/;

function flatten(obj: unknown, prefix = '', out = new Set<string>()): Set<string> {
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out.add(key.replace(PLURAL, ''));
  }
  return out;
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.includes(join('src', 'i18n'))) out.push(p);
  }
  return out;
}

describe('translations', () => {
  const enKeys = flatten(en);
  const arKeys = flatten(ar);
  for (const k of flatten(consoleEn, 'console')) enKeys.add(k);
  for (const k of flatten(consoleAr, 'console')) arKeys.add(k);
  for (const k of flatten(FILM_WORDS.en, 'home.film')) enKeys.add(k);
  for (const k of flatten(FILM_WORDS.ar, 'home.film')) arKeys.add(k);

  it('every English string has an Arabic one, and the other way round', () => {
    expect([...enKeys].filter((k) => !arKeys.has(k))).toEqual([]);
    expect([...arKeys].filter((k) => !enKeys.has(k))).toEqual([]);
  });

  it('the few console words that are always loaded are exactly the same words as in the full console text', () => {
    const same = (pub: object, full: object, prefix: string): string[] =>
      Object.entries(pub).flatMap(([k, v]) => {
        const f = (full as Record<string, unknown>)[k];
        return v && typeof v === 'object' ? same(v, (f ?? {}) as object, `${prefix}.${k}`) : f === v ? [] : [`${prefix}.${k}`];
      });
    expect(same(publicEn, consoleEn, 'en')).toEqual([]);
    expect(same(publicAr, consoleAr, 'ar')).toEqual([]);
  });

  it('every plural string has all the forms its language needs', () => {
    const forms = (obj: Record<string, unknown>, lang: string) => {
      const need = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      const missing: string[] = [];
      const walk = (o: Record<string, unknown>, prefix: string) => {
        const bases = new Map<string, Set<string>>();
        for (const [k, v] of Object.entries(o)) {
          if (v && typeof v === 'object') walk(v as Record<string, unknown>, prefix ? `${prefix}.${k}` : k);
          else if (PLURAL.test(k)) {
            const base = k.replace(PLURAL, '');
            (bases.get(base) ?? bases.set(base, new Set()).get(base)!).add(k.slice(base.length + 1));
          }
        }
        for (const [base, have] of bases) for (const c of need) if (!have.has(c) && !have.has('other')) missing.push(`${prefix}.${base}_${c}`);
      };
      walk(obj, '');
      return missing;
    };
    expect(forms(en as unknown as Record<string, unknown>, 'en')).toEqual([]);
    // Arabic must spell out all six forms for the plurals we added (counts of days, cases, devices).
    const arNew = { invite: ar.invite, subscription: ar.subscription, plans: ar.plans, checkout: ar.checkout, requests: ar.requests, notice: ar.notice, quota: ar.quota, admin: ar.admin, hero: ar.hero, rewards: ar.rewards, share: ar.share, journey: ar.journey };
    const need = ['zero', 'one', 'two', 'few', 'many', 'other'];
    const missing: string[] = [];
    const walk = (o: Record<string, unknown>, prefix: string) => {
      const bases = new Map<string, Set<string>>();
      for (const [k, v] of Object.entries(o)) {
        if (v && typeof v === 'object') walk(v as Record<string, unknown>, `${prefix}.${k}`);
        else if (PLURAL.test(k)) {
          const base = k.replace(PLURAL, '');
          (bases.get(base) ?? bases.set(base, new Set()).get(base)!).add(k.slice(base.length + 1));
        }
      }
      for (const [base, have] of bases) for (const c of need) if (!have.has(c)) missing.push(`${prefix}.${base}_${c}`);
    };
    walk(arNew as unknown as Record<string, unknown>, 'ar');
    expect(missing).toEqual([]);
  });

  it('every literal t("…") key used in the code exists', () => {
    const root = join(__dirname, '..');
    const used = new Set<string>();
    for (const file of sourceFiles(root)) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\bt\(\s*'([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)'/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(100);
    const missing = [...used].filter((k) => !enKeys.has(k.replace(PLURAL, '')));
    expect(missing).toEqual([]);
  }, 30_000);
});
