import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KNOWN_WIDGET_IDS } from '@casecapture/shared';
import { pageTitle, MAX_TITLE_CHARS } from '@/features/specialties/widgets/slides';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, fixtureCase, fullestCase, journeyCase } from './fixtures';
import { buildClosingQr } from '../closingQr';
import { madeWith } from '../madeWith';
import { STYLE_IDS } from '../looks/exportStyles';
import { wrapRuns } from '../layout/wrap';
import { approxMeasure } from './measure';
import { renderSlideSvg } from './renderSvg';

/** The footer bar of every slide starts here (inches): nothing of a clinical table may reach below it. */
const FOOTER_TOP = 7.5 - 0.72;

/** The lowest edge of any table cell on a slide, in inches (0 when it has no table). */
function lowestCell(slide: { background: string; ops: unknown[][] }): number {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
  let low = 0;
  for (const el of host.querySelectorAll('[data-part="cell-border"], [data-part="cell-fill"]')) low = Math.max(low, Number(el.getAttribute('y')) + Number(el.getAttribute('height')));
  return low;
}

describe('a clinical table never runs off its slide', () => {
  for (const lang of ['en', 'ar'] as const) {
    it(`every tool at its fullest, ${lang === 'en' ? 'English' : 'Arabic'}: the lowest table cell is above the footer bar`, () => {
      const f = fullestCase('ortho', KNOWN_WIDGET_IDS, lang);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      const deck = buildPreviewDeck(ctx);
      const sections = deck.sections.filter((s) => s.entry.kind === 'widget');
      // every tool made at least one slide
      expect(sections.map((s) => s.entry.ref).sort()).toEqual([...KNOWN_WIDGET_IDS].sort());
      const tooLow: string[] = [];
      let slides = 0;
      for (const sec of sections) {
        sec.slides.forEach((slide, i) => {
          slides++;
          const low = lowestCell(slide);
          if (low > FOOTER_TOP + 1e-6) tooLow.push(`${sec.entry.ref} slide ${i + 1}/${sec.slides.length}: ${low.toFixed(2)} in`);
        });
      }
      expect(tooLow, `tables that run past ${FOOTER_TOP.toFixed(2)} in`).toEqual([]);
      expect(slides).toBeGreaterThan(KNOWN_WIDGET_IDS.length); // the long records continue on further slides
    }, 120_000);
  }

  it('the slide titles of the fullest records stay short enough for the header bar', () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = fullestCase('ortho', KNOWN_WIDGET_IDS, lang);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      const heads = buildPreviewDeck(ctx)
        .sections.filter((s) => s.entry.kind === 'widget')
        .flatMap((s) => s.slides.map((slide) => ({ ref: s.entry.ref, title: String(slide.ops.find((o) => o[0] === 'text')?.[1] ?? '') })));
      for (const h of heads) expect(h.title.length, `${h.ref}: ${h.title}`).toBeLessThanOrEqual(MAX_TITLE_CHARS + 12);
    }
  }, 120_000);
});

describe('pageTitle', () => {
  const page = (suffix?: string) => ({ suffix, table: { head: [], rows: [] } });
  it('joins the entry title and the suffix, and keeps a short one as it is', () => {
    expect(pageTitle('Root canal record', page('Tooth 36'))).toBe('Root canal record — Tooth 36');
    expect(pageTitle('Root canal record', page())).toBe('Root canal record');
  });
  it('writes a part number without a dash, and keeps it when the rest is cut', () => {
    expect(pageTitle('Sleep record', page('(2 of 3)'))).toBe('Sleep record (2 of 3)');
    const long = pageTitle('Sleep apnoea screening', page('Screening · Body measures · Sleep study · Oral appliance and everything else (2 of 3)'));
    expect(long.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(long.endsWith('(2 of 3)')).toBe(true);
    expect(long).toContain('…');
    expect(pageTitle('سجل النوم', page('الفحص · قياسات الجسم · دراسة النوم · الجهاز الفموي وأشياء أخرى كثيرة (2 من 3)')).endsWith('(2 من 3)')).toBe(true);
  });
});

describe('the treatment journey slide never overflows', () => {
  type Op = unknown[] & { 1: unknown; 2: { x: number; y: number; w: number; h: number; fontSize?: number; bold?: boolean } };
  const textLines = (op: Op): number => {
    const raw = op[1];
    const o = op[2];
    const size = o.fontSize ?? 14;
    const runs = (Array.isArray(raw) ? raw : [{ text: String(raw), options: {} }]) as { text: string; options?: { fontSize?: number; bold?: boolean; breakLine?: boolean } }[];
    const logical: typeof runs[] = [[]];
    runs.forEach((r) => {
      logical[logical.length - 1]!.push(r);
      if (r.options?.breakLine) logical.push([]);
    });
    let lines = 0;
    for (const l of logical.filter((x) => x.length)) lines += wrapRuns(l, (r) => r.text, o.w * 72, (r, t) => approxMeasure(t, r.options?.fontSize ?? size, !!r.options?.bold, false)).length;
    return lines;
  };

  for (const lang of ['en', 'ar'] as const) {
    for (const stages of [1, 3, 6, 9]) {
      for (const steps of [2, 5, 8]) {
        it(`${stages} stage(s) × ${steps} steps, ${lang === 'en' ? 'English' : 'Arabic'}: every text fits its box and nothing reaches the footer`, () => {
          const f = journeyCase('ortho', { lang, stages, steps });
          const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
          const journey = deck.sections.find((s) => s.entry.kind === 'journey')!;
          expect(journey.slides).toHaveLength(Math.ceil(stages / 6));
          expect(journey.slides.length).toBe(journey.entry.pages);
          const problems: string[] = [];
          journey.slides.forEach((slide, n) => {
            for (const op of slide.ops as Op[]) {
              if (op[0] === 'text' && op[2].y > 1.1 && op[2].y < FOOTER_TOP) {
                const size = Math.max(...((Array.isArray(op[1]) ? (op[1] as { options?: { fontSize?: number } }[]) : []).map((r) => r.options?.fontSize ?? 0)), op[2].fontSize ?? 0);
                const need = (textLines(op) * (Array.isArray(op[1]) ? Math.max(size, 1) : size) * 1.2) / 72;
                // rows of mixed sizes: the biggest size in the box is a safe upper bound
                if (need > op[2].h + 0.03) problems.push(`slide ${n + 1}: text needs ${need.toFixed(2)} in, box is ${op[2].h.toFixed(2)} in`);
              }
              if (op[0] === 'shape' || op[0] === 'text') {
                const o = op[2];
                if (o.y > 1.1 && o.y < FOOTER_TOP && o.y + o.h > FOOTER_TOP + 1e-6) problems.push(`slide ${n + 1}: a ${String(op[0])} ends at ${(o.y + o.h).toFixed(2)} in`);
              }
            }
            // …and the picture draws cleanly
            const svg = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
            expect(svg).not.toMatch(/NaN|undefined|Infinity/);
          });
          expect(problems).toEqual([]);
        });
      }
    }
  }
});

describe('the treatment-steps slide with many stages', () => {
  it('keeps its table above the footer for 9 stages with 8 steps each, over as many slides as needed', () => {
    const f = journeyCase('ortho', { stages: 9, steps: 8 });
    const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    const steps = deck.sections.find((s) => s.entry.kind === 'steps')!;
    expect(steps.slides.length).toBeGreaterThan(1);
    expect(steps.slides.length).toBe(steps.entry.pages);
    for (const slide of steps.slides) expect(lowestCell(slide)).toBeLessThanOrEqual(FOOTER_TOP + 1e-6);
  });
});

describe('the closing slide with the QR code fits in every look', () => {
  const LOOKS = ['classic', ...STYLE_IDS] as const;
  type Box = { x: number; y: number; w: number; h: number; fontSize?: number; bold?: boolean };
  for (const lang of ['en', 'ar'] as const) {
    for (const look of LOOKS) {
      it(`${look}, ${lang === 'en' ? 'English' : 'Arabic'}: the code (at least 3 cm), the words and the address are inside the slide, above the footer, and the picture draws cleanly`, async () => {
        const f = fixtureCase('ortho', { lang });
        if (look !== 'classic') f.c.output = { ...f.c.output, style: look };
        const closingQr = await buildClosingQr(madeWith(lang, 'https://casecapture.pro'));
        const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), closingQr }));
        const closing = deck.sections[deck.sections.length - 1]!;
        expect(closing.entry.id).toBe('closing');
        const slide = closing.slides[0]!;
        const img = slide.ops.find((o) => o[0] === 'image')![1] as Box;
        expect(Math.min(img.w, img.h)).toBeGreaterThanOrEqual(3 / 2.54);
        expect(img.x).toBeGreaterThanOrEqual(0);
        expect(img.x + img.w).toBeLessThanOrEqual(13.333);
        expect(img.y + img.h).toBeLessThanOrEqual(FOOTER_TOP);
        for (const op of slide.ops as unknown[][]) {
          if (op[0] !== 'text') continue;
          const o = op[2] as Box;
          if (o.y > 1) {
            if (o.y + o.h > FOOTER_TOP + 1e-6) continue; // the footer line itself
            const text = typeof op[1] === 'string' ? op[1] : '';
            const lines = wrapRuns([{ text }], (r) => r.text, o.w * 72, (_r, t) => approxMeasure(t, o.fontSize ?? 14, !!o.bold, false)).length;
            expect(lines, text).toBe(1); // the caption and the address each stay on one line
            expect((lines * (o.fontSize ?? 14) * 1.2) / 72, text).toBeLessThanOrEqual(o.h + 0.03);
          }
        }
        const svg = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
        expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        expect(svg).toContain('<image');
      });
    }
  }
});
