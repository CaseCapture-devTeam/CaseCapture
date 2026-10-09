import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, findingPhotoCase, fixtureCase, type FindingPhotoFixtureOptions } from './fixtures';
import { addPointPhoto } from '@/features/cases/pointPhotos';
import { FP_BOX } from '../findingPhotoPlan';
import { wrapRuns } from '../layout/wrap';
import { approxMeasure } from './measure';
import { renderSlideSvg } from './renderSvg';
import { STYLE_IDS } from '../looks/exportStyles';

/** The footer bar of every slide starts here (inches). */
const FOOTER_TOP = 7.5 - 0.72;
type Box = { x: number; y: number; w: number; h: number; fontSize?: number; rtlMode?: boolean; align?: string };
type Op = unknown[] & { 1: unknown; 2: Box };
const boxOf = (op: Op): Box => (op[0] === 'image' ? (op[1] as Box) : op[2]);

const deckOf = (lang: 'en' | 'ar', o: FindingPhotoFixtureOptions) => {
  const f = findingPhotoCase('ortho', { ...o, lang });
  return buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
};

describe('the findings-in-pictures slides in the on-screen preview', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const [name, o, pictures] of [
      ['one picture', { plan: [1] }, 1],
      ['six pictures, one finding each', { plan: [1, 1, 1, 1, 1, 1] }, 6],
      ['thirteen pictures of one finding', { plan: [13] }, 13],
      ['thirteen pictures over five findings', { plan: [2, 4, 1, 5, 1] }, 13],
      ['a very long finding name and a tooth caption', { plan: [4, 2], long: true, tooth: '16' }, 6],
      ['a picture under two findings', { plan: [2, 1], shared: true }, 4],
    ] as const) {
      it(`${name}, ${lang === 'en' ? 'English' : 'Arabic'}: as many slides as the plan says, every picture and every text inside its card and the page`, () => {
        const deck = deckOf(lang, o);
        const sec = deck.sections.find((s) => s.entry.kind === 'findingPhotos')!;
        expect(sec).toBeTruthy();
        expect(sec.slides.length).toBe(sec.entry.pages);
        const problems: string[] = [];
        let drawn = 0;
        sec.slides.forEach((slide, n) => {
          const ops = slide.ops as Op[];
          const images = ops.filter((op) => op[0] === 'image' && boxOf(op).y > 1.1 && boxOf(op).y < FOOTER_TOP);
          drawn += images.length;
          expect(images.length).toBeLessThanOrEqual(9);
          for (const op of images) {
            const b = boxOf(op);
            if (b.x < 0.3 || b.x + b.w > 13.04 || b.y < FP_BOX.y - 1e-6 || b.y + b.h > FP_BOX.bottom + 1e-6) problems.push(`slide ${n + 1}: a picture reaches ${(b.x + b.w).toFixed(2)} x ${(b.y + b.h).toFixed(2)}`);
          }
          // the cards (round rectangles) stay inside the slide's area and never overlap each other
          const cards = ops.filter((op) => op[0] === 'shape' && (op[2] as Box).y >= FP_BOX.y - 1e-6 && (op[2] as Box).y < FOOTER_TOP && (op[2] as Box).w > 12 && (op[2] as Box).h > 0.9) as Op[];
          expect(cards.length).toBeGreaterThan(0);
          cards.forEach((c, k) => {
            const b = c[2];
            if (b.y + b.h > FP_BOX.bottom + 1e-6) problems.push(`slide ${n + 1}: a card ends at ${(b.y + b.h).toFixed(2)}`);
            const next = cards[k + 1];
            if (next && next[2].y < b.y + b.h - 1e-6) problems.push(`slide ${n + 1}: two cards overlap`);
          });
          for (const op of ops.filter((x) => x[0] === 'text' && x[2].y > 1.1 && x[2].y < FOOTER_TOP)) {
            const b = op[2];
            const size = b.fontSize ?? 14;
            const lines = wrapRuns([{ text: String(op[1]) }], (r) => r.text, b.w * 72, (_r, t) => approxMeasure(t, size, false, false)).length;
            const need = (lines * size * 1.2) / 72;
            if (need > b.h + 0.03) problems.push(`slide ${n + 1}: "${String(op[1]).slice(0, 24)}" needs ${need.toFixed(2)} in, its box is ${b.h.toFixed(2)} in`);
            if (b.y + b.h > FOOTER_TOP + 1e-6) problems.push(`slide ${n + 1}: a text ends at ${(b.y + b.h).toFixed(2)} in`);
            if (lang === 'ar') expect(b.rtlMode, `slide ${n + 1}: ${String(op[1])}`).toBe(true);
          }
          const svg = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
          expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        });
        expect(problems).toEqual([]);
        expect(drawn).toBe(pictures);
      });
    }
  }

  it('the words are on the start side and the pictures beside them: left to right in English, mirrored in Arabic', () => {
    for (const lang of ['en', 'ar'] as const) {
      const sec = deckOf(lang, { plan: [2] }).sections.find((s) => s.entry.kind === 'findingPhotos')!;
      const ops = sec.slides[0]!.ops as Op[];
      const words = ops.find((op) => op[0] === 'text' && op[2].y > 1.1 && op[2].y < FOOTER_TOP && op[2].fontSize === FP_BOX.textFs)!;
      const pics = ops.filter((op) => op[0] === 'image' && boxOf(op).y > 1.1 && boxOf(op).y < FOOTER_TOP).map((op) => boxOf(op as Op));
      expect(pics).toHaveLength(2);
      if (lang === 'en') expect(Math.min(...pics.map((p) => p.x))).toBeGreaterThanOrEqual(words[2].x + words[2].w);
      else expect(Math.max(...pics.map((p) => p.x + p.w))).toBeLessThanOrEqual(words[2].x);
      // the first picture is the one next to the words
      const [first, second] = pics;
      if (lang === 'en') expect(first!.x).toBeLessThan(second!.x);
      else expect(first!.x).toBeGreaterThan(second!.x);
    }
  });

  it('a case with no picture on any finding gets the very same deck as before: links to pictures that are gone change not one slide, one shape or one word', () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = fixtureCase('ortho', { lang });
      const plainDeck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
      const dead = { ...f.c, pointPhotos: addPointPhoto(undefined, 'c:crowding', 'gone') };
      const deadDeck = buildPreviewDeck(buildLivePreviewContext(dead, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
      const flat = (d: typeof plainDeck) => JSON.stringify(d.sections.map((x) => [x.entry, x.slides.map((sl) => sl.ops)]));
      expect(flat(deadDeck)).toBe(flat(plainDeck));
      expect(plainDeck.sections.some((x) => x.entry.kind === 'findingPhotos')).toBe(false);
    }
  });

  it.each(STYLE_IDS.filter((x) => x !== 'patient' && x !== 'social'))('the %s look draws the slide inside the page, light or dark, in both languages', (style) => {
    for (const lang of ['en', 'ar'] as const) {
      const f = findingPhotoCase('ortho', { lang, plan: [4, 2, 1], long: true, tooth: '16' });
      f.c.output = { ...f.c.output, style: style as never };
      const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
      const sec = deck.sections.find((x) => x.entry.kind === 'findingPhotos')!;
      expect(sec.slides.length).toBeGreaterThan(0);
      for (const slide of sec.slides) {
        const images = (slide.ops as Op[]).filter((op) => op[0] === 'image' && boxOf(op).y > 1.1 && boxOf(op).y < FOOTER_TOP);
        expect(images.length).toBeGreaterThan(0);
        for (const op of images) expect(boxOf(op).y + boxOf(op).h).toBeLessThanOrEqual(FP_BOX.bottom + 1e-6);
        expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
      }
    }
  });
});
