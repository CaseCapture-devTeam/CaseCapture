import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildDeck } from '../pptx/deck';
import { postprocessPptx } from '../pptx/postprocess';
import { buildInteractiveHtml, footerLine } from '../html';
import { makeRecorder, renderPdfBytes } from '../pdf/render';
import { baseFileName, sampleMark } from '../generate';
import { deckFixture, type DeckFixture } from './fixtures';
import { pdfPageTexts } from './pdfText';

vi.setConfig({ testTimeout: 120000 });

/**
 * Every file a SAMPLE case makes carries a clear mark on EVERY slide, page and section, and its name says Sample: a made-up sample can never be edited into a real case and
 * exported free without anybody noticing. Run for several specialties and both languages, with the real builders of the three kinds of file.
 */

const SPECIALTIES = ['ortho', 'endo', 'perio', 'sleep', 'cosmetic'] as const;
const SAMPLE = { v: 1 as const, at: 1_700_000_000_000, story: 'ortho' };

function sampleFixture(specialty: string, lang: 'en' | 'ar'): DeckFixture {
  return deckFixture({
    specialty,
    lang,
    journey: { stages: 3, steps: 2 },
    mutate: (f) => {
      f.c.sample = { ...SAMPLE, story: specialty };
      f.c.patient = { ...f.c.patient, name: lang === 'ar' ? 'مريض تجريبي' : 'Sample Patient' };
    },
    mutateCtx: (ctx) => {
      ctx.watermark = sampleMark(lang);
    },
  });
}

describe('the mark text', () => {
  it('says SAMPLE in both languages, and the file name says Sample in both', () => {
    expect(sampleMark('en')).toContain('SAMPLE');
    expect(sampleMark('ar')).toContain('SAMPLE');
    expect(sampleMark('ar')).toMatch(/[؀-ۿ]/);
    const base = deckFixture({ specialty: 'ortho', lang: 'en' }).c;
    expect(baseFileName({ ...base, sample: SAMPLE, patient: { ...base.patient, name: 'Sample Patient' } })).toBe('Sample_Patient_CaseCapture');
    expect(baseFileName({ ...base, sample: SAMPLE, patient: { ...base.patient, name: 'مريض تجريبي' } })).toBe('Sample_Patient_CaseCapture');
    expect(baseFileName({ ...base, patient: { ...base.patient, name: 'Jane Doe' } })).toBe('Jane_Doe_CaseCapture');
  });
});

describe.each(SPECIALTIES)('%s sample files', (specialty) => {
  describe.each(['en', 'ar'] as const)('in %s', (lang) => {
    it('PDF: every recorded page carries the mark, and so does every printed page', async () => {
      const f = sampleFixture(specialty, lang);
      const rec = makeRecorder();
      buildDeck(f.ctx, rec);
      expect(rec.slides.length).toBeGreaterThan(3);
      const mark = sampleMark(lang);
      const missing = rec.slides.map((s, i) => [i, JSON.stringify((s as unknown as { _ops: unknown[] })._ops).includes(JSON.stringify(mark).slice(1, -1))] as const).filter(([, has]) => !has).map(([i]) => i + 1);
      expect(missing, `pages without the mark`).toEqual([]);
      if (lang === 'en') {
        const bytes = await renderPdfBytes(rec);
        const pages = await pdfPageTexts(bytes);
        expect(pages).toHaveLength(rec.slides.length);
        pages.forEach((p, i) => expect(p, `page ${i + 1}`).toContain('SAMPLE'));
      }
    });

    it('PowerPoint: every slide of the file reaches the mark (on the slide itself or on its master)', async () => {
      const f = sampleFixture(specialty, lang);
      const { default: PptxGenJS } = await import('pptxgenjs');
      const pptx = new PptxGenJS();
      pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
      pptx.layout = 'W';
      if (lang === 'ar') pptx.rtlMode = true;
      buildDeck(f.ctx, pptx);
      const zip = await JSZip.loadAsync(await postprocessPptx((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer, f.c.output.transition));
      const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
      expect(slides.length).toBeGreaterThan(3);
      const bad: string[] = [];
      for (const s of slides) {
        const own = await zip.file(s)!.async('string');
        const relName = s.replace('slides/', 'slides/_rels/') + '.rels';
        const rels = zip.file(relName) ? await zip.file(relName)!.async('string') : '';
        const layout = /Target="\.\.\/slideLayouts\/([^"]+)"/.exec(rels)?.[1];
        const layoutXml = layout ? await zip.file(`ppt/slideLayouts/${layout}`)!.async('string') : '';
        if (!own.includes('SAMPLE') && !layoutXml.includes('SAMPLE')) bad.push(s);
      }
      expect(bad).toEqual([]);
    });

    it('web page: the mark is fixed at the foot of the page, so every section shows it and so does a printout', async () => {
      const f = sampleFixture(specialty, lang);
      const html = await buildInteractiveHtml(f.ctx);
      expect(html).toContain(footerLine(f.ctx));
      expect(footerLine(f.ctx)).toContain('SAMPLE');
      expect(footerLine(f.ctx)).toContain('position:fixed');
      // a real case's footer is the quiet grey line, never the amber label
      const plain = footerLine({ ...f.ctx, c: { ...f.ctx.c, sample: undefined } });
      expect(plain).not.toContain('ccsample');
      expect(footerLine(f.ctx)).toContain('ccsample');
    });
  });
});
