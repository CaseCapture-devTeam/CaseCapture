import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { getSpecialty } from '@/app/stores';
import { blankCase, duplicateCase, saveCase } from '@/features/cases/repo';
import { stepsFor } from '@/features/cases/editor/steps';
import { buildLivePreviewContext, buildPreviewContext, type DeckContext } from '@/features/export/context';
import { slidePlan } from '@/features/export/slidePlan';
import { buildDeck, buildDeckSections } from '@/features/export/pptx/deck';
import { makeRecorder, renderPdfBytes } from '@/features/export/pdf/render';
import { buildPreviewDeck } from '@/features/export/preview/buildPreview';
import { fakeThumbs, fixtureCase } from '@/features/export/preview/fixtures';
import { HANDLED_OPS, renderSlideSvg } from '@/features/export/preview/renderSvg';
import { approxMeasure } from '@/features/export/preview/measure';
import { flattenPages } from '@/features/export/preview/types';
import { buildCaseHTML } from '@/features/export/html/buildCaseHtml';
import { caseHtmlData } from '@/features/export/html';
import { widgetCharts, widgetImagesSync } from './images';
import { WIDGET_DEFS } from './defs';
import { renderWidgetSlide, widgetSlides, widgetTable } from './slides';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function ctxOf(specialty: string, lang: 'en' | 'ar' = 'en', mutate?: (f: ReturnType<typeof fixtureCase>) => void): DeckContext {
  const f = fixtureCase(specialty, { lang });
  mutate?.(f);
  return buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
}

const ops = (rec: ReturnType<typeof makeRecorder>) => rec.slides.flatMap((s) => s._ops);

describe('widget slides', () => {
  it('adds a slide per widget with data, in the slide plan, with the widget’s own title', () => {
    const ctx = ctxOf('ortho');
    const plan = slidePlan(ctx);
    const widgets = plan.filter((e) => e.kind === 'widget');
    expect(widgets.map((e) => [e.id, e.title])).toEqual([
      ['widget:orthoAnalysis', 'Orthodontic analysis'],
      ['widget:ceph', 'Cephalometric analysis'],
    ]);
    // after the treatment steps, before the during/final records
    const ids = plan.map((e) => e.id);
    expect(ids.indexOf('widget:orthoAnalysis')).toBe(ids.indexOf('steps') + 1);
  });

  it('follows the slide settings: custom title, hidden, order', () => {
    const ctx = ctxOf('ortho', 'en', (f) => {
      f.c.slides.titles = { 'widget:ceph': 'My ceph table' };
      f.c.slides.hidden = ['widget:orthoAnalysis'];
      f.c.slides.order = ['cover', 'widget:ceph', 'steps'];
    });
    const plan = slidePlan(ctx);
    expect(plan.find((e) => e.id === 'widget:ceph')).toMatchObject({ title: 'My ceph table', hidden: false });
    expect(plan.find((e) => e.id === 'widget:orthoAnalysis')?.hidden).toBe(true);
    // by default the table comes after the steps; the dentist moved it before them
    const ids = plan.map((e) => e.id);
    expect(ids.indexOf('widget:ceph')).toBeLessThan(ids.indexOf('steps'));
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    expect(JSON.stringify(ops(rec))).toContain('My ceph table');
    expect(JSON.stringify(ops(rec))).not.toContain('Orthodontic analysis');
  });

  it('has no slide for a widget without data, and ignores widget ids it does not know', () => {
    const ctx = ctxOf('endo', 'en', (f) => {
      f.c.widgets = { canals: { a: 1 }, teeth: undefined };
    });
    expect(widgetSlides(ctx)).toEqual([]);
    expect(slidePlan(ctx).some((e) => e.kind === 'widget')).toBe(false);
  });

  it('draws a table slide: header, only the filled rows, flagged cells red on pink', () => {
    const ctx = ctxOf('ortho');
    const rec = makeRecorder();
    const sections = buildDeckSections(ctx, rec);
    const sec = sections.find((s) => s.entry.id === 'widget:ceph')!;
    const slide = rec.slides[sec.first];
    const table = slide._ops.find((o: unknown[]) => o[0] === 'table')!;
    const rows: { text: string; options: { fill?: { color: string }; color?: string } }[][] = table[1];
    expect(rows[0].map((c) => c.text)).toEqual(['Measure', 'Value', 'Norm', 'Interpretation']);
    const t = widgetTable(ctx, 'ceph')!;
    expect(rows).toHaveLength(t.rows.length + 1);
    const sna = rows.find((r) => r[0].text.startsWith('SNA'))!;
    expect(sna[1]).toMatchObject({ text: '86°', options: { fill: { color: 'FFE7E7' }, color: 'C81E1E' } });
    expect(sna[2].text).toBe('82 ± 2°');
    expect(sna[3].text).toBe('Protrusive maxilla');
    // the ANB row is the calculated one
    expect(rows.find((r) => r[0].text === 'ANB — jaw relationship (calculated)')![1].text).toBe('7°');
    // nothing for fields nobody filled
    expect(rows.some((r) => r[0].text.startsWith('Wits'))).toBe(false);
    expect(slide._ops.some((o: unknown[]) => o[0] === 'image' && String((o[1] as { data: string }).data).startsWith('data:image/svg'))).toBe(false); // no picture for a table-only widget
  });

  it('speaks Arabic on an Arabic deck', () => {
    const ctx = ctxOf('ortho', 'ar');
    const e = slidePlan(ctx).find((x) => x.id === 'widget:ceph')!;
    expect(e.title).toBe('التحليل السيفالومتري');
    const t = widgetTable(ctx, 'ceph')!;
    expect(t.head[0]).toBe('القياس');
    expect(JSON.stringify(t.rows)).toContain('علاقة هيكلية Class II');
  });

  it('draws the tooth chart as a picture over a compact summary table, through the recorder', () => {
    const ctx = ctxOf('endo');
    expect(Object.keys(ctx.widgetImages!)).toEqual(['teeth']);
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:teeth')!;
    const slide = rec.slides[sec.first];
    const img = slide._ops.find((o: unknown[]) => o[0] === 'image' && String((o[1] as { data: string }).data).startsWith('data:image/svg+xml'))!;
    const o = img[1] as { x: number; y: number; w: number; h: number };
    // keeps its aspect ratio inside the picture box and stays on the slide
    const chart = widgetCharts(ctx.c, ctx.sp).teeth;
    expect(o.w / o.h).toBeCloseTo(chart.w / chart.h, 3);
    expect(o.x).toBeGreaterThanOrEqual(0.4 - 1e-9);
    expect(o.x + o.w).toBeLessThanOrEqual(13.333);
    expect(o.y + o.h).toBeLessThanOrEqual(5.0 + 1e-9);
    const table = slide._ops.find((o: unknown[]) => o[0] === 'table')!;
    const cells = (table[1] as { text: string }[][]).flat().map((c) => c.text);
    expect(cells).toContain('Missing');
    expect(cells).toContain('18, 28');
    expect(cells).toContain('Other');
    expect(cells).toContain('36 (cracked cusp)');
    // the summary sits under the picture
    expect((table[2] as { y: number }).y).toBeGreaterThanOrEqual(o.y + o.h);
  });

  it('keeps the table-only layout when the picture could not be made', () => {
    const ctx = ctxOf('endo');
    ctx.widgetImages = {};
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:teeth')!;
    const slide = rec.slides[sec.first];
    expect(slide._ops.some((o: unknown[]) => o[0] === 'image' && String((o[1] as { data: string }).data).startsWith('data:image/png'))).toBe(false);
    const table = slide._ops.find((o: unknown[]) => o[0] === 'table')!;
    expect((table[1] as unknown[][])[0]).toHaveLength(2);
  });

  it('puts a PNG picture straight into the slide the way the real export gives it', () => {
    const ctx = ctxOf('endo');
    ctx.widgetImages = { teeth: { dataUrl: PNG, w: 1808, h: 560 } };
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    expect(ops(rec).filter((o) => o[0] === 'image' && (o[1] as { data: string }).data === PNG)).toHaveLength(1);
  });

  it('reflows a long summary into pairs of columns', () => {
    const many = Object.fromEntries(['missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured', 'other'].map((s, i) => [`${1 + (i % 4)}${1 + (i % 7)}`, { status: [s] }]));
    const ctx = ctxOf('endo', 'en', (f) => {
      f.c.widgets = { teeth: { teeth: many } };
    });
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:teeth')!;
    const table = rec.slides[sec.first]._ops.find((o: unknown[]) => o[0] === 'table')!;
    const rows = table[1] as { text: string }[][];
    expect(rows[0]).toHaveLength(6); // three pairs of (finding, teeth)
    expect(rows.length).toBeLessThanOrEqual(6); // header + at most five rows
    expect(rows.flat().filter((c) => /^(Missing|Caries|Crown|Implant|Other)$/.test(c.text)).length).toBe(5);
  });

  it('renders the PDF with the picture embedded (a real PNG)', async () => {
    const ctx = ctxOf('endo');
    ctx.widgetImages = { teeth: { dataUrl: PNG, w: 1808, h: 560 } };
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    const bytes = await renderPdfBytes(rec);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
  });

  it('builds a real PowerPoint file with the picture and the tables in it', async () => {
    const { default: PptxGenJS } = await import('pptxgenjs');
    const ctx = ctxOf('prostho');
    ctx.widgetImages = { teeth: { dataUrl: PNG, w: 1808, h: 560 } };
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
    pptx.layout = 'W';
    buildDeck(ctx, pptx);
    const buf = (await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer;
    const zip = await JSZip.loadAsync(buf);
    const media = Object.keys(zip.files).filter((n) => n.startsWith('ppt/media/'));
    expect(media.some((n) => n.endsWith('.png'))).toBe(true);
    const slideXml = await Promise.all(Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => zip.files[n].async('string')));
    expect(slideXml.some((x) => x.includes('Tooth chart'))).toBe(true);
    expect(slideXml.some((x) => x.includes('18, 28'))).toBe(true);
  }, 30000);
});

describe('the live preview', () => {
  it('shows the tooth chart picture (as SVG) and the tables, and only emits ops the preview knows', () => {
    for (const id of ['ortho', 'endo', 'prostho', 'aligner', 'perio', 'surgery'] as const) {
      const f = fixtureCase(id);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      const deck = buildPreviewDeck(ctx);
      const widgetSections = deck.sections.filter((s) => s.entry.kind === 'widget');
      if (['ortho', 'endo', 'prostho', 'perio', 'surgery'].includes(id)) expect(widgetSections.length, id).toBeGreaterThan(0);
      for (const p of flattenPages(deck, true)) for (const op of p.slide.ops) expect(HANDLED_OPS as readonly string[]).toContain(op[0]);
      for (const sec of widgetSections) {
        for (const slide of sec.slides) {
          const markup = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
          expect(markup).not.toMatch(/NaN|undefined|Infinity/);
          if (sec.entry.ref === 'teeth') expect(markup).toContain('href="data:image/svg+xml');
          expect(markup).toContain('data-op="table"');
        }
      }
    }
  });

  it('changes the slide when the widget data changes (so the preview rebuilds)', () => {
    const a = fixtureCase('endo');
    const b = fixtureCase('endo');
    (b.c.widgets.teeth as { teeth: Record<string, unknown> }).teeth['11'] = { status: ['implant'] };
    const hash = (f: typeof a) => buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })).sections.find((s) => s.entry.ref === 'teeth')!.slides[0].hash;
    expect(hash(a)).not.toBe(hash(b));
  });

  it('gives the preview SVG data URLs and the real export PNGs (here: nothing, jsdom cannot draw a canvas)', () => {
    const f = fixtureCase('endo');
    const imgs = widgetImagesSync(f.c, f.sp);
    expect(imgs.teeth.dataUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(imgs.teeth.dataUrl.split(',')[1])).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(imgs.teeth.w).toBeGreaterThan(imgs.teeth.h);
  });
});

describe('the web page', () => {
  async function html(specialty: string, lang: 'en' | 'ar' = 'en', mutate?: (f: ReturnType<typeof fixtureCase>) => void) {
    const f = fixtureCase(specialty, { lang });
    mutate?.(f);
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const data = await caseHtmlData(ctx);
    return { data, page: buildCaseHTML(data) as string };
  }

  it('has a Clinical records section with the tables, flagged cells and the tooth chart drawn inline', async () => {
    const { data, page } = await html('endo');
    expect(data.clinical.map((c: { id: string }) => c.id)).toEqual(['teeth']);
    expect(page).toContain('class="sec clinical"');
    expect(page).toContain('Clinical</span> Records');
    expect(page).toContain('<article class="clin-card">');
    expect(page).toContain('<h3>Tooth chart</h3>');
    expect(page).toContain('<div class="clin-pic"><svg xmlns="http://www.w3.org/2000/svg"');
    expect(page).toContain('>18, 28<');
    const o = (await html('ortho')).page;
    expect(o).toContain('<h3>Cephalometric analysis</h3>');
    expect(o).toContain('<td class="flag">86°</td>');
    expect(o).toContain('<th scope="row" class="">SNA — maxilla to cranial base</th>');
    expect(o).toContain('Protrusive maxilla');
    // the section is wired into the navigation dots
    expect(o).toContain('title="Clinical records"');
  });

  it('is self-contained: no external file is requested', async () => {
    const { page } = await html('prostho');
    expect(page).not.toMatch(/(?:src|href)=["']https?:/i);
    expect(page).not.toMatch(/url\(["']?https?:/i);
    expect(page).not.toContain('@import');
    expect(page).not.toMatch(/<link[^>]+href/i);
    expect(page).not.toMatch(/<script[^>]+src=/i);
  });

  it('respects hidden slides and custom titles like the other sections', async () => {
    const { page, data } = await html('prostho', 'en', (f) => {
      f.c.slides.hidden = ['widget:teeth'];
    });
    expect(data.clinical).toEqual([]);
    expect(page).not.toContain('class="sec clinical"');
    const t = await html('ortho', 'en', (f) => {
      f.c.slides.titles = { 'widget:ceph': 'Ceph numbers' };
    });
    expect(t.page).toContain('<h3>Ceph numbers</h3>');
    expect(t.page).not.toContain('<h3>Cephalometric analysis</h3>');
  });

  it('is in the page language and escapes what the dentist typed', async () => {
    const { page } = await html('ortho', 'ar');
    expect(page).toContain('<span class="pre">السجلات</span> السريرية');
    expect(page).toContain('<h3>التحليل السيفالومتري</h3>');
    const x = await html('endo', 'en', (f) => {
      f.c.widgets = { teeth: { teeth: { '16': { status: ['other'], note: '<img src=x onerror=1>' } } } };
    });
    expect(x.page).not.toContain('<img src=x');
    expect(x.page).toContain('&lt;img src=x onerror=1&gt;');
  });

  it('adds nothing for a case without clinical data', async () => {
    const { page, data } = await html('ortho', 'en', (f) => {
      f.c.widgets = {};
    });
    expect(data.clinical).toEqual([]);
    expect(page).not.toContain('class="sec clinical"');
  });
});

describe('cases saved before widgets existed (no `widgets` at all)', () => {
  beforeAll(async () => {
    await openUserDb('widgets-export-test');
  });
  afterAll(() => deleteUserDb('widgets-export-test'));

  const old = (specialty: string) => {
    const f = fixtureCase(specialty);
    delete (f.c as { widgets?: unknown }).widgets;
    return f;
  };

  it('does not crash the plan, the decks, the preview or the web page', async () => {
    for (const id of ['ortho', 'endo', 'prostho']) {
      const f = old(id);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      expect(() => slidePlan(ctx)).not.toThrow();
      expect(slidePlan(ctx).some((e) => e.kind === 'widget')).toBe(false);
      expect(() => buildPreviewDeck(ctx)).not.toThrow();
      const rec = makeRecorder();
      expect(() => buildDeck(ctx, rec)).not.toThrow();
      await expect(caseHtmlData(ctx)).resolves.toBeTruthy();
      expect(() => buildPreviewContext(f.c, f.sp, f.photos)).not.toThrow();
      expect(widgetCharts(f.c, f.sp)).toEqual({});
      expect(widgetImagesSync(f.c, f.sp)).toEqual({});
      expect(() => renderWidgetSlide(ctx, makeRecorder().addSlide(), 'teeth')).not.toThrow();
    }
  });

  it('counts the Clinical step as not done, and done once a widget has data', () => {
    const f = old('endo');
    const step = stepsFor(f.sp).find((s) => s.id === 'clinical')!;
    expect(step).toBeTruthy();
    expect(step.optional).toBe(true);
    expect(step.done(f.c, [])).toBe(false);
    f.c.widgets = {};
    expect(step.done(f.c, [])).toBe(false);
    f.c.widgets = { teeth: { teeth: {} } };
    expect(step.done(f.c, [])).toBe(false); // an empty chart is not data
    f.c.widgets = { teeth: { teeth: { '16': { status: ['caries'] } } } };
    expect(step.done(f.c, [])).toBe(true);
    f.c.widgets = { ceph: { sna: 80 } };
    expect(stepsFor(getSpecialty('ortho')).find((s) => s.id === 'clinical')!.done(f.c, [])).toBe(true);
  });

  it('shows the Clinical step only for specialties with a widget that has an editor', () => {
    expect(stepsFor(getSpecialty('ortho')).some((s) => s.id === 'clinical')).toBe(true);
    expect(stepsFor(getSpecialty('endo')).some((s) => s.id === 'clinical')).toBe(true); // tooth chart
    expect(stepsFor(getSpecialty('tmd')).some((s) => s.id === 'clinical')).toBe(false); // tmdExam has no editor yet
    expect(stepsFor(getSpecialty('oralmed')).some((s) => s.id === 'clinical')).toBe(false);
  });

  it('duplicates cleanly and the copy gets an empty widgets object', async () => {
    const f = old('ortho');
    const c = blankCase(f.sp);
    delete (c as { widgets?: unknown }).widgets;
    await saveCase(c);
    const id = await duplicateCase(c.id);
    expect(id).toBeTruthy();
    const { db } = await import('@/storage/db');
    expect((await db.cases.get(id!))!.widgets).toEqual({});
    const tpl = await duplicateCase(c.id, true);
    expect((await db.cases.get(tpl!))!.widgets).toEqual({});
  });
});

describe('widget definitions', () => {
  it('know whether they hold data, never throw on junk, and name themselves in both languages', () => {
    for (const def of Object.values(WIDGET_DEFS)) {
      expect(def.name.en && def.name.ar && def.slideTitle.en && def.slideTitle.ar).toBeTruthy();
      for (const junk of [undefined, null, 5, 'x', [], {}, { teeth: 'x' }]) {
        expect(def.isFilled(junk), def.id).toBe(false);
        expect(() => def.toTable?.(junk, { c: blankCase(getSpecialty('ortho')) })).not.toThrow();
        expect(def.toTable?.(junk, { c: blankCase(getSpecialty('ortho')) }).rows).toEqual([]);
      }
    }
    expect(WIDGET_DEFS.ceph.isFilled({ sna: 80 })).toBe(true);
    expect(WIDGET_DEFS.teeth.isFilled({ teeth: { '16': { status: ['caries'] } } })).toBe(true);
  });
});
