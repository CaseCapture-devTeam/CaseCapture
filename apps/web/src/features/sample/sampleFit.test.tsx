import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import type { PhotoRecord } from '@/domain/types';
import { buildLivePreviewContext } from '@/features/export/context';
import { buildPreviewDeck } from '@/features/export/preview/buildPreview';
import { fakeThumbs } from '@/features/export/preview/fixtures';
import { approxMeasure } from '@/features/export/preview/measure';
import { renderSlideSvg } from '@/features/export/preview/renderSvg';
import { sampleMark } from '@/features/export/generate';
import { buildSampleCase, linkSamplePhotos } from './build';
import { loadRecipe } from './recipes';

vi.setConfig({ testTimeout: 120000 });

/** The footer bar of every slide starts here (inches): nothing of a table may reach below it. */
const FOOTER_TOP = 7.5 - 0.72;

function lowestCell(slide: { background: string; ops: unknown[][] }): number {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
  let low = 0;
  for (const el of host.querySelectorAll('[data-part="cell-border"], [data-part="cell-fill"]')) low = Math.max(low, Number(el.getAttribute('y')) + Number(el.getAttribute('height')));
  return low;
}

/** The real sample of a specialty, with a stand-in picture for each drawing (the same categories, order and links as the real thing). */
async function sampleOf(id: string, lang: 'en' | 'ar') {
  const recipe = (await loadRecipe(id))!;
  const sp = BUILT_IN_SPECIALTIES[id]!;
  let c = await buildSampleCase(recipe, { lang, now: Date.UTC(2026, 9, 14), untitled: (n) => `Stage ${n}` });
  const photos: PhotoRecord[] = recipe.photos.map((p, i) => ({
    id: `sp${i}`, caseId: c.id, name: p.name, category: p.cat, order: i, cover: !!p.cover, w: p.kind === 'smile' ? 1600 : 1200, h: 1200,
    blob: new Blob(['full'], { type: 'image/jpeg' }), thumb: new Blob(['t' + i], { type: 'image/jpeg' }), mime: 'image/jpeg', createdAt: 1,
  }));
  c = linkSamplePhotos(c, recipe.photos.map((spec, i) => ({ spec, photo: { id: `sp${i}`, category: spec.cat } })));
  return { c, sp, photos, recipe };
}

describe.each(['ortho', 'prostho', 'cosmetic', 'perio', 'endo', 'sleep'])('the %s sample, as the files print it', (id) => {
  describe.each(['en', 'ar'] as const)('in %s', (lang) => {
    it('every record, table and slide fits above the footer, and every slide of the preview carries the SAMPLE mark', async () => {
      const f = await sampleOf(id, lang);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), watermark: sampleMark(lang) });
      const deck = buildPreviewDeck(ctx);
      expect(deck.sections.length).toBeGreaterThan(5);
      const tooLow: string[] = [];
      const unmarked: string[] = [];
      let slides = 0;
      for (const sec of deck.sections) {
        sec.slides.forEach((slide, i) => {
          slides++;
          const low = sec.entry.kind === 'widget' ? lowestCell(slide) : 0; // (the clinical records are the ones that grow with the data, as in slideFit.test)
          if (low > FOOTER_TOP + 1e-6) tooLow.push(`${sec.entry.id} ${i + 1}/${sec.slides.length}: ${low.toFixed(2)} in`);
          if (!JSON.stringify(slide.ops).includes('SAMPLE')) unmarked.push(`${sec.entry.id} ${i + 1}`);
        });
      }
      expect(slides).toBeGreaterThan(8);
      expect(tooLow, 'tables that run past the footer').toEqual([]);
      expect(unmarked, 'slides without the mark').toEqual([]);
    });
  });
});
