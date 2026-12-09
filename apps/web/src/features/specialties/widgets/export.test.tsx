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
import { fakeThumbs, fixtureCase, fixtureWidgets } from '@/features/export/preview/fixtures';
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
      ['widget:teeth', 'Tooth chart'],
      ['widget:ceph', 'Cephalometric analysis'],
      ['widget:orthoAnalysis', 'Orthodontic analysis'],
      ['widget:caseComplexity', 'Case complexity (based on the ABO Discrepancy Index)'],
    ]);
    // after the last photos slide and directly before the problem list (the editor's order: clinical records, findings, problem list; the findings are on the cover)
    const ids = plan.map((e) => e.id);
    const lastPhotos = Math.max(...ids.map((id, i) => (id.startsWith('photos:') ? i : -1)));
    expect(ids.indexOf('widget:teeth')).toBe(lastPhotos + 1);
    expect(ids.indexOf('widget:caseComplexity')).toBe(ids.indexOf('problem') - 1);
    expect(ids.slice(lastPhotos + 1, ids.indexOf('problem'))).toEqual(['widget:teeth', 'widget:ceph', 'widget:orthoAnalysis', 'widget:caseComplexity']);
    expect(ids.indexOf('widget:ceph')).toBeLessThan(ids.indexOf('steps'));
  });

  it('follows the slide settings: custom title, hidden, order', () => {
    const ctx = ctxOf('ortho', 'en', (f) => {
      f.c.slides.titles = { 'widget:ceph': 'My ceph table' };
      f.c.slides.hidden = ['widget:orthoAnalysis'];
      f.c.slides.order = ['cover', 'steps', 'widget:ceph'];
    });
    const plan = slidePlan(ctx);
    expect(plan.find((e) => e.id === 'widget:ceph')).toMatchObject({ title: 'My ceph table', hidden: false });
    expect(plan.find((e) => e.id === 'widget:orthoAnalysis')?.hidden).toBe(true);
    // by default the table comes before the problem list; the dentist moved it after the steps and the saved order wins
    const ids = plan.map((e) => e.id);
    expect(ids.indexOf('widget:ceph')).toBeGreaterThan(ids.indexOf('steps'));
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
    expect(sna[1]).toMatchObject({ text: '86°', options: { fill: { color: 'FFF1D6' }, color: 'B45309' } }); // a mild reading is amber, a flag or a marked one stays red on pink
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

  it('lists, previews and exports the clinical slides in one order: after the photos, directly before the problem list', () => {
    for (const id of ['ortho', 'endo', 'perio', 'prostho'] as const) {
      const f = fixtureCase(id);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      const planIds = slidePlan(ctx).map((e) => e.id);
      const deck = buildPreviewDeck(ctx);
      expect(deck.sections.map((s) => s.entry.id), id).toEqual(planIds);
      const rec = makeRecorder();
      const sections = buildDeckSections(ctx, rec);
      expect(sections.map((s) => s.entry.id), id).toEqual(planIds);
      // the PowerPoint and PDF slides run photos, then the clinical slides without a gap, then the problem list
      const widgets = sections.filter((s) => s.entry.kind === 'widget');
      expect(widgets.length, id).toBeGreaterThan(0);
      const first = (sid: string) => sections.find((s) => s.entry.id === sid)!;
      const lastPhotos = sections.filter((s) => s.entry.kind === 'photos').at(-1)!;
      expect(widgets[0].first, id).toBe(lastPhotos.first + lastPhotos.count);
      const last = widgets.at(-1)!;
      expect(last.first + last.count, id).toBe(first('problem').first);
      expect(first('problem').first, id).toBeLessThan(first('steps').first);
    }
  });
});

describe('the web page', () => {
  const at = (page: string, marker: string) => page.indexOf(marker);

  async function html(specialty: string, lang: 'en' | 'ar' = 'en', mutate?: (f: ReturnType<typeof fixtureCase>) => void) {
    const f = fixtureCase(specialty, { lang });
    mutate?.(f);
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const data = await caseHtmlData(ctx);
    return { data, page: buildCaseHTML(data) as string };
  }

  it('has a Clinical records section with the tables, flagged cells and the tooth chart drawn inline', async () => {
    const { data, page } = await html('endo');
    expect(data.clinical.map((c: { id: string }) => c.id)).toEqual(['teeth', 'canals', 'medicalRisk']);
    expect(page).toContain('class="sec clinical"');
    expect(page).toContain('Clinical</span> Records');
    expect(page).toContain('<article class="clin-card">');
    expect(page).toContain('<h3>Tooth chart</h3>');
    expect(page).toContain('<div class="clin-pic"><svg xmlns="http://www.w3.org/2000/svg"');
    expect(page).toContain('>18, 28<');
    const o = (await html('ortho')).page;
    expect(o).toContain('<h3>Cephalometric analysis</h3>');
    expect(o).toContain('<td class="warn">86°</td>'); // mild: amber
    expect(o).toContain('<td class="flag">'); // a flag or a marked reading stays red
    expect(o).toContain('.clin-tbl td.warn{');
    expect(o).toContain('<th scope="row" class="">SNA — maxilla to cranial base</th>');
    expect(o).toContain('Protrusive maxilla');
    // the section is wired into the navigation dots
    expect(o).toContain('title="Clinical records"');
  });

  it('puts the Clinical records after the photo gallery and before the problem list, plan and steps, in the page and in the navigation dots', async () => {
    const dotTitles = (page: string) => [...page.matchAll(/<button class="dot" data-i="\d+" title="([^"]*)"><\/button>/g)].map((m) => m[1]);
    for (const sp of ['ortho', 'endo', 'prostho']) {
      const { page, data } = await html(sp);
      const order = ['class="sec gal"', 'class="sec clinical"', 'class="sec cols"', 'class="sec plan"', 'class="sec steps"'].map((m) => at(page, m));
      expect(order.every((i) => i >= 0), sp).toBe(true);
      expect(order, sp).toEqual([...order].sort((a, b) => a - b));
      // the dots follow the sections: gallery, clinical records, then the problem list straight after it
      const dots = dotTitles(page);
      expect(dots.length, sp).toBe((page.match(/<section class="sec /g) ?? []).length);
      expect(dots.indexOf('Clinical records'), sp).toBeGreaterThan(dots.indexOf('Case Documentation'));
      expect(dots.indexOf(data.problemTitle), sp).toBe(dots.indexOf('Clinical records') + 1);
      expect(dots.indexOf(data.planTitle), sp).toBe(dots.indexOf(data.problemTitle) + 1);
      expect(dots.indexOf(data.stepsTitle), sp).toBe(dots.indexOf(data.planTitle) + 1);
    }
    // the page has no slide order of its own: a case with a saved custom order gets the same page
    const normal = (await html('ortho')).page;
    const saved = (await html('ortho', 'en', (f) => {
      f.c.slides.order = ['cover', 'steps', 'plan', 'problem', 'widget:ceph'];
    })).page;
    expect(dotTitles(saved)).toEqual(dotTitles(normal));
    expect(at(saved, 'class="sec clinical"')).toBeLessThan(at(saved, 'class="sec cols"'));
  });

  it('puts the Clinical records first after the cover when the case has no photos, still before the problem list', async () => {
    const { page } = await html('endo', 'en', (f) => {
      f.photos.length = 0;
      f.c.heroId = null;
    });
    expect(page).not.toContain('class="sec gal"');
    expect(at(page, 'class="sec hero')).toBeLessThan(at(page, 'class="sec clinical"'));
    expect(at(page, 'class="sec clinical"')).toBeLessThan(at(page, 'class="sec cols"'));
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
      f.c.slides.hidden = ['widget:teeth', 'widget:shade', 'widget:prosthoDiagnosis', 'widget:abutmentEval'];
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
    expect(stepsFor(getSpecialty('tmd')).some((s) => s.id === 'clinical')).toBe(true); // jaw joint exam
    expect(stepsFor(getSpecialty('oralmed')).some((s) => s.id === 'clinical')).toBe(true); // medical risk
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

describe('periodontal chart, implant sites and root canals in the exports', () => {
  const textOf = (slide: { _ops: unknown[][] }) => JSON.stringify(slide._ops);

  it('the gum chart makes a summary slide and one slide per arch, each arch with its picture, in the slide plan and the deck', () => {
    const ctx = ctxOf('perio');
    const entry = slidePlan(ctx).find((e) => e.id === 'widget:perioChart')!;
    expect(entry).toMatchObject({ kind: 'widget', title: 'Periodontal chart', pages: 4 }); // the summary is longer than a slide: two parts, then one slide per arch
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:perioChart')!;
    expect(sec.count).toBe(4);
    const [sum, sumMore, upper, lower] = [0, 1, 2, 3].map((i) => rec.slides[sec.first + i]);
    const head = (s: { _ops: unknown[][] }) => ((s._ops.find((o) => o[0] === 'text' && String(o[1]).startsWith('Periodontal chart')) ?? [])[1] as string) ?? '';
    expect(head(sum)).toBe('Periodontal chart (1 of 2)');
    expect(head(sumMore)).toBe('Periodontal chart (2 of 2)');
    expect(head(upper)).toBe('Periodontal chart — Upper arch');
    expect(head(lower)).toBe('Periodontal chart — Lower arch');
    const table = (s: { _ops: unknown[][] }) => s._ops.find((o) => o[0] === 'table')!;
    const sumRows = [...(table(sum)[1] as { text: string }[][]), ...(table(sumMore)[1] as { text: string }[][]).slice(1)].map((r) => r.map((c) => c.text));
    expect(sumRows[0]).toEqual(['Measure', 'Reading']);
    expect(sumRows.map((r) => r[0])).toEqual(expect.arrayContaining(['Teeth charted', 'Sites probed', 'Bleeding on probing', 'Deepest site', 'Stage']));
    expect(sumRows.find((r) => r[0] === 'Stage')![1]).toBe('Stage III (greatest estimated interdental attachment loss 5 mm, from probing depth plus the margin position entered)');
    // the flagged readings are red on pink like every other widget table
    const bop = ([...(table(sum)[1] as never[][]), ...(table(sumMore)[1] as never[][])] as { text: string; options: { fill?: { color: string } } }[][]).find((r) => r[0].text === 'Bleeding on probing')!;
    expect(bop[1].options.fill?.color).toBe('FFE7E7');
    for (const s of [upper, lower]) {
      const img = s._ops.find((o: unknown[]) => o[0] === 'image' && String((o[1] as { data: string }).data).startsWith('data:image/svg+xml'))!;
      const o = img[1] as { x: number; y: number; w: number; h: number };
      expect(o.x).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(o.x + o.w).toBeLessThanOrEqual(13.333);
      expect(o.y + o.h).toBeLessThanOrEqual(5.4);
      expect((table(s)[2] as { y: number }).y).toBeGreaterThanOrEqual(o.y + o.h);
    }
    expect(decodeURIComponent(String((upper._ops.find((o: unknown[]) => o[0] === 'image')![1] as { data: string }).data).split(',')[1])).toContain('Upper arch');
  });

  it('keeps only the summary when the pictures could not be drawn (an arch page is not worth a slide without its picture)', () => {
    const ctx = ctxOf('perio');
    ctx.widgetImages = {};
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:perioChart')!;
    expect(sec.count).toBe(2); // the summary only (two parts)
    expect(slidePlan(ctx).find((e) => e.id === 'widget:perioChart')!.pages).toBe(2);
  });

  it('exposes one picture per arch next to the tooth chart’s', () => {
    const f = fixtureCase('perio');
    expect(Object.keys(widgetCharts(f.c, f.sp)).sort()).toEqual(['perioChart:lower', 'perioChart:upper', 'teeth']);
    const imgs = widgetImagesSync(f.c, f.sp);
    expect(imgs['perioChart:upper'].dataUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(imgs['perioChart:upper'].w).toBeGreaterThan(imgs['perioChart:upper'].h);
    // the tooth chart’s missing teeth are left off the gum chart
    f.c.widgets.teeth = { teeth: { '16': { status: ['missing'] } } };
    const svg = decodeURIComponent(widgetImagesSync(f.c, f.sp)['perioChart:upper'].dataUrl.split(',')[1]);
    expect(svg).toContain('stroke-dasharray="3 3"');
  });

  it('implant sites make a slide per site and root canals a slide per tooth, with the canal facts under the matrix', () => {
    const ctx = ctxOf('implant');
    const e = slidePlan(ctx).find((x) => x.id === 'widget:implantSite')!;
    expect(e).toMatchObject({ title: 'Implant site plan', pages: 3 }); // site 1 has every field filled: two parts
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:implantSite')!;
    expect(sec.count).toBe(3);
    expect(textOf(rec.slides[sec.first])).toContain('Implant site plan — Site 1 — tooth 36 (1 of 2)');
    expect(textOf(rec.slides[sec.first + 1])).toContain('Implant site plan — Site 1 — tooth 36 (2 of 2)');
    expect(textOf(rec.slides[sec.first + 2])).toContain('Implant site plan — Site 2 — tooth 25');
    // the first site has an IAN canal at 1.5 mm and a thin bone margin: both are written, flagged
    expect(textOf(rec.slides[sec.first]) + textOf(rec.slides[sec.first + 1])).toContain('Less than 2 mm from the nerve canal');

    const endo = ctxOf('endo');
    const rec2 = makeRecorder();
    const sec2 = buildDeckSections(endo, rec2).find((s) => s.entry.id === 'widget:canals')!;
    expect(sec2.count).toBe(1);
    const slide = rec2.slides[sec2.first];
    expect(textOf(slide)).toContain('Root canal treatment record — Tooth 16');
    const rows = (slide._ops.find((o: unknown[]) => o[0] === 'table')![1] as { text: string }[][]).map((r) => r.map((c) => c.text));
    expect(rows[0].slice(0, 3)).toEqual(['Canal', 'Working length', 'MAF (ISO)']);
    expect(rows.map((r) => r[0])).toEqual(['Canal', 'MB1', 'DB', 'P']);
    expect(rows[3][1]).toBe('8 mm'); // the short canal
    const note = slide._ops.find((o: unknown[]) => o[0] === 'text' && String(o[1]).startsWith('Pulpal diagnosis'))!;
    expect(String(note[1])).toContain('Rubber dam: Used');
    expect(String(note[1])).not.toContain('MB2 not recorded'); // a quiet prompt never reaches a slide
  });

  it('the live preview shows all of these, with known drawing operations only, and rebuilds when the data changes', () => {
    for (const id of ['perio', 'implant', 'endo'] as const) {
      const f = fixtureCase(id);
      const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
      for (const p of flattenPages(deck, true)) for (const op of p.slide.ops) expect(HANDLED_OPS as readonly string[]).toContain(op[0]);
      const widgetSections = deck.sections.filter((s) => s.entry.kind === 'widget');
      for (const sec of widgetSections) {
        for (const slide of sec.slides) {
          const markup = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
          expect(markup, `${id}: ${sec.entry.ref}`).not.toMatch(/NaN|undefined|Infinity/);
        }
      }
    }
    const a = fixtureCase('perio');
    const b = fixtureCase('perio');
    (b.c.widgets.perioChart as { teeth: Record<string, { pd: number[] }> }).teeth['16'].pd[0] = 9;
    const hashes = (f: typeof a) => buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })).sections.find((s) => s.entry.ref === 'perioChart')!.slides.map((s) => s.hash);
    expect(hashes(a)[0]).not.toBe(hashes(b)[0]);
    expect(hashes(a)).toHaveLength(4);
  });

  it('gives a real PowerPoint file and a PDF with the gum chart’s pictures', async () => {
    const ctx = ctxOf('perio');
    ctx.widgetImages = { teeth: { dataUrl: PNG, w: 1808, h: 560 }, 'perioChart:upper': { dataUrl: PNG, w: 1900, h: 380 }, 'perioChart:lower': { dataUrl: PNG, w: 1900, h: 380 } };
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
    pptx.layout = 'W';
    buildDeck(ctx, pptx);
    const zip = await JSZip.loadAsync((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer);
    const slideXml = await Promise.all(Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => zip.files[n].async('string')));
    expect(slideXml.some((x) => x.includes('Periodontal chart — Upper arch'))).toBe(true);
    expect(slideXml.some((x) => x.includes('Periodontal chart — Lower arch'))).toBe(true);
    expect(slideXml.some((x) => x.includes('Bleeding on probing'))).toBe(true);
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    const bytes = await renderPdfBytes(rec);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
  }, 30000);

  it('draws in Arabic on an Arabic deck', () => {
    const ctx = ctxOf('perio', 'ar');
    const e = slidePlan(ctx).find((x) => x.id === 'widget:perioChart')!;
    expect(e.title).toBe('مخطط اللثة');
    const rec = makeRecorder();
    const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === 'widget:perioChart')!;
    expect(textOf(rec.slides[sec.first])).toContain('القياس');
    expect(textOf(rec.slides[sec.first + 2])).toContain('القوس العلوي');
    const imp = ctxOf('implant', 'ar');
    expect(slidePlan(imp).find((x) => x.id === 'widget:implantSite')!.title).toBe('خطة مواضع الزرعات');
  });

  it('the web page has a card per slide: the summary and both arches (with their pictures), a card per site, a card per tooth with its note', async () => {
    const f = fixtureCase('perio');
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const data = await caseHtmlData(ctx);
    expect(data.clinical.map((c: { title: string }) => c.title)).toEqual(['Tooth chart', 'Periodontal chart (1 of 2)', 'Periodontal chart (2 of 2)', 'Periodontal chart — Upper arch', 'Periodontal chart — Lower arch', 'Medical risk summary']);
    const page = buildCaseHTML(data) as string;
    expect(page.match(/<div class="clin-pic"><svg/g)).toHaveLength(3); // teeth + two arches
    expect(page).toContain('<th scope="row" class="">Bleeding on probing</th>');
    expect(page).not.toMatch(/(?:src|href)=["']https?:/i);

    const i = fixtureCase('implant');
    const idata = await caseHtmlData(buildLivePreviewContext(i.c, i.sp, i.photos, { thumbs: fakeThumbs(i.photos) }));
    expect(idata.clinical.map((c: { title: string }) => c.title)).toEqual(['Tooth chart', 'Implant site plan — Site 1 — tooth 36 (1 of 2)', 'Implant site plan — Site 1 — tooth 36 (2 of 2)', 'Implant site plan — Site 2 — tooth 25', 'Medical risk summary', 'Implant esthetic risk and complexity', 'Implant surgery record — Implant: tooth 36']);

    const e = fixtureCase('endo');
    const edata = await caseHtmlData(buildLivePreviewContext(e.c, e.sp, e.photos, { thumbs: fakeThumbs(e.photos) }));
    const html = buildCaseHTML(edata) as string;
    expect(html).toContain('<h3>Root canal treatment record — Tooth 16</h3>');
    expect(html).toContain('<p class="clin-note">Pulpal diagnosis: Pulp necrosis');
    expect(html).not.toContain('MB2 not recorded');
    // a custom title and a hidden slide are honoured on every card of the widget
    e.c.slides.titles = { 'widget:canals': 'Endo record' };
    const custom = await caseHtmlData(buildLivePreviewContext(e.c, e.sp, e.photos, { thumbs: fakeThumbs(e.photos) }));
    expect(custom.clinical.map((c: { title: string }) => c.title)).toContain('Endo record — Tooth 16');
    e.c.slides.hidden = ['widget:canals'];
    const hidden = await caseHtmlData(buildLivePreviewContext(e.c, e.sp, e.photos, { thumbs: fakeThumbs(e.photos) }));
    expect(hidden.clinical.map((c: { id: string }) => c.id)).toEqual(['teeth', 'medicalRisk']);
  });

  it('cases without data for these widgets add nothing, and old cases without `widgets` do not crash', async () => {
    for (const id of ['perio', 'implant', 'endo']) {
      const f = fixtureCase(id);
      f.c.widgets = {};
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      expect(slidePlan(ctx).some((e) => e.kind === 'widget')).toBe(false);
      expect((await caseHtmlData(ctx)).clinical).toEqual([]);
      delete (f.c as { widgets?: unknown }).widgets;
      const old = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      expect(() => buildDeck(old, makeRecorder())).not.toThrow();
      expect(widgetCharts(f.c, f.sp)).toEqual({});
    }
    // data that is only an empty group is not a slide either
    const f = fixtureCase('implant');
    f.c.widgets = { implantSite: { sites: [{ id: 'a' }] }, canals: { teeth: [{ id: 'b' }] }, perioChart: { teeth: { '16': { pd: [] } } } };
    expect(slidePlan(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) })).some((e) => e.kind === 'widget')).toBe(false);
  });

  it('counts the Clinical step as done for each new widget, and shows the step for perio, implant and endo', () => {
    for (const [sp, id, data] of [
      ['perio', 'perioChart', { teeth: { '16': { pd: [3] } } }],
      ['implant', 'implantSite', { sites: [{ id: 'a', boneWidth: 7 }] }],
      ['endo', 'canals', { teeth: [{ id: 'a', tooth: ['16'] }] }],
    ] as const) {
      const step = stepsFor(getSpecialty(sp)).find((s) => s.id === 'clinical')!;
      expect(step, sp).toBeTruthy();
      const f = fixtureCase(sp);
      f.c.widgets = {};
      expect(step.done(f.c, [])).toBe(false);
      f.c.widgets = { [id]: data };
      expect(step.done(f.c, []), sp).toBe(true);
    }
  });
});

describe('shade, medical risk, children’s risk, smile design, TMD exam and sleep screening in the exports', () => {
  const CASES: [string, string, string][] = [
    ['prostho', 'shade', 'Shade selection'],
    ['resto', 'shade', 'Shade selection'],
    ['cosmetic', 'smileDesign', 'Smile analysis'],
    ['surgery', 'medicalRisk', 'Medical risk summary'],
    ['oralmed', 'medicalRisk', 'Medical risk summary'],
    ['pedo', 'pedoRisk', 'Children’s caries risk and behaviour'],
    ['tmd', 'tmdExam', 'Jaw joint and muscle examination'],
    ['sleep', 'sleepScreen', 'Sleep apnoea screening'],
  ];

  it('each makes a slide in the plan and the deck with its own title and a flagged reading in red on pink', () => {
    for (const [sp, id, title] of CASES) {
      const ctx = ctxOf(sp);
      const e = slidePlan(ctx).find((x) => x.id === `widget:${id}`);
      // the sleep record has a titration log: its own compact table, on a second slide
      const pages = id === 'sleepScreen' ? 2 : 1;
      expect(e, `${sp}/${id}`).toMatchObject({ kind: 'widget', title, pages });
      const rec = makeRecorder();
      const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === `widget:${id}`)!;
      expect(sec.count, id).toBe(pages);
      const table = rec.slides[sec.first]._ops.find((o: unknown[]) => o[0] === 'table')!;
      const rows = table[1] as { text: string; options: { fill?: { color: string } } }[][];
      expect(rows.length, id).toBeGreaterThan(2);
      // the shade guide has no numeric norms, so nothing in it is ever flagged
      expect(rows.some((r) => r.some((c) => c.options?.fill?.color === 'FFE7E7')), `${id} flagged cell`).toBe(id !== 'shade');
    }
  });

  it('the content reads as intended on the slide (a few real lines)', () => {
    const rowsOf = (sp: string, id: string) => {
      const ctx = ctxOf(sp);
      const rec = makeRecorder();
      const sec = buildDeckSections(ctx, rec).find((s) => s.entry.id === `widget:${id}`)!;
      return (rec.slides[sec.first]._ops.find((o: unknown[]) => o[0] === 'table')![1] as { text: string }[][]).map((r) => r.map((c) => c.text));
    };
    const med = rowsOf('surgery', 'medicalRisk');
    expect(med.find((r) => r[0] === 'INR (warfarin-type drugs)')).toEqual(['INR (warfarin-type drugs)', '4.2', '4 or more: delay invasive treatment and consult the physician']);
    const ped = rowsOf('pedo', 'pedoRisk');
    expect(ped.find((r) => r[0] === 'Caries risk')![2]).toBe('High caries risk');
    expect(ped.find((r) => r[0] === 'dmft (primary teeth)')![1]).toBe('4');
    const tmd = rowsOf('tmd', 'tmdExam');
    expect(tmd.find((r) => r[0] === 'Consistent with')![2]).toContain('Myalgia (DC/TMD)');
    const sleep = rowsOf('sleep', 'sleepScreen');
    expect(sleep.find((r) => r[0] === 'BMI')![1]).toBe('36.6 kg/m²');
    expect(sleep.find((r) => r[0].startsWith('Epworth'))![1]).toBe('14');
  });

  it('the preview shows them with known drawing operations only; the web page has a card each; Arabic works', async () => {
    for (const [sp, id] of CASES) {
      const f = fixtureCase(sp);
      const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
      const deck = buildPreviewDeck(ctx);
      for (const p of flattenPages(deck, true)) for (const op of p.slide.ops) expect(HANDLED_OPS as readonly string[]).toContain(op[0]);
      const sec = deck.sections.find((s) => s.entry.ref === id)!;
      for (const slide of sec.slides) expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure })), id).not.toMatch(/NaN|undefined|Infinity/);
      const data = await caseHtmlData(ctx);
      expect(data.clinical.some((c: { id: string }) => c.id === id), `${sp}/${id} on the web page`).toBe(true);
      const ar = fixtureCase(sp, { lang: 'ar' });
      const arCtx = buildLivePreviewContext(ar.c, ar.sp, ar.photos, { thumbs: fakeThumbs(ar.photos) });
      expect(slidePlan(arCtx).find((x) => x.id === `widget:${id}`)!.title).toMatch(/[؀-ۿ]/);
      const arPage = buildCaseHTML(await caseHtmlData(arCtx)) as string;
      expect(arPage).toContain('<span class="pre">السجلات</span> السريرية');
    }
  });

  it('a flagged TMD or children’s impression reaches the web page; a quiet prompt never does', async () => {
    const f = fixtureCase('surgery');
    f.c.widgets.medicalRisk = { conditions: ['diabetes', 'antiresorptive'], asa: 'II' };
    const page = buildCaseHTML(await caseHtmlData(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }))) as string;
    expect(page).toContain('medication-related osteonecrosis');
    expect(page).not.toContain('HbA1c not recorded');
  });

  it('counts the Clinical step as done for each, and every specialty that names a widget has the step', () => {
    for (const [sp, id] of CASES) {
      const f = fixtureCase(sp);
      const step = stepsFor(f.sp).find((s) => s.id === 'clinical')!;
      expect(step, sp).toBeTruthy();
      f.c.widgets = {};
      expect(step.done(f.c, []), sp).toBe(false);
      f.c.widgets = { [id]: fixtureWidgets([id])[id] };
      expect(step.done(f.c, []), sp).toBe(true);
    }
    for (const id of ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'general', 'oralmed', 'tmd', 'sleep']) {
      expect(stepsFor(getSpecialty(id)).some((s) => s.id === 'clinical'), id).toBe(true);
    }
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
