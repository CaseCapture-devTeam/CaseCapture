import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { SPECIALTY_NAMES } from './specialtyNames';

const SRC = resolve(__dirname, '../..');

/** Every file the public page reaches through relative and `@/` imports (type-only imports are not code and are skipped). Packages are not followed. */
function reach(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)) {
      const spec = m[1] ?? m[2]!;
      // The translation bundle is part of the entry that every page loads anyway (main.tsx imports it first), so it is a boundary, not a cost of this page.
      if (spec === '@/i18n' || spec.startsWith('@/i18n/')) continue;
      const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(file), spec) : null;
      if (!base) continue;
      const found = ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((p) => existsSync(p));
      if (found) queue.push(found);
    }
  }
  return seen;
}

describe('the public portfolio page stays light', () => {
  const graph = [...reach(join(SRC, 'features/portfolio/PublicPortfolioPage.tsx'))].map((f) => f.slice(SRC.length + 1).replaceAll('\\', '/'));

  it('imports nothing of the signed-in app: no stores, no database, no sign-in, no catalogue, no editor, no admin', () => {
    const forbidden = [/^app\/stores/, /^storage\//, /^features\/auth\//, /^features\/specialties\//, /^features\/cases\//, /^features\/admin\//, /^features\/sync\//, /^features\/hero\//, /^features\/team\//, /^features\/billing\//, /^features\/drive\//];
    const hits = graph.filter((f) => forbidden.some((re) => re.test(f)));
    expect(hits).toEqual([]);
  });

  it('is made of a handful of small files', () => {
    expect(graph.length).toBeLessThan(25);
    expect(graph).toContain('features/portfolio/PublicPortfolioView.tsx');
    expect(graph).toContain('features/portfolio/publicApi.ts');
  });

  it('the signed-in screens are not part of it', () => {
    for (const f of ['features/portfolio/PortfolioScreen.tsx', 'features/portfolio/AddCasesDialog.tsx', 'features/portfolio/store.ts', 'features/portfolio/api.ts', 'features/portfolio/build.ts']) expect(graph).not.toContain(f);
  });

  it('is its own chunk in the router (loaded only when an address is opened)', () => {
    const main = readFileSync(join(SRC, 'main.tsx'), 'utf8');
    expect(main).toContain("lazy(() => import('./features/portfolio/PublicPortfolioPage'))");
    expect(main).toContain("path: '/dr/:handle'");
    // outside the sign-in gate: the route sits before the element that wraps the app in AuthGate
    expect(main.indexOf("path: '/dr/:handle'")).toBeLessThan(main.indexOf('<AuthGate>'));
  });
});

describe('the specialty names of the public page', () => {
  it('are the catalogue names, in English and Arabic, for every built-in specialty', () => {
    expect(Object.keys(SPECIALTY_NAMES).sort()).toEqual([...BUILT_IN_ORDER].sort());
    for (const id of BUILT_IN_ORDER) expect(SPECIALTY_NAMES[id], id).toEqual({ en: BUILT_IN_SPECIALTIES[id]!.name, ar: BUILT_IN_SPECIALTIES[id]!.nameAr });
  });
});
