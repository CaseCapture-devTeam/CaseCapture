// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PDF_GLOB_IGNORES, isPdfRuntimeAsset } from './vite.pdfAssets';

const dist = new URL('./dist/', import.meta.url);
const built = existsSync(new URL('sw.js', dist));

describe('Arabic PDF files stay out of the precache and are cached when first used', () => {
  it('the runtime rule matches the engine chunk and the two fonts, and nothing else', () => {
    expect(isPdfRuntimeAsset('/assets/fontkit.es-b9ROW80I.js')).toBe(true);
    expect(isPdfRuntimeAsset('/fonts/plexar-400.ttf')).toBe(true);
    expect(isPdfRuntimeAsset('/fonts/plexar-700.ttf')).toBe(true);
    for (const other of ['/assets/index-abc.js', '/fonts/outfit.ttf', '/ocr/worker.min.js', '/assets/generate-TfwBpAC_.js', '/fonts/plexar-OFL.txt']) expect(isPdfRuntimeAsset(other), other).toBe(false);
  });

  it('the ignore patterns cover the same files', () => {
    expect(PDF_GLOB_IGNORES).toEqual(['assets/fontkit*.js', 'fonts/plexar-*.ttf']);
  });

  // Needs `npm run build` first (it checks the worker the build wrote); skipped when there is no build folder.
  it.skipIf(!built)('in the built worker: not precached, but cached at runtime; the chunk and fonts exist', () => {
    const sw = readFileSync(new URL('sw.js', dist), 'utf8');
    expect(sw).not.toMatch(/fontkit/);
    expect(sw).not.toMatch(/plexar/);
    expect(sw).toContain('pdf-arabic');
    expect(readdirSync(new URL('assets/', dist)).some((f) => /^fontkit.*\.js$/.test(f))).toBe(true);
    expect(existsSync(new URL('fonts/plexar-400.ttf', dist)) && existsSync(new URL('fonts/plexar-700.ttf', dist))).toBe(true);
  });
});
