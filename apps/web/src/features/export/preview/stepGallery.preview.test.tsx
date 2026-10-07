import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, stepPhotoCase } from './fixtures';
import { approxMeasure } from './measure';
import { renderSlideSvg } from './renderSvg';

const deckOf = (lang: 'en' | 'ar', style?: string) => {
  const f = stepPhotoCase('cosmetic', { lang, plan: ['ba', 'd'], stages: 3, steps: 3, loose: 3 });
  if (style) f.c.output.style = style as never;
  return { f, deck: buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })) };
};
const svgOf = (slide: Parameters<typeof renderSlideSvg>[0]) => renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
/** The pictures of the case on a slide (the footer's wordmark is not one of them). */
const hrefs = (svg: string) => [...svg.matchAll(/<image[^>]*\shref="([^"]*)"/g)].map((m) => m[1]!).filter((h) => h.startsWith('blob:thumb-'));

describe('the preview of the gallery of loose step photos ("Treatment photos")', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const style of [undefined, 'dark', 'brand'] as const) {
      it(`draws every loose picture with its real source (${lang}, ${style ?? 'default look'})`, () => {
        const { deck } = deckOf(lang, style);
        const sec = deck.sections.find((s) => s.entry.id === 'photos:steps')!;
        expect(sec).toBeTruthy();
        const sources = sec.slides.flatMap((s) => hrefs(svgOf(s)));
        expect(sources.sort()).toEqual(['blob:thumb-loose0', 'blob:thumb-loose1', 'blob:thumb-loose2']);
      });
    }
  }

  it('leaves the "Treatment photos by step" slide and an ordinary photo slide as they were: all their pictures are there', () => {
    const { deck } = deckOf('en');
    const byStep = deck.sections.find((s) => s.entry.id === 'journeyPhotos')!;
    expect(byStep.slides.flatMap((s) => hrefs(svgOf(s))).length).toBe(3);
    const ordinary = deck.sections.find((s) => s.entry.kind === 'photos' && s.entry.id !== 'photos:steps')!;
    if (ordinary) for (const s of ordinary.slides) for (const h of hrefs(svgOf(s))) expect(h).toMatch(/^blob:thumb-/);
  });

  it('the loose pictures of the context carry the thumbnails, like every other photo of it', () => {
    const f = stepPhotoCase('cosmetic', { plan: ['ba'], loose: 2 });
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    expect(ctx.stepBucket.map((p) => p.dataUrl)).toEqual(['blob:thumb-loose0', 'blob:thumb-loose1']);
  });
});
