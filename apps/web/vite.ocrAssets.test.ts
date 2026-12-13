// @vitest-environment node
import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentTypeOf, ocrAssets, ocrAssetsPlugin } from './vite.ocrAssets';
import { OCR_CORE_PLAIN, OCR_CORE_SIMD, OCR_WORKER_FILE, ocrLangFile } from './src/features/reader/assets';

describe('ocr assets plugin', () => {
  it('finds every file the reader asks for (names match src/features/reader/assets.ts) and they exist', () => {
    const names = ocrAssets().map((a) => a.name);
    expect(names).toEqual(expect.arrayContaining([OCR_WORKER_FILE, OCR_CORE_SIMD, OCR_CORE_PLAIN, ocrLangFile('eng'), ocrLangFile('ara')]));
    for (const a of ocrAssets()) expect(statSync(a.from).size).toBeGreaterThan(50_000);
  });

  it('serves scripts as JavaScript and language data as plain bytes (never marked as already-gzipped content)', () => {
    expect(contentTypeOf('worker.min.js')).toMatch(/javascript/);
    expect(contentTypeOf('eng.traineddata.gz')).toBe('application/octet-stream');
  });

  it('emits the files under ocr/ in the build output', () => {
    const emitted: { fileName: string; size: number }[] = [];
    const plugin = ocrAssetsPlugin();
    const generate = plugin.generateBundle as (this: { emitFile(f: { fileName: string; source: Uint8Array }): void }) => void;
    generate.call({ emitFile: (f) => emitted.push({ fileName: f.fileName, size: f.source.length }) });
    expect(emitted.map((e) => e.fileName).sort()).toEqual(ocrAssets().map((a) => `ocr/${a.name}`).sort());
    expect(emitted.every((e) => e.size > 50_000)).toBe(true);
  });
});
