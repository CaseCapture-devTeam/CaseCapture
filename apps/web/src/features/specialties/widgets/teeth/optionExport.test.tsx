/**
 * The branches of the tooth charts in the exports: the tables and pictures name an option by its path, an old case exports exactly as
 * before, and an option of the dentist's own that only the chart's snapshot knows still exports its name.
 */
import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '@/features/export/context';
import { fakeThumbs, fixtureCase } from '@/features/export/preview/fixtures';
import { buildCaseHTML } from '@/features/export/html/buildCaseHtml';
import { caseHtmlData } from '@/features/export/html';
import { widgetCharts } from '../images';
import { widgetPages } from '../slides';
import { toothStory } from './story';

function ctxOf(specialty: string, widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') {
  const f = fixtureCase(specialty, { lang });
  f.c.widgets = { ...f.c.widgets, ...widgets };
  return buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) });
}

const FINDINGS = {
  formatVersion: 1,
  system: 'FDI',
  dentition: 'permanent',
  teeth: { 16: { status: ['caries.deep', 'crown.zirconia'] }, 26: { status: ['caries'] }, 18: { status: ['extraction.surgical.cyst'] } },
};
const PLAN = { formatVersion: 1, teeth: { 18: { plan: ['extraction.surgical.cyst'] }, 28: { plan: ['extraction.surgical'] }, 16: { plan: ['rct.multiVisit', 'crown'] } } };

describe('the findings table and picture', () => {
  it('name a branch by its path, and a root as always', () => {
    const ctx = ctxOf('endo', { teeth: FINDINGS });
    const page = widgetPages(ctx, 'teeth')[0];
    expect(page.table.rows).toEqual([
      ['Caries', '26'],
      ['Caries · deep', '16'],
      ['Crown · zirconia', '16'],
      ['Extraction · surgical · with cyst', '18'],
    ]);
    const svg = widgetCharts(ctx.c, ctx.sp).teeth.svg;
    for (const w of ['Caries · deep', 'Crown · zirconia', 'Extraction · surgical · with cyst']) expect(svg).toContain(w);
  });

  it('are in Arabic with the Arabic path', () => {
    const ctx = ctxOf('endo', { teeth: FINDINGS }, 'ar');
    expect(widgetPages(ctx, 'teeth')[0].table.rows.map((r) => r[0])).toEqual(['تسوس', 'تسوس · عميق', 'تاج · زركون', 'خلع · جراحي · مع كيسة']);
    expect(widgetCharts(ctx.c, ctx.sp).teeth.svg).toContain('تسوس · عميق');
  });

  it('export an old case exactly as before: same rows, same picture, no snapshot', () => {
    const old = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['caries', 'crown'] }, 36: { status: ['missing'] } } };
    const ctx = ctxOf('endo', { teeth: old });
    expect(widgetPages(ctx, 'teeth')[0].table.rows).toEqual([['Missing', '36'], ['Caries', '16'], ['Crown', '16']]);
    const svg = widgetCharts(ctx.c, ctx.sp).teeth.svg;
    expect(svg).toContain('Missing');
    expect(svg).not.toContain('·');
  });

  it('name an option that only the chart’s own snapshot knows, with its mark, without any template', () => {
    const chart = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['u_abcd1234'] }, 26: { status: ['caries.u_zz990011'] } }, labels: { u_abcd1234: { en: 'Erosion', ar: 'تآكل', mark: { badge: 'ER', color: 'violet' } }, 'caries.u_zz990011': { en: 'arrested', ar: 'متوقف' } } };
    const ctx = ctxOf('endo', { teeth: chart });
    expect(widgetPages(ctx, 'teeth')[0].table.rows).toEqual([['Caries · arrested', '26'], ['Erosion', '16']]);
    const svg = widgetCharts(ctx.c, ctx.sp).teeth.svg;
    expect(svg).toContain('>ER</text>');
    expect(svg).toContain('Erosion');
    const ar = ctxOf('endo', { teeth: chart }, 'ar');
    expect(widgetPages(ar, 'teeth')[0].table.rows.map((r) => r[0])).toEqual(['تسوس · متوقف', 'تآكل']);
  });

  it('name an option that has no snapshot and no tree entry by its root and the raw word, never empty', () => {
    const ctx = ctxOf('endo', { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['caries.u_gone0001'] } } } });
    expect(widgetPages(ctx, 'teeth')[0].table.rows).toEqual([['Caries · u_gone0001', '16']]);
  });
});

describe('the plan table and picture', () => {
  it('name a branch by its path, in the picture’s legend too', () => {
    const ctx = ctxOf('ortho', { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['caries.deep'] } } }, teethPlan: PLAN });
    const page = widgetPages(ctx, 'teethPlan')[0];
    expect(page.table.rows).toEqual([
      ['Extraction · surgical', '28'],
      ['Extraction · surgical · with cyst removal', '18'],
      ['Root canal · multiple visits', '16'],
      ['Crown', '16'],
    ]);
    const svg = widgetCharts(ctx.c, ctx.sp).teethPlan.svg;
    expect(svg).toContain('Extraction · surgical · with cyst removal');
    expect(svg).toContain('Root canal · multiple visits');
    expect(svg).toContain('Grey: today’s findings');
  });

  it('name a plan option that only the snapshot knows, and keep numbering from the findings chart', () => {
    const plan = { formatVersion: 1, teeth: { 18: { plan: ['u_plan0001'] } }, labels: { u_plan0001: { en: 'Splint', ar: 'جبيرة', mark: { badge: 'SP' } } } };
    const ctx = ctxOf('ortho', { teeth: { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} }, teethPlan: plan });
    expect(widgetPages(ctx, 'teethPlan')[0].table.rows).toEqual([['Splint', '1']]);
    expect(widgetCharts(ctx.c, ctx.sp).teethPlan.svg).toContain('>SP</text>');
  });
});

describe('the web page', () => {
  it('prints the path names in the findings and plan sections', async () => {
    const ctx = ctxOf('ortho', { teeth: FINDINGS, teethPlan: PLAN });
    const html = buildCaseHTML(await caseHtmlData(ctx)) as string;
    expect(html).toContain('Caries · deep');
    expect(html).toContain('Extraction · surgical · with cyst removal');
  });
});

describe('toothStory on an exported case', () => {
  it('reads the same charts the export read', () => {
    const ctx = ctxOf('ortho', { teeth: FINDINGS, teethPlan: PLAN });
    const story = toothStory(ctx.c);
    expect(story.teeth.map((t) => t.fdi)).toEqual(['18', '16', '26', '28']);
    expect(story.teeth[1].findings.map((f) => f.path.en)).toEqual(['Caries · deep', 'Crown · zirconia']);
    expect(story.teeth[1].plan.map((f) => f.path.en)).toEqual(['Root canal · multiple visits', 'Crown']);
  });
});
