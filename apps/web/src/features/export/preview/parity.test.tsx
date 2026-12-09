import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { buildDeck } from '../pptx/deck';
import { makeRecorder } from '../pdf/render';
import { slidePlan } from '../slidePlan';
import { buildPreviewDeck } from './buildPreview';
import { fakeThumbs, fixtureCase, journeyCase, type Fixture } from './fixtures';
import { HANDLED_OPS, HANDLED_SHAPES, renderSlideSvg } from './renderSvg';
import { approxMeasure } from './measure';
import { flattenPages } from './types';

const SPECIALTIES = ['ortho', 'endo', 'prostho'] as const;

function ctxOf(f: Fixture) {
  return buildLivePreviewContext(f.c, f.sp, f.photos, {
    thumbs: fakeThumbs(f.photos),
    brand: { clinic: 'Smile Clinic', logoDataUrl: 'data:image/png;base64,AAAA' },
    watermark: 'CaseCapture trial',
  });
}

describe.each(SPECIALTIES)('preview parity with the export engine: %s', (id) => {
  for (const lang of ['en', 'ar'] as const) {
    describe(lang, () => {
      const f = fixtureCase(id, { lang, notesRows: 14 });
      const ctx = ctxOf(f);
      const deck = buildPreviewDeck(ctx);
      const plan = slidePlan(ctx);

      it('has one section per plan entry, in plan order, with the planned page counts', () => {
        expect(deck.sections.map((s) => s.entry.id)).toEqual(plan.map((e) => e.id));
        for (const sec of deck.sections) expect(sec.slides.length, sec.entry.id).toBe(sec.entry.pages);
        // the notes page really spans several slides in this fixture
        expect(deck.sections.find((s) => s.entry.id === 'notes')!.slides.length).toBeGreaterThan(1);
      });

      it('records exactly the slides the PDF export records (hidden ones left out of the export)', () => {
        const rec = makeRecorder();
        buildDeck(ctx, rec);
        const visible = plan.filter((e) => !e.hidden).reduce((n, e) => n + e.pages, 0);
        expect(rec.slides).toHaveLength(visible);
        expect(flattenPages(deck, false)).toHaveLength(visible);
        // …and the ops are the very same ones
        const preview = flattenPages(deck, false).flatMap((p) => p.slide.ops);
        expect(JSON.stringify(preview)).toBe(JSON.stringify(rec.slides.flatMap((s) => s._ops)));
      });

      it('only emits op kinds and shape types the SVG renderer knows (fails if the deck grows a new one)', () => {
        const kinds = new Set<string>();
        const shapes = new Set<string>();
        for (const p of flattenPages(deck, true))
          for (const op of p.slide.ops) {
            kinds.add(op[0]);
            if (op[0] === 'shape') shapes.add(op[1]);
          }
        for (const k of kinds) expect(HANDLED_OPS as readonly string[], `op kind "${k}"`).toContain(k);
        for (const s of shapes) expect(HANDLED_SHAPES as readonly string[], `shape type "${s}"`).toContain(s);
        // the fixture exercises every kind
        expect([...kinds].sort()).toEqual(['image', 'shape', 'table', 'text']);
      });

      it('draws every slide to clean SVG with the patient, the branding and the thumbnails on it', () => {
        const all = flattenPages(deck, true);
        expect(all.length).toBeGreaterThan(5);
        const markup = all.map((p) => renderToStaticMarkup(renderSlideSvg(p.slide, { measure: approxMeasure })));
        for (const m of markup) {
          expect(m.startsWith('<svg')).toBe(true);
          expect(m).not.toMatch(/NaN|undefined|Infinity/);
        }
        const cover = markup[0];
        expect(cover).toContain(f.c.patient.name);
        expect(cover).toContain('blob:thumb-ph0'); // hero photo
        expect(cover).toContain('data:image/png;base64,AAAA'); // clinic logo
        expect(markup.join('')).toContain('Smile Clinic');
        expect(markup.join('')).toContain('CaseCapture trial');
        expect(markup.join('')).toContain('/brand/wordmark-color.png');
      });
    });
  }

  it('includes hidden slides in the preview deck only, flagged as hidden', () => {
    const f = fixtureCase(id);
    f.c.slides.hidden = ['plan', 'steps'];
    const ctx = ctxOf(f);
    const deck = buildPreviewDeck(ctx);
    expect(deck.sections.filter((s) => s.entry.hidden).map((s) => s.entry.id)).toEqual(['plan', 'steps']);
    expect(deck.sections.every((s) => s.slides.length === s.entry.pages)).toBe(true);
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    expect(rec.slides).toHaveLength(flattenPages(deck, false).length);
    expect(flattenPages(deck, true).length).toBeGreaterThan(flattenPages(deck, false).length);
  });

  it('follows the order, titles and theme chosen on the export step', () => {
    const f = fixtureCase(id);
    f.c.slides.order = ['cover', 'steps', 'plan'];
    f.c.slides.titles = { plan: 'My custom plan title' };
    f.c.output.theme = 'gold';
    const deck = buildPreviewDeck(ctxOf(f));
    const ids = deck.sections.map((s) => s.entry.id);
    expect(ids.indexOf('steps')).toBeLessThan(ids.indexOf('plan'));
    const planSlide = deck.sections.find((s) => s.entry.id === 'plan')!.slides[0];
    expect(JSON.stringify(planSlide.ops)).toContain('My custom plan title');
    // gold theme: the title band uses its dark accent
    expect(JSON.stringify(planSlide.ops)).toContain('A07C2C');
  });

  it('gives identical slides an identical hash and different slides a different one', () => {
    const f = fixtureCase(id);
    const a = buildPreviewDeck(ctxOf(f));
    const b = buildPreviewDeck(ctxOf(f));
    expect(a.sections.map((s) => s.slides.map((x) => x.hash))).toEqual(b.sections.map((s) => s.slides.map((x) => x.hash)));
    const hashes = flattenPages(a, true).map((p) => p.slide.hash);
    expect(new Set(hashes).size).toBeGreaterThan(hashes.length - 3);
  });
});

describe.each(['en', 'ar'] as const)('preview parity with the export engine: a started treatment journey (%s)', (lang) => {
  for (const stages of [4, 9]) {
    describe(`${stages} stages`, () => {
      const f = journeyCase('ortho', { lang, stages, steps: 3 });
      const ctx = ctxOf(f);
      const deck = buildPreviewDeck(ctx);
      const plan = slidePlan(ctx);

      it('has one section per plan entry, the journey among them, with the planned page counts', () => {
        expect(deck.sections.map((s) => s.entry.id)).toEqual(plan.map((e) => e.id));
        for (const sec of deck.sections) expect(sec.slides.length, sec.entry.id).toBe(sec.entry.pages);
        expect(deck.sections.find((s) => s.entry.id === 'journey')!.slides.length).toBe(Math.ceil(stages / 6));
      });

      it('records exactly the slides and ops the PDF export records', () => {
        const rec = makeRecorder();
        buildDeck(ctx, rec);
        const visible = plan.filter((e) => !e.hidden).reduce((n, e) => n + e.pages, 0);
        expect(rec.slides).toHaveLength(visible);
        expect(JSON.stringify(flattenPages(deck, false).flatMap((p) => p.slide.ops))).toBe(JSON.stringify(rec.slides.flatMap((s) => s._ops)));
      });

      it('draws the marks (discs, rings, the tick line) as clean SVG shapes the renderer knows', () => {
        const slides = deck.sections.find((s) => s.entry.id === 'journey')!.slides;
        const shapes = new Set(slides.flatMap((s) => s.ops.filter((op) => op[0] === 'shape').map((op) => String(op[1]))));
        for (const t of shapes) expect(HANDLED_SHAPES as readonly string[], t).toContain(t);
        expect([...shapes].sort()).toEqual(['ellipse', 'line', 'roundRect']);
        const svg = slides.map((s) => renderToStaticMarkup(renderSlideSvg(s, { measure: approxMeasure }))).join('');
        expect(svg).not.toMatch(/NaN|undefined|Infinity/);
        expect((svg.match(/<ellipse/g) ?? []).length).toBeGreaterThanOrEqual(5);
        // the tick's rising stroke runs from the bottom-left to the top-right of its box (flipV), the other strokes top-left to bottom-right
        const lines = [...svg.matchAll(/<line [^>]*x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g)].map((m) => ({ up: Number(m[4]) < Number(m[2]) && Number(m[3]) > Number(m[1]) }));
        expect(lines.some((l) => l.up)).toBe(true);
      });
    });
  }
});
