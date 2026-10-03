import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KNOWN_WIDGET_IDS } from '@casecapture/shared';
import { pageTitle, MAX_TITLE_CHARS } from '@/features/specialties/widgets/slides';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, fullestCase } from './fixtures';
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
