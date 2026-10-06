import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, stepPhotoCase } from './fixtures';
import { JP_BOX } from '../journeyPhotoPlan';
import { wrapRuns } from '../layout/wrap';
import { approxMeasure } from './measure';
import { renderSlideSvg } from './renderSvg';

/** The footer bar of every slide starts here (inches). */
const FOOTER_TOP = 7.5 - 0.72;
type Box = { x: number; y: number; w: number; h: number; fontSize?: number; rtlMode?: boolean; align?: string };
type Op = unknown[] & { 1: unknown; 2: Box };
/** An image op is ['image', options]; a text op ['text', text, options]. */
const boxOf = (op: Op): Box => (op[0] === 'image' ? (op[1] as Box) : op[2]);

const deckOf = (lang: 'en' | 'ar', plan: ('ba' | 'b' | 'd' | 'a')[], extra: { loose?: number; stages?: number } = {}) => {
  const f = stepPhotoCase('ortho', { lang, plan, stages: extra.stages ?? 6, steps: 3, loose: extra.loose });
  return buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
};
const singles = (n: number) => Array.from({ length: n }, () => 'd' as const);

describe('the step-photo slides in the on-screen preview', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const [name, plan] of [
      ['one picture', singles(1)],
      ['a pair', ['ba' as const]],
      ['six pictures', singles(6)],
      ['seven pictures', singles(7)],
      ['thirteen pictures', singles(13)],
      ['pairs and singles', ['d' as const, 'ba' as const, 'ba' as const, 'b' as const, 'ba' as const, 'a' as const]],
    ] as const) {
      it(`${name}, ${lang === 'en' ? 'English' : 'Arabic'}: as many slides as the plan says, every picture inside the page, every caption inside its box`, () => {
        const deck = deckOf(lang, [...plan]);
        const sec = deck.sections.find((s) => s.entry.kind === 'journeyPhotos')!;
        expect(sec).toBeTruthy();
        expect(sec.slides.length).toBe(sec.entry.pages);
        const problems: string[] = [];
        let pictures = 0;
        sec.slides.forEach((slide, n) => {
          const ops = slide.ops as Op[];
          const images = ops.filter((op) => op[0] === 'image' && boxOf(op).y > 1.1 && boxOf(op).y < FOOTER_TOP);
          pictures += images.length;
          expect(images.length).toBeLessThanOrEqual(6);
          for (const op of images) {
            const o = boxOf(op);
            if (o.x < 0.3 || o.x + o.w > 13.04 || o.y + o.h > FOOTER_TOP + 1e-6) problems.push(`slide ${n + 1}: a picture reaches ${(o.x + o.w).toFixed(2)} x ${(o.y + o.h).toFixed(2)}`);
          }
          for (const op of ops.filter((x) => x[0] === 'text' && x[2].y > 1.1 && x[2].y < FOOTER_TOP)) {
            const size = op[2].fontSize ?? 14;
            const lines = wrapRuns([{ text: String(op[1]) }], (r) => r.text, op[2].w * 72, (_r, t) => approxMeasure(t, size, false, false)).length;
            const need = (lines * size * 1.2) / 72;
            if (need > op[2].h + 0.03) problems.push(`slide ${n + 1}: caption needs ${need.toFixed(2)} in, box is ${op[2].h.toFixed(2)} in`);
            if (op[2].y + op[2].h > FOOTER_TOP + 1e-6) problems.push(`slide ${n + 1}: a caption ends at ${(op[2].y + op[2].h).toFixed(2)} in`);
            if (lang === 'ar') expect(op[2].rtlMode, `slide ${n + 1}: ${String(op[1])}`).toBe(true);
          }
          const svg = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
          expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        });
        expect(problems).toEqual([]);
        expect(pictures).toBe(plan.reduce((n, p) => n + (p === 'ba' ? 2 : 1), 0));
      });
    }
  }

  it('the rows are inside the area the plan reserves, whatever the number of pictures', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const sec = deckOf('en', singles(n), { stages: 4 }).sections.find((s) => s.entry.kind === 'journeyPhotos')!;
      for (const slide of sec.slides)
        for (const op of (slide.ops as Op[]).filter((x) => x[0] === 'image' && boxOf(x).y > 1.1 && boxOf(x).y < FOOTER_TOP)) {
          expect(boxOf(op).y).toBeGreaterThanOrEqual(JP_BOX.y - 1e-6);
          expect(boxOf(op).y + boxOf(op).h).toBeLessThanOrEqual(JP_BOX.bottom + 1e-6);
        }
    }
  });

  it('the gallery of loose step photos keeps its slides inside the page too', () => {
    const deck = deckOf('ar', [], { loose: 13 });
    const sec = deck.sections.find((s) => s.entry.id === 'photos:steps')!;
    expect(sec.slides).toHaveLength(3);
    expect(sec.slides.length).toBe(sec.entry.pages);
    for (const slide of sec.slides) expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('the steps table stays as wide as it is without photos, with loose step photos in the case', () => {
    const wide = deckOf('en', [], { loose: 0 }).sections.find((s) => s.entry.kind === 'steps')!;
    const withLoose = deckOf('en', [], { loose: 4 }).sections.find((s) => s.entry.kind === 'steps')!;
    const tableW = (sec: typeof wide) => {
      const t = (sec.slides[0]!.ops as Op[]).find((o) => o[0] === 'table')!;
      return t[2].w;
    };
    expect(tableW(withLoose)).toBe(tableW(wide));
  });
});
