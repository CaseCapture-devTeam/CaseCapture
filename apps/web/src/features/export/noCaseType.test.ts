import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildInteractiveHtml } from './html';
import { buildDeck } from './pptx/deck';
import { postprocessPptx } from './pptx/postprocess';
import { planDisplayRows } from './planRows';
import { deckFixture } from './verify/fixtures';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });

/** A case with no case type (what a new case is now) must print no case type anywhere: no chip, no "Case type" row, no stray separator. */
async function coverXml(casetype: string, lang: 'en' | 'ar' = 'en') {
  const f = deckFixture({ lang, mutate: (x) => void (x.c.casetype = casetype) });
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
  pptx.layout = 'W';
  if (lang === 'ar') pptx.rtlMode = true;
  buildDeck(f.ctx, pptx);
  const buf = await postprocessPptx((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer, f.c.output.transition);
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
  const xml = await Promise.all(slides.map((n) => zip.file(n)!.async('string')));
  return { f, all: xml.join('\n'), first: xml[slides.findIndex((n) => /slide1\.xml$/.test(n))] };
}

describe('a case with no case type', () => {
  it('prints no chip on the cover and no case-type text anywhere in the deck (English)', async () => {
    const { first, all } = await coverXml('');
    expect(first).not.toContain('<a:t>CASE</a:t>');
    expect(all).not.toContain('<a:t>Case type</a:t>');
  });

  it('prints no chip on the cover of an Arabic deck', async () => {
    const { first } = await coverXml('', 'ar');
    expect(first).not.toContain('<a:t>حالة</a:t>');
    expect(first).not.toContain('<a:t>الحالة</a:t>');
  });

  it('still prints the chosen case type as the cover chip', async () => {
    const { first } = await coverXml('Class II div 1');
    expect(first).toContain('CLASS II DIV 1');
  });

  it('the web page has no case-type chip, and the chosen one is shown as the chip', async () => {
    for (const [casetype, chip] of [['', false], ['  ', false], ['Class II div 1', true]] as const) {
      const f = deckFixture({ lang: 'en', mutate: (x) => void (x.c.casetype = casetype) });
      const html = await buildInteractiveHtml(f.ctx);
      expect(/<div class="chip reveal">/.test(html), `chip for "${casetype}"`).toBe(chip);
      if (chip) expect(html).toContain('<div class="chip reveal">Class II div 1</div>');
    }
  });

  it('adds no "Case type" row to the plan table', () => {
    const plan = [{ id: 'a', label: 'Diagnosis', values: ['Crowding'] }];
    expect(planDisplayRows({ casetype: '', plan }, 'Case type').map((r) => r.label)).toEqual(['Diagnosis']);
  });
});
