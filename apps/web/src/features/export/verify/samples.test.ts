/**
 * Not a test: writes an Arabic PDF, an Arabic PowerPoint and an Arabic web page (and the English ones) into apps/web/.tmp-export-samples
 * so a person can open them. Runs only with  WRITE_EXPORT_SAMPLES=1 npx vitest run src/features/export/verify/samples.test.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'vitest';
import { buildDeck } from '../pptx/deck';
import { makeRecorder, renderPdf } from '../pdf/render';
import { buildInteractiveHtml } from '../html';
import { deckFixture, loadFontFromDisk } from './fixtures';

const on = process.env.WRITE_EXPORT_SAMPLES === '1';
const dir = resolve(process.cwd(), '.tmp-export-samples');

describe.skipIf(!on)('write export samples', () => {
  for (const lang of ['ar', 'en'] as const) {
    it(`PDF ${lang}`, async () => {
      mkdirSync(dir, { recursive: true });
      const f = deckFixture({ lang });
      const rec = makeRecorder();
      buildDeck(f.ctx, rec);
      const { bytes, warnings } = await renderPdf(rec, { loadFont: loadFontFromDisk });
      writeFileSync(resolve(dir, `sample-${lang}.pdf`), bytes);
      console.log(`PDF ${lang}: ${bytes.length} bytes, warnings: ${JSON.stringify(warnings)}`);
    }, 60000);
    it(`HTML ${lang}`, async () => {
      mkdirSync(dir, { recursive: true });
      const f = deckFixture({ lang });
      const html = await buildInteractiveHtml(f.ctx);
      writeFileSync(resolve(dir, `sample-${lang}.html`), html);
      console.log(`HTML ${lang}: ${html.length} bytes`);
    }, 60000);
  }
});
