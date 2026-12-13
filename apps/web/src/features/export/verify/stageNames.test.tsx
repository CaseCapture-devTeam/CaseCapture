import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { setStageTitle, TITLE_MAX } from '@/features/cases/journey';
import { buildInteractiveHtml } from '../html';
import { buildLivePreviewContext, buildPreviewContext } from '../context';
import { fakeThumbs } from '../preview/fixtures';
import { buildPreviewDeck } from '../preview/buildPreview';
import { renderSlideSvg } from '../preview/renderSvg';
import { approxMeasure } from '../preview/measure';
import { wrapRuns } from '../layout/wrap';
import { deckFixture, type FixtureOptions } from './fixtures';

vi.setConfig({ testTimeout: 60000 });

/** A name of exactly 80 characters (the longest a stage may carry), in the language of the deck. */
const LONG = {
  en: 'Surgical phase with healing abutments, soft tissue contouring and a review visit.'.padEnd(TITLE_MAX, '.').slice(0, TITLE_MAX),
  ar: 'مرحلة التحضير الجراحي وتركيب الدعامات الشافية وتشكيل الأنسجة اللثوية وزيارة المراجعة'.padEnd(TITLE_MAX, '.').slice(0, TITLE_MAX),
};
const SHORT = { en: 'Preparation', ar: 'مرحلة التحضير' };

describe.each(['en', 'ar'] as const)('a stage the dentist renamed, in the exports (%s)', (lang) => {
  const rename = (renames: Record<string, string>): FixtureOptions['mutate'] => (f) => {
    let j = f.c.journey;
    for (const [id, title] of Object.entries(renames)) j = setStageTitle(j, id, title);
    f.c.journey = j;
  };
  const textOf = (slides: { ops: unknown[][] }[]) => JSON.stringify(slides.map((s) => s.ops));

  it('a case whose journey has not started still prints the new name for a phase (the steps slide and the web page), and the others as before', async () => {
    const f = deckFixture({ lang, mutate: rename({ 'p:1': SHORT[lang] }) });
    expect(f.ctx.journey.started).toBe(false);
    const names = f.ctx.phases.map((p) => p.label);
    expect(names).toContain(SHORT[lang]);
    // every other phase is called what its template calls it, with its chips untouched
    const plain = deckFixture({ lang });
    expect(f.ctx.phases.filter((p) => p.id !== 'p:1').map((p) => ({ label: p.label, items: p.items }))).toEqual(plain.ctx.phases.filter((p) => p.id !== 'p:1').map((p) => ({ label: p.label, items: p.items })));
    expect(f.ctx.phases.find((p) => p.id === 'p:1')!.items).toEqual(plain.ctx.phases.find((p) => p.id === 'p:1')!.items);
    const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    const steps = deck.sections.find((s) => s.entry.kind === 'steps')!;
    expect(textOf(steps.slides)).toContain(SHORT[lang]);
    expect(deck.sections.some((s) => s.entry.kind === 'journey')).toBe(false);
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).toContain(`<h3>${SHORT[lang]}</h3>`);
  });

  it('a started case prints it on the steps slide, the journey slide and the web page', async () => {
    const f = deckFixture({ lang, journey: { stages: 4, steps: 3 }, mutate: rename({ 'p:1': SHORT[lang], 'x:added0': LONG[lang] }) });
    expect(f.ctx.journey.started).toBe(true);
    expect(f.ctx.phases.map((p) => p.label)).toEqual(expect.arrayContaining([SHORT[lang], LONG[lang]]));
    const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    for (const kind of ['steps', 'journey'] as const) {
      const sec = deck.sections.find((s) => s.entry.kind === kind)!;
      expect(textOf(sec.slides), kind).toContain(SHORT[lang]);
    }
    // the journey slide always names every stage (the long one may be wrapped, but its beginning is there)
    expect(textOf(deck.sections.find((s) => s.entry.kind === 'journey')!.slides)).toContain(LONG[lang].slice(0, 20));
    const html = await buildInteractiveHtml(f.ctx);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const titles = [...doc.querySelectorAll('section.journey .tstep h3')].map((h) => h.textContent);
    expect(titles).toEqual(expect.arrayContaining([SHORT[lang], LONG[lang]]));
  });

  it('the "Treatment photos by step" slide names the stage by its new name', () => {
    const f = deckFixture({ lang, stepPhotos: { stages: 4, steps: 3 }, mutate: rename({ 'p:0': SHORT[lang] }) });
    const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    const sec = deck.sections.find((s) => s.entry.kind === 'journeyPhotos');
    expect(sec, 'there is a photos-by-step slide').toBeDefined();
    expect(textOf(sec!.slides)).toContain(SHORT[lang]);
  });

  it('the context also reads the name for a stage added with its own title', () => {
    const f = deckFixture({ lang, journey: { stages: 4, steps: 3 }, mutate: rename({ 'x:added0': SHORT[lang] }) });
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.journey.stages.find((s) => s.id === 'x:added0')).toMatchObject({ title: SHORT[lang], renamed: true });
    expect(ctx.phases.find((p) => p.id === 'x:added0')!.label).toBe(SHORT[lang]);
  });
});

describe('an 80-character stage name fits the slides', () => {
  type Op = unknown[] & { 1: unknown; 2: { x: number; y: number; w: number; h: number; fontSize?: number; bold?: boolean } };
  const FOOTER_TOP = 7.5 - 0.72;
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
    for (const stages of [3, 6]) {
      it(`${stages} stages, every phase and added stage renamed to 80 characters, ${lang === 'en' ? 'English' : 'Arabic'}: the journey slide's text fits its boxes and nothing reaches the footer`, () => {
        const f = deckFixture({
          lang,
          journey: { stages, steps: 4 },
          mutate: (x) => {
            let j = x.c.journey;
            for (const id of [...Object.keys(x.c.steps).map((k) => `p:${k}`), ...(j?.added ?? []).map((a) => a.id)]) j = setStageTitle(j, id, LONG[lang]);
            x.c.journey = j;
          },
        });
        const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
        const problems: string[] = [];
        for (const kind of ['journey', 'steps'] as const) {
          const sec = deck.sections.find((s) => s.entry.kind === kind)!;
          sec.slides.forEach((slide, n) => {
            for (const op of slide.ops as Op[]) {
              if (op[0] === 'text' && op[2].y > 1.1 && op[2].y < FOOTER_TOP && kind === 'journey') {
                const size = Math.max(...((Array.isArray(op[1]) ? (op[1] as { options?: { fontSize?: number } }[]) : []).map((r) => r.options?.fontSize ?? 0)), op[2].fontSize ?? 0);
                const need = (textLines(op) * (Array.isArray(op[1]) ? Math.max(size, 1) : size) * 1.2) / 72;
                if (need > op[2].h + 0.03) problems.push(`${kind} ${n + 1}: text needs ${need.toFixed(2)} in, box is ${op[2].h.toFixed(2)} in`);
              }
              if (kind === 'journey' && (op[0] === 'shape' || op[0] === 'text')) {
                const o = op[2];
                if (o.y > 1.1 && o.y < FOOTER_TOP && o.y + o.h > FOOTER_TOP + 1e-6) problems.push(`${kind} ${n + 1}: a ${String(op[0])} ends at ${(o.y + o.h).toFixed(2)} in`);
              }
            }
            expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
          });
        }
        expect(problems).toEqual([]);
      });
    }
  }

  it('the steps table stays above the footer with 80-character phase names', () => {
    const f = deckFixture({
      lang: 'en',
      journey: { stages: 9, steps: 8 },
      mutate: (x) => {
        let j = x.c.journey;
        for (const id of [...Object.keys(x.c.steps).map((k) => `p:${k}`), ...(j?.added ?? []).map((a) => a.id)]) j = setStageTitle(j, id, LONG.en);
        x.c.journey = j;
      },
    });
    const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    const steps = deck.sections.find((s) => s.entry.kind === 'steps')!;
    expect(steps.slides.length).toBe(steps.entry.pages);
    for (const slide of steps.slides) {
      const host = document.createElement('div');
      host.innerHTML = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
      let low = 0;
      for (const el of host.querySelectorAll('[data-part="cell-border"], [data-part="cell-fill"]')) low = Math.max(low, Number(el.getAttribute('y')) + Number(el.getAttribute('height')));
      expect(low).toBeLessThanOrEqual(FOOTER_TOP + 1e-6);
    }
  });
});
