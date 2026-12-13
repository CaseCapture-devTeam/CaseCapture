import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../..');

/** Every file the home page reaches through relative and `@/` imports that load with it (type-only and dynamic `import()` are not part of its first load). */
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
      if (spec === '@/i18n' || spec.startsWith('@/i18n/')) continue; // the translations are part of the entry every page loads
      const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(file), spec) : null;
      if (!base) continue;
      const found = ['.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((p) => existsSync(p));
      if (found) queue.push(found);
    }
  }
  return seen;
}

const rel = (f: string) => f.slice(SRC.length + 1).split(sep).join('/');
const graph = [...reach(join(SRC, 'features/home/HomePage.tsx'))];
const names = graph.map(rel);

describe('the home page film is its own chunk', () => {
  it('keeps the scenes, the tooth chart and the animation library out of the first load of the page', () => {
    for (const f of names) {
      expect(f, f).not.toMatch(/^features\/home\/film\/FilmScenes\.tsx$/);
      expect(f, f).not.toMatch(/^features\/home\/film\/scenes\//);
      expect(f, f).not.toMatch(/teeth.MouthChart/);
      expect(f, f).not.toMatch(/howItWorks\/Illustrations/);
    }
    for (const f of graph) expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/from\s+'motion\/react'/);
  });

  it('is reached by a lazy import, after the page has painted', () => {
    const section = readFileSync(join(SRC, 'features/home/film/FilmSection.tsx'), 'utf8');
    expect(section).toContain("lazy(() => import('./FilmScenes'))");
    expect(section).toContain('whenIdle');
    // the first-load part is there: the poster's devices, the captions, the controls
    expect(names).toContain('features/home/film/FilmSection.tsx');
    expect(names).toContain('features/home/film/Devices.tsx');
  });

  it('brings its words with it only when it loads (nothing of it is in the main translations)', () => {
    for (const lang of ['en', 'ar']) expect(readFileSync(join(SRC, `i18n/${lang}.ts`), 'utf8')).not.toContain('film');
    const home = readFileSync(join(SRC, 'features/home/i18n.ts'), 'utf8');
    expect(home).not.toMatch(/captions:/);
  });

  it('keeps its data and its pictures (every specialty, both languages) in a chunk of their own, asked for after the first paint', () => {
    // data.ts holds the addresses of the ~330 files; the page reaches it only through a dynamic import
    expect(names).not.toContain('features/home/film/data.ts');
    const section = readFileSync(join(SRC, 'features/home/film/FilmSection.tsx'), 'utf8');
    expect(section).toContain("import('./data')");
    const staticImports = section.split(/\r?\n/).filter((line) => line.startsWith('import ') && !line.startsWith('import type') && line.includes("'./data'"));
    expect(staticImports).toEqual([]);
    const data = readFileSync(join(SRC, 'features/home/film/data.ts'), 'utf8');
    expect(data).toContain("import.meta.glob('./assets/*', { query: '?url&no-inline', import: 'default', eager: true })");
  });

  it('the page itself carries only the six poster pictures of the default specialty (three per language)', () => {
    expect(names).toContain('features/home/film/posters.ts');
    const posters = readFileSync(join(SRC, 'features/home/film/posters.ts'), 'utf8');
    expect(posters.match(/ortho[.](en|ar)[.](slide|pdf|web1)[.]webp/g)).toHaveLength(6);
  });

  it('no longer carries the old hero picture (the tooth chart drawing) in the first load', () => {
    expect(names).not.toContain('features/home/HeroSample.tsx');
  });

  it('the pictures the page itself carries (the poster) are small', () => {
    let total = 0;
    for (const lang of ['en', 'ar']) {
      for (const kind of ['slide', 'pdf', 'web1']) {
        const size = statSync(join(SRC, `features/home/film/assets/ortho.${lang}.${kind}.webp`)).size;
        expect(size, `${lang} ${kind}`).toBeLessThan(40_000);
        if (lang === 'en') total += size;
      }
    }
    // one language is shown, so a visitor downloads one set of three
    expect(total).toBeLessThan(120_000);
  });

  it('every other picture is loaded on demand: a specialty and a language at a time, remembered after the first time', () => {
    const data = readFileSync(join(SRC, 'features/home/film/data.ts'), 'utf8');
    expect(data).toContain('export function loadFilmSet');
    expect(data).toContain('await fetch(');
    expect(data).toContain('cache.get(key)');
  });
});
