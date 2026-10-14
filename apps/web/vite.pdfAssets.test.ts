// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PDF_GLOB_IGNORES, isPdfRuntimeAsset, pdfRuntimeMatch } from './vite.pdfAssets';

const dist = new URL('./dist/', import.meta.url);
const built = existsSync(new URL('sw.js', dist));

describe('Arabic PDF files stay out of the precache and are cached when first used', () => {
  it('the runtime rule matches the engine chunk and the two fonts, and nothing else', () => {
    expect(isPdfRuntimeAsset('/assets/fontkit.es-b9ROW80I.js')).toBe(true);
    expect(isPdfRuntimeAsset('/fonts/plexar-400.ttf')).toBe(true);
    expect(isPdfRuntimeAsset('/fonts/plexar-700.ttf')).toBe(true);
    for (const other of ['/assets/index-abc.js', '/fonts/outfit.ttf', '/ocr/worker.min.js', '/assets/generate-TfwBpAC_.js', '/fonts/plexar-OFL.txt']) expect(isPdfRuntimeAsset(other), other).toBe(false);
  });

  it('the rule given to the service worker stands on its own (workbox copies its text into sw.js, where this file does not exist)', () => {
    // rebuilt from its text in a scope with none of this module's names: any outside name it used would throw here, as it did in the worker
    const alone = new Function(`return (${pdfRuntimeMatch.toString()})`)() as typeof pdfRuntimeMatch;
    const ask = (path: string) => alone({ url: new URL(`https://app.example${path}`) });
    expect(ask('/assets/fontkit.es-b9ROW80I.js')).toBe(true);
    expect(ask('/fonts/plexar-700.ttf')).toBe(true);
    expect(ask('/assets/index-abc.js')).toBe(false);
    expect(ask('/ocr/worker.min.js')).toBe(false);
  });

  it('the ignore patterns cover the same files', () => {
    expect(PDF_GLOB_IGNORES).toEqual(['assets/fontkit*.js', 'fonts/plexar-*.ttf']);
  });

  // Needs `npm run build` first (it checks the worker the build wrote); skipped when there is no build folder.
  it.skipIf(!built)('in the built worker: not precached, but cached at runtime; the chunk and fonts exist', () => {
    const sw = readFileSync(new URL('sw.js', dist), 'utf8');
    // not in the precache list (the runtime rule below names the files in its pattern, so look at the list entries: url:"...")
    expect(sw).not.toMatch(/url:"[^"]*fontkit/);
    expect(sw).not.toMatch(/url:"[^"]*plexar/);
    expect(sw).toContain('pdf-arabic');
    // the rule that picks those files must not call a name that only exists in the build config (the worker has no such function)
    expect(sw).not.toMatch(/isPdfRuntimeAsset|pdfRuntimeMatch/);
    // the font engine chunk now sits in the heavy folder (vite.chunks.ts), cached by the "heavy-engines" rule the first time it is used
    expect(readdirSync(new URL('assets/heavy/', dist)).some((f) => /^fontkit.*\.js$/.test(f))).toBe(true);
    expect(existsSync(new URL('fonts/plexar-400.ttf', dist)) && existsSync(new URL('fonts/plexar-700.ttf', dist))).toBe(true);
  });
});
