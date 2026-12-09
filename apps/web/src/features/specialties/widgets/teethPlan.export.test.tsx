/**
 * The treatment plan chart in the exports: its own slide right after the plan (PowerPoint, PDF, live preview), the picture with its
 * legend, Arabic, the tool's "include in exports" switch, a removed tool that still holds data, and the web page block.
 */
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildLivePreviewContext, type DeckContext } from '@/features/export/context';
import { defaultSlides, slidePlan } from '@/features/export/slidePlan';
import { buildDeck } from '@/features/export/pptx/deck';
import { makeRecorder, renderPdfBytes } from '@/features/export/pdf/render';
import { fakeThumbs, fixtureCase } from '@/features/export/preview/fixtures';
import { buildCaseHTML } from '@/features/export/html/buildCaseHtml';
import { caseHtmlData } from '@/features/export/html';
import type { ClinicalConfig } from './clinicalConfig';
import { widgetCharts } from './images';
import { widgetPages, widgetSlides } from './slides';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PLAN = { formatVersion: 1, teeth: { '18': { plan: ['extraction'] }, '28': { plan: ['extraction'] }, '16': { plan: ['rct', 'crown'] }, '47': { plan: ['implant'] } } };

type Fix = ReturnType<typeof fixtureCase>;
function ctxOf(specialty: string, lang: 'en' | 'ar' = 'en', mutate?: (f: Fix) => void, withPlan = true): DeckContext {
  const f = fixtureCase(specialty, { lang });
  if (withPlan) f.c.widgets.teethPlan = structuredClone(PLAN);
  mutate?.(f);
  return buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
}
const ids = (ctx: DeckContext) => slidePlan(ctx).map((e) => e.id);
const ops = (rec: ReturnType<typeof makeRecorder>) => rec.slides.flatMap((s) => s._ops);

/** A template of the specialty with these tools on (the ones not listed are off). */
const template = (f: Fix, tools: { id: string; on?: boolean; export?: false }[]) => {
  const clinical: ClinicalConfig = { v: 1, tools: tools.map((t) => ({ id: t.id, on: t.on ?? true, ...(t.export === false ? { export: false as const } : {}) })), baseTools: [...f.sp.widgets] };
  f.sp = { ...f.sp, widgets: tools.filter((t) => t.on !== false).map((t) => t.id), clinical };
};

describe('the slide order', () => {
  it('puts the plan chart right after the plan and keeps the clinical records where they were', () => {
    const ctx = ctxOf('ortho');
    const defaults = defaultSlides(ctx).map((d) => d.id);
    expect(defaults).toEqual([
      'cover', 'notes', 'photos:extraoral', 'photos:intraoral', 'photos:opg', 'photos:ceph', 'photos:tracing',
      'widget:teeth', 'widget:ceph', 'widget:orthoAnalysis', 'widget:caseComplexity',
      'problem', 'plan', 'widget:teethPlan', 'justify', 'steps', 'record:during', 'record:final',
    ]);
    expect(ids(ctx)).toEqual(defaults);
    expect(slidePlan(ctx).find((e) => e.id === 'widget:teethPlan')).toMatchObject({ kind: 'widget', ref: 'teethPlan', title: 'Treatment plan chart', hidden: false });
  });

  it('has no plan chart slide for a case with nothing planned, and the rest is exactly as before', () => {
    const ctx = ctxOf('ortho', 'en', undefined, false);
    expect(ids(ctx)).not.toContain('widget:teethPlan');
    expect(ids(ctx).slice(ids(ctx).indexOf('plan'))).toEqual(['plan', 'justify', 'steps', 'record:during', 'record:final']);
  });

  it('replays a saved order that has no plan chart yet, and slots the new slide in right after the plan wherever the plan was moved', () => {
    const saved = ['cover', 'steps', 'widget:teeth', 'plan', 'problem', 'justify'];
    const ctx = ctxOf('ortho', 'en', (f) => {
      f.c.slides.order = saved;
    });
    const out = ids(ctx);
    expect(out.indexOf('steps')).toBeLessThan(out.indexOf('widget:teeth')); // the saved order is kept
    expect(out.slice(out.indexOf('widget:teeth'), out.indexOf('widget:teeth') + 4)).toEqual(['widget:teeth', 'widget:ceph', 'widget:orthoAnalysis', 'widget:caseComplexity']);
    expect(out.indexOf('widget:teethPlan')).toBe(out.indexOf('plan') + 1);
    // the clinical slides still follow the clinical slide the saved order holds, not the plan chart
    expect(out.indexOf('widget:caseComplexity')).toBe(out.indexOf('widget:orthoAnalysis') + 1);
  });

  it('replays a saved order that holds the plan chart as saved (the dentist may put it anywhere)', () => {
    const saved = ['cover', 'widget:teethPlan', 'problem', 'plan', 'justify', 'steps'];
    const out = ids(
      ctxOf('ortho', 'en', (f) => {
        f.c.slides.order = saved;
      }),
    );
    expect(out.indexOf('widget:teethPlan')).toBeLessThan(out.indexOf('problem'));
    expect(out.indexOf('widget:teethPlan')).toBeLessThan(out.indexOf('plan')); // not forced behind the plan
    expect(out.indexOf('problem')).toBeLessThan(out.indexOf('plan'));
    expect(out.filter((id) => id === 'widget:teethPlan')).toHaveLength(1);
  });

  it('follows the slide settings like any widget slide: hidden, renamed', () => {
    const ctx = ctxOf('ortho', 'en', (f) => {
      f.c.slides.hidden = ['widget:teethPlan'];
      f.c.slides.titles = { 'widget:teethPlan': 'What I plan' };
    });
    expect(slidePlan(ctx).find((e) => e.id === 'widget:teethPlan')).toMatchObject({ hidden: true, title: 'What I plan' });
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    expect(JSON.stringify(ops(rec))).not.toContain('What I plan'); // hidden: not drawn
  });

  it('is not in the patient-friendly deck, which holds nothing clinical', () => {
    const ctx = ctxOf('ortho', 'en', (f) => {
      f.c.output = { ...f.c.output, style: 'patient' };
    });
    expect(ids(ctx)).not.toContain('widget:teethPlan');
  });
});

describe("the tool's place in the exports", () => {
  it('follows the "include in exports" switch of the template', () => {
    const off = ctxOf('ortho', 'en', (f) => template(f, [{ id: 'teeth' }, { id: 'teethPlan', export: false }]));
    expect(ids(off)).not.toContain('widget:teethPlan');
    expect(off.c.widgets.teethPlan).toBeTruthy(); // the data stays in the case
    const on = ctxOf('ortho', 'en', (f) => template(f, [{ id: 'teeth' }, { id: 'teethPlan' }]));
    expect(ids(on)).toContain('widget:teethPlan');
  });

  it('a template that dropped the tool still exports a case that holds plan chart data (like every removed tool with data)', () => {
    const ctx = ctxOf('ortho', 'en', (f) => template(f, [{ id: 'teeth' }, { id: 'teethPlan', on: false }]));
    expect(ids(ctx)).toContain('widget:teethPlan');
    expect(widgetSlides(ctx).map((w) => w.id)).toContain('teethPlan');
    const empty = ctxOf('ortho', 'en', (f) => template(f, [{ id: 'teeth' }, { id: 'teethPlan', on: false }]), false);
    expect(ids(empty)).not.toContain('widget:teethPlan');
  });
});

describe('the picture and the table', () => {
  it('draws one picture (the plan over faded findings, with a legend) and a Planned treatment | Teeth table', () => {
    const ctx = ctxOf('endo', 'en', (f) => {
      f.c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '18': { status: ['extraction'] }, '36': { status: ['missing'] } } };
    });
    const charts = widgetCharts(ctx.c, ctx.sp);
    expect(Object.keys(charts)).toContain('teethPlan');
    expect(charts.teethPlan.svg).toContain('opacity="0.35"');
    for (const w of ['Extraction', 'Root canal treatment', 'Crown', 'Implant', 'Grey: today’s findings']) expect(charts.teethPlan.svg).toContain(w);
    const pages = widgetPages(ctx, 'teethPlan');
    expect(pages).toHaveLength(1);
    expect(pages[0].images).toEqual(['teethPlan']);
    expect(pages[0].table.head).toEqual(['Planned treatment', 'Teeth']);
    expect(pages[0].table.rows).toEqual([['Extraction', '18, 28'], ['Root canal', '16'], ['Crown', '16'], ['Implant', '47']]);
  });

  it('uses the numbering system of the findings chart in the table and in the picture', () => {
    const ctx = ctxOf('endo', 'en', (f) => {
      f.c.widgets.teeth = { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} };
    });
    expect(widgetPages(ctx, 'teethPlan')[0].table.rows[0]).toEqual(['Extraction', '1, 16']);
  });

  it('is in Arabic for an Arabic case, in the picture, the table and the slide title', () => {
    const ctx = ctxOf('endo', 'ar');
    const charts = widgetCharts(ctx.c, ctx.sp);
    for (const w of ['خلع', 'تاج', 'زرعة']) expect(charts.teethPlan.svg).toContain(w);
    const page = widgetPages(ctx, 'teethPlan')[0];
    expect(page.table.head).toEqual(['العلاج المخطط', 'الأسنان']);
    expect(page.table.rows[0]).toEqual(['خلع', '18, 28']);
    expect(slidePlan(ctx).find((e) => e.id === 'widget:teethPlan')!.title).toBe('مخطط خطة العلاج');
    // the picture itself keeps its left-to-right chart layout in Arabic
    expect(charts.teethPlan.svg).not.toContain('direction="rtl"');
  });

  it('puts the picture and the table on one slide of the deck', () => {
    const ctx = ctxOf('endo');
    ctx.widgetImages = { ...ctx.widgetImages, teethPlan: { dataUrl: PNG, w: 1808, h: 560 } };
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    const slide = rec.slides.find((s) => JSON.stringify(s._ops).includes('Planned treatment'))!;
    expect(slide).toBeTruthy();
    expect(slide._ops.some((o: unknown[]) => o[0] === 'image')).toBe(true);
    expect(JSON.stringify(slide._ops)).toContain('Treatment plan chart');
  });
});

describe('real files', () => {
  it('builds a real PowerPoint file with the plan chart picture and its table next to the plan', async () => {
    const { default: PptxGenJS } = await import('pptxgenjs');
    const ctx = ctxOf('endo');
    ctx.widgetImages = { teeth: { dataUrl: PNG, w: 1808, h: 560 }, teethPlan: { dataUrl: PNG, w: 1808, h: 560 } };
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
    pptx.layout = 'W';
    buildDeck(ctx, pptx);
    const zip = await JSZip.loadAsync((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer);
    const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    const xml = await Promise.all(names.map((n) => zip.files[n].async('string')));
    const at = xml.findIndex((x) => x.includes('Planned treatment'));
    expect(at).toBeGreaterThan(0);
    expect(xml[at]).toContain('Treatment plan chart');
    expect(xml[at]).toContain('18, 28');
    expect(xml[at]).toContain('<p:pic>'); // the picture is on the same slide as the table
    // right after the treatment plan slide
    const planAt = xml.findIndex((x) => x.includes('Treatment plan') && !x.includes('Planned treatment'));
    expect(planAt).toBeGreaterThanOrEqual(0);
    expect(at).toBeGreaterThan(planAt);
  }, 30000);

  it('renders the PDF with the plan chart slide', async () => {
    const ctx = ctxOf('endo');
    ctx.widgetImages = { ...ctx.widgetImages, teethPlan: { dataUrl: PNG, w: 1808, h: 560 } };
    const rec = makeRecorder();
    buildDeck(ctx, rec);
    const bytes = await renderPdfBytes(rec);
    expect(String.fromCharCode(...bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
  });
});

describe('the web page', () => {
  async function html(specialty: string, lang: 'en' | 'ar' = 'en', mutate?: (f: Fix) => void) {
    const f = fixtureCase(specialty, { lang });
    f.c.widgets.teethPlan = structuredClone(PLAN);
    mutate?.(f);
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    const data = await caseHtmlData(ctx);
    return { data, page: buildCaseHTML(data) as string };
  }

  it('has one Treatment plan chart block right after the plan, not among the clinical records', async () => {
    const { data, page } = await html('endo');
    expect(data.clinical.map((c: { id: string }) => c.id)).not.toContain('teethPlan');
    expect(data.planChart.map((c: { id: string }) => c.id)).toEqual(['teethPlan']);
    const at = (m: string) => page.indexOf(m);
    const order = ['class="sec plan"', 'class="sec clinical planchart"', 'class="sec steps"'].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const block = page.slice(at('class="sec clinical planchart"'), at('class="sec steps"'));
    expect(block).toContain('<h3>Treatment plan chart</h3>');
    expect(block).toContain('<div class="clin-pic"><svg xmlns="http://www.w3.org/2000/svg"');
    expect(block).toContain('Planned treatment');
    expect(block).toContain('>18, 28<');
    // the clinical records section keeps only its own cards
    const clinical = page.slice(at('class="sec clinical"'), at('class="sec cols"'));
    expect(clinical).not.toContain('Treatment plan chart');
    // the navigation dots follow the sections
    const dots = [...page.matchAll(/<button class="dot" data-i="\d+" title="([^"]*)"><\/button>/g)].map((m) => m[1]);
    expect(dots).toContain('Treatment plan chart');
    expect(dots.length).toBe((page.match(/<section class="sec /g) ?? []).length);
  });

  it('is in Arabic for an Arabic page, and respects a hidden slide', async () => {
    const ar = await html('endo', 'ar');
    expect(ar.page).toContain('مخطط خطة العلاج');
    expect(ar.page).toContain('العلاج المخطط');
    const hidden = await html('endo', 'en', (f) => {
      f.c.slides.hidden = ['widget:teethPlan'];
    });
    expect(hidden.page).not.toContain('planchart');
  });

  it('is left out of the patient-friendly style, like the other clinical pictures', async () => {
    const { page, data } = await html('endo', 'en', (f) => {
      f.c.output = { ...f.c.output, style: 'patient' };
    });
    expect(data.planChart).toEqual([]);
    expect(page).not.toContain('planchart');
  });

  it('has no block for a case with nothing planned', async () => {
    const f = fixtureCase('endo');
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
    expect((buildCaseHTML(await caseHtmlData(ctx)) as string).includes('planchart')).toBe(false);
  });
});
