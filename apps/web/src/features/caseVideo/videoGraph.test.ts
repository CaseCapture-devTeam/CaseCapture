import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * THE FILM'S ENGINE IS LAZY. Drawing, recording, the music, the storyboard and the patient page's word tables (which the film's words come from) are loaded with
 * `import()` only when a video is made. So neither the app's first load nor the checkout may reach them through a static import. The graph is walked from the source
 * text with STATIC edges only (`import x from`, `export ... from`; type-only imports are erased when the app is built, and `import()` is a lazy edge, so neither counts).
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const ext of EXTENSIONS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile() && /\.(ts|tsx)$/.test(candidate)) return candidate;
  }
  return null;
}

/** Static module specifiers: real imports and re-exports, without `import type` and without `import()`. */
function staticSpecifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"\n;]*?\s+from\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  return out;
}

function staticGraph(entry: string): string[] {
  const files = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const spec of staticSpecifiers(file)) {
      const next = resolve(file, spec);
      if (next) queue.push(next);
    }
  }
  return [...files].map((f) => path.relative(SRC, f).replace(/\\/g, '/'));
}

/** The film's own files: the engine folder, and the module that loads it. */
const HEAVY = (f: string): boolean => f.startsWith('features/export/video/') && !LIGHT.has(f);
/** The light files of the video folder that the export page needs to ask "can this case make a video?" (no drawing, no recording, no word tables). */
const LIGHT = new Set(['features/export/video/readiness.ts', 'features/export/video/types.ts', 'features/export/video/words.ts']);
const HEAVY_NAMES = [
  'features/caseVideo/make.ts',
  'features/export/video/engine.ts',
  'features/export/video/draw.ts',
  'features/export/video/layout.ts',
  'features/export/video/music.ts',
  'features/export/video/input.ts',
  'features/export/video/storyboard.ts',
  'features/export/video/style.ts',
  'features/export/video/templates.ts',
  'features/export/video/timeline.ts',
  'features/export/video/fit.ts',
  'features/export/video/record.ts',
  'features/export/video/text.ts',
  'features/export/video/ease.ts',
];

describe('the walk itself works', () => {
  it('finds real files from the app entry', () => {
    const g = staticGraph(path.join(SRC, 'main.tsx'));
    expect(g).toContain('main.tsx');
    expect(g.length).toBeGreaterThan(20);
  });

  it('would notice: the studio statically imports its hook, `make.ts` reaches the engine through import() only, and the doorway reaches the studio through import() only', () => {
    expect(staticGraph(path.join(SRC, 'features/caseVideo/studio/StudioDialog.tsx'))).toContain('features/caseVideo/studio/useVideoStudio.ts');
    expect(staticGraph(path.join(SRC, 'features/caseVideo/studio/StudioDialog.tsx'))).toEqual(expect.arrayContaining(['features/export/video/style.ts', 'features/export/video/preview.ts', 'features/export/video/storyboard.ts']));
    expect(staticGraph(path.join(SRC, 'features/caseVideo/CaseVideoStudio.tsx'))).not.toContain('features/caseVideo/studio/StudioDialog.tsx');
    expect(readFileSync(path.join(SRC, 'features/caseVideo/CaseVideoStudio.tsx'), 'utf8')).toMatch(/lazy\(\(\) => import\('\.\/studio\/StudioDialog'\)\)/);
    expect(staticGraph(path.join(SRC, 'features/caseVideo/make.ts'))).not.toContain('features/export/video/engine.ts');
    expect(readFileSync(path.join(SRC, 'features/caseVideo/make.ts'), 'utf8')).toMatch(/import\('@\/features\/export\/video\/engine'\)/);
    expect(readFileSync(path.join(SRC, 'features/caseVideo/studio/useVideoStudio.ts'), 'utf8')).toMatch(/import\('\.\.\/make'\)/);
    // a walk from the engine does reach the drawing, the music and the recorder
    const engine = staticGraph(path.join(SRC, 'features/export/video/engine.ts'));
    expect(engine).toEqual(expect.arrayContaining(['features/export/video/draw.ts', 'features/export/video/music.ts', 'features/export/video/record.ts', 'features/export/video/timeline.ts']));
    // the MP4 writer is a lazy edge of the engine too: nothing static reaches it
    expect(engine.some((f) => f.includes('mp4-muxer'))).toBe(false);
    expect(readFileSync(path.join(SRC, 'features/export/video/engine.ts'), 'utf8')).toContain("=> import('mp4-muxer')");
  });
});

describe('the app does not carry the film until a video is made', () => {
  const entries: Record<string, string> = {
    'the app (first load)': 'main.tsx',
    'the checkout': 'features/billing/CheckoutDialog.tsx',
  };
  for (const [name, entry] of Object.entries(entries)) {
    it(`${name} reaches no drawing, recording, music, input or word-table code of the film`, () => {
      const g = staticGraph(path.join(SRC, entry));
      expect(g.filter(HEAVY)).toEqual([]);
      for (const heavy of HEAVY_NAMES) expect(g, heavy).not.toContain(heavy);
    });
  }

  it('the readiness file the export page imports is light: it reaches only the photo helpers and the types', () => {
    const g = staticGraph(path.join(SRC, 'features/export/video/readiness.ts'));
    expect(g.filter(HEAVY)).toEqual([]);
  });

  it('the export page (its own chunk) shows the Video tile, but still does not carry the engine, the preview or the studio', () => {
    const g = staticGraph(path.join(SRC, 'features/cases/editor/ExportStep.tsx'));
    expect(g).toContain('features/caseVideo/CaseVideoStudio.tsx');
    expect(g).not.toContain('features/caseVideo/studio/StudioDialog.tsx');
    expect(g).not.toContain('features/export/video/preview.ts');
    for (const heavy of HEAVY_NAMES) expect(g, heavy).not.toContain(heavy);
  });

  it('the case menu (the editor) does not carry the engine either', () => {
    const g = staticGraph(path.join(SRC, 'features/cases/editor/CaseMenu.tsx'));
    for (const heavy of HEAVY_NAMES) expect(g, heavy).not.toContain(heavy);
  });
});
