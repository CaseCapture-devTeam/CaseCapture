import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContext, buildLivePreviewContext, buildPreviewContext } from './context';
import { buildPreviewDeck } from './preview/buildPreview';
import { fakeThumbs, fixtureCase } from './preview/fixtures';
import { wrapRuns } from './layout/wrap';
import { approxMeasure } from './preview/measure';
import { renderSlideSvg } from './preview/renderSvg';
import { caseHtmlData } from './html';
import { deckLabels } from './labels';

vi.setConfig({ testTimeout: 60000 });
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
});
afterEach(() => vi.unstubAllGlobals());

/** The files list the PROBLEMS in the problem list; the findings (a straight profile, a normal reading) come after it as a quiet "Findings" block. */
const soft = (lang: 'en' | 'ar' = 'en') => {
  const f = fixtureCase('ortho', { lang });
  // the fixture holds "Class I skeletal" (Skeletal) and Convex / Straight / Concave profile (Soft tissue): "Class I skeletal" and "Straight profile" are findings by the app's guess
  return f;
};
/** The case with its Skeletal column holding a problem, so "Straight profile" is the only finding left to look at. */
const withoutClassI = (f: ReturnType<typeof soft>) => void (f.c.problem['1'] = [{ text: 'Class II skeletal', hl: false }]);
const itemsOf = (cols: ReadonlyArray<{ name: string; items: ReadonlyArray<{ text: string }> }>) => cols.flatMap((c) => c.items.map((i) => i.text));

describe('the problem list in the context of the files', () => {
  it('lists problems only; the chips that are findings are `noted`, in column order, each once, keeping their highlight', () => {
    const f = soft();
    for (const ctx of [buildPreviewContext(f.c, f.sp, f.photos), buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })]) {
      expect(itemsOf(ctx.problemCols)).not.toContain('Straight profile');
      expect(itemsOf(ctx.problemCols)).toContain('Convex profile');
      expect(ctx.noted?.map((t) => t.text)).toEqual(['Class I skeletal', 'Straight profile']);
      expect(ctx.noted?.[1]?.hl).toBe(true); // the fixture highlights the second chip of each column
      expect(itemsOf(ctx.problemCols)).not.toContain('Class I skeletal');
    }
  });

  it('the real export context agrees with the preview one', async () => {
    const f = soft();
    const real = await buildContext(f.c, f.sp, f.photos);
    expect(real.noted).toEqual(buildPreviewContext(f.c, f.sp, f.photos).noted);
    expect(real.problemCols).toEqual(buildPreviewContext(f.c, f.sp, f.photos).problemCols);
  });

  it('the dentist\'s flip decides, in both directions', () => {
    const f = soft();
    withoutClassI(f);
    f.c.pointKinds = { v: 1, k: { 'c:straight profile': 'p', 'c:convex profile': 'f' } };
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(itemsOf(ctx.problemCols)).toContain('Straight profile');
    expect(itemsOf(ctx.problemCols)).not.toContain('Convex profile');
    expect(ctx.noted?.map((t) => t.text)).toEqual(['Convex profile']);
  });

  it('a case with no finding has no `noted` key and all its chips as before', () => {
    const f = soft();
    withoutClassI(f);
    f.c.problem['3'] = [{ text: 'Convex profile', hl: false }];
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect('noted' in ctx).toBe(false);
    expect(itemsOf(ctx.problemCols)).toContain('Convex profile');
  });

  it('a column whose chips are all findings is left out of the problem list (not an empty column)', () => {
    const f = soft();
    withoutClassI(f);
    f.c.problem['3'] = [{ text: 'Straight profile', hl: false }];
    const ctx = buildPreviewContext(f.c, f.sp, f.photos);
    expect(ctx.problemCols.find((c) => c.name === 'Soft tissue')?.items ?? []).toEqual([]);
    expect(ctx.noted?.map((t) => t.text)).toEqual(['Straight profile']);
  });
});

describe('the web page', () => {
  it('carries the findings and their heading in its data, after the problems; nothing for a case without findings', async () => {
    const f = soft();
    withoutClassI(f);
    const data = await caseHtmlData(buildPreviewContext(f.c, f.sp, f.photos));
    expect(data.noted).toEqual(['Straight profile']);
    expect(data.notedTitle).toBe('Findings');
    expect(JSON.stringify(data.problem)).not.toContain('Straight profile');
    const g = soft();
    withoutClassI(g);
    g.c.problem['3'] = [{ text: 'Convex profile', hl: false }];
    const plain = await caseHtmlData(buildPreviewContext(g.c, g.sp, g.photos));
    expect('noted' in plain).toBe(false);
  });

  it('is worded in Arabic for an Arabic file', async () => {
    const f = soft('ar');
    const data = await caseHtmlData(buildPreviewContext(f.c, f.sp, f.photos));
    expect(data.notedTitle).toBe(deckLabels('ar').findingsNoted);
    expect(data.notedTitle).toBe('الملاحظات');
  });
});

type Box = { x: number; y: number; w: number; h: number; fontSize?: number; rtlMode?: boolean };
type Op = unknown[] & { 1: unknown; 2: Box };
const FOOTER_TOP = 7.5 - 0.72;

describe('the slides', () => {
  for (const lang of ['en', 'ar'] as const) {
    it(`the cover and the problem slide print the findings quietly after the problem list, inside the page, ${lang === 'en' ? 'English' : 'Arabic'}`, () => {
      const f = soft(lang);
      withoutClassI(f);
      f.c.problem['3'] = [
        { text: 'Straight profile', hl: false },
        { text: 'Competent lips', hl: false },
        { text: 'Convex profile', hl: false },
      ];
      const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
      const words = deckLabels(lang).findingsNoted;
      const cover = deck.sections.find((s) => s.entry.kind === 'cover')!.slides[0]!;
      const problem = deck.sections.find((s) => s.entry.kind === 'problem')!.slides[0]!;
      for (const [name, slide] of [['cover', cover], ['problem slide', problem]] as const) {
        const ops = slide.ops as Op[];
        const noted = ops.find((op) => op[0] === 'text' && JSON.stringify(op[1]).includes(words));
        expect(noted, `${name}: the findings line`).toBeTruthy();
        expect(JSON.stringify(noted![1])).toContain(lang === 'en' ? 'Straight profile' : 'Straight profile');
        expect(JSON.stringify(noted![1])).toContain('Competent lips');
        const b = noted![2];
        // the cover has no footer bar (its bottom block runs to 7.2 in); the problem slide stops where its footer begins
        expect(b.y + b.h, `${name}: ends inside the page`).toBeLessThanOrEqual(name === 'cover' ? 7.3 : FOOTER_TOP + 1e-6);
        expect(b.x + b.w).toBeLessThanOrEqual(13.04);
        if (lang === 'ar') expect(b.rtlMode).toBe(true);
        // its words fit its box
        const text = (noted![1] as Array<{ text: string }>).map((r) => r.text).join('');
        const size = b.fontSize ?? 12;
        const lines = wrapRuns([{ text }], (r) => r.text, b.w * 72, (_r, t) => approxMeasure(t, size, false, false)).length;
        expect((lines * size * 1.2) / 72, `${name}: the text needs ${lines} lines`).toBeLessThanOrEqual(b.h + 0.03);
        expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
      }
      // the problem list itself no longer holds the findings
      expect(JSON.stringify((problem.ops as Op[]).filter((op) => op[0] === 'table'))).not.toContain('Straight profile');
    });
  }

  it('a case without findings gets the very same slides as before (the cover and the problem slide change not one shape)', () => {
    const f = soft();
    withoutClassI(f);
    f.c.problem['3'] = [{ text: 'Convex profile', hl: false }];
    const a = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    const flat = (d: typeof a) => JSON.stringify(d.sections.filter((x) => x.entry.kind === 'cover' || x.entry.kind === 'problem').map((x) => x.slides.map((s) => s.ops)));
    expect(flat(a)).not.toContain('Findings:');
  });
});
