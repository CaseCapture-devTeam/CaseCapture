// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sorterAssets, sorterAssetsPlugin, sorterContentType } from './vite.sorterAssets';
import { EMBED_MODEL_FILE, FACE_MODEL_FILE, SORTER_WASM_FILES } from './src/features/photos/sorter/assets';

const sha = (file: string) => createHash('sha256').update(readFileSync(new URL(`./public/sorter/${file}`, import.meta.url))).digest('hex');

describe('photo sorter assets plugin', () => {
  it('finds every engine file the sorter asks for, and they exist', () => {
    expect(sorterAssets().map((a) => a.name).sort()).toEqual([...SORTER_WASM_FILES].sort());
    for (const a of sorterAssets()) expect(statSync(a.from).size).toBeGreaterThan(100_000);
  });

  it('serves scripts as JavaScript and the engine as WebAssembly', () => {
    expect(sorterContentType('vision_wasm_internal.js')).toMatch(/javascript/);
    expect(sorterContentType('vision_wasm_internal.wasm')).toBe('application/wasm');
  });

  it('emits the files under sorter/wasm/ in the build output', () => {
    const emitted: string[] = [];
    const generate = sorterAssetsPlugin().generateBundle as (this: { emitFile(f: { fileName: string; source: Uint8Array }): void }) => void;
    generate.call({ emitFile: (f) => emitted.push(f.fileName) });
    expect(emitted.sort()).toEqual(SORTER_WASM_FILES.map((n) => `sorter/wasm/${n}`).sort());
  });

  it('the two models are the exact files Google publishes (checked by their SHA-256)', () => {
    expect(sha(FACE_MODEL_FILE)).toBe('b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f');
    expect(sha(EMBED_MODEL_FILE)).toBe('bbbb4c51a55a53905af1daec995ca1aae355046f8839bb8c9f5ce9271394bc40');
  });
});
