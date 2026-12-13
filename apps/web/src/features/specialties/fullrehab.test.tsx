import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SPECIALTY_ITEMS, DEFAULT_SPECIALTY_ORDER, KNOWN_WIDGET_IDS, defaultContentDoc } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { addStage, cycleMark, deriveJourney, setAddedSteps, setOwner } from '@/features/cases/journey';
import { specialtyHue } from '@/ui/SpecialtyIcon';
import { buildLivePreviewContext } from '@/features/export/context';
import { buildPreviewDeck } from '@/features/export/preview/buildPreview';
import { fakeThumbs, fixtureCase, fixtureWidgets, journeyDay } from '@/features/export/preview/fixtures';
import { approxMeasure } from '@/features/export/preview/measure';
import { renderSlideSvg } from '@/features/export/preview/renderSvg';
import { wrapRuns } from '@/features/export/layout/wrap';
import { PLAN_ITEMS_BY_SPECIALTY, planItemsFor } from './widgets/teeth/planModel';
import { PLAN_ROW_HINTS } from './widgets/teeth/planSuggest';
import { BUILT_IN_ORDER, BUILT_IN_SPECIALTIES } from './catalog';

const fr = BUILT_IN_SPECIALTIES.fullrehab!;

describe('Full-mouth rehabilitation is the 15th built-in specialty', () => {
  it('sits right after Prosthodontics in the app, the shared defaults and the wording', () => {
    expect(BUILT_IN_ORDER).toHaveLength(15);
    expect(BUILT_IN_ORDER.indexOf('fullrehab')).toBe(BUILT_IN_ORDER.indexOf('prostho') + 1);
    expect(DEFAULT_SPECIALTY_ORDER).toEqual(BUILT_IN_ORDER);
    expect(Object.keys(DEFAULT_SPECIALTY_ITEMS)).toContain('fullrehab');
    expect(defaultContentDoc().specialties.order).toContain('fullrehab');
  });

  it('has its names in both languages, six treatment phases, four problem columns and six plan rows with their reasons', () => {
    expect(fr).toMatchObject({ id: 'fullrehab', name: 'Full-mouth Rehabilitation', nameAr: 'إعادة تأهيل الفم الكامل', builtIn: true });
    expect(fr.descAr).toBeTruthy();
    expect(fr.steps.map((c) => c.label)).toEqual(['Stabilisation & disease control', 'Endodontic & periodontal treatment', 'Surgery & implants', 'Provisional restorations', 'Definitive prosthetics', 'Occlusion check & maintenance']);
    for (const c of fr.steps) expect(c.presets.length, c.label).toBeGreaterThanOrEqual(6);
    for (const c of fr.steps) expect(c.presets.length, c.label).toBeLessThanOrEqual(10);
    expect(fr.steps[0]!.presets).toEqual(expect.arrayContaining(['Emergency pain relief', 'Caries control', 'Extraction of hopeless teeth', 'Oral hygiene instruction', 'Scaling and root planing', 'Diagnostic wax-up', 'Occlusal splint']));
    expect(fr.problem.map((c) => c.label)).toEqual(['Teeth & restorations', 'Occlusion & TMJ', 'Periodontium', 'Aesthetics & function']);
    expect(fr.problem.flatMap((c) => c.presets)).toEqual(expect.arrayContaining(['Loss of vertical dimension', 'Generalised tooth wear', 'Multiple failing restorations', 'Missing posterior support', 'Collapsed bite', 'Bruxism / parafunction']));
    expect(fr.plan.map((r) => r.label)).toEqual(['Diagnosis', 'Vertical dimension', 'Occlusal scheme', 'Prosthesis type', 'Sequence & provisionals', 'Maintenance']);
    for (const r of fr.plan) {
      expect(r.presets.length, r.label).toBeGreaterThan(0);
      expect(r.why?.length, r.label).toBeGreaterThan(0);
    }
    expect(fr.plan[1]!.presets).toEqual(expect.arrayContaining(['Maintain current vertical dimension', 'Increase by 2 mm']));
    expect(fr.plan[2]!.presets).toEqual(expect.arrayContaining(['Mutually protected occlusion', 'Group function', 'Canine guidance']));
    expect(fr.plan[3]!.presets).toEqual(expect.arrayContaining(['Full-coverage crowns', 'Implant-supported fixed prosthesis', 'Implant-retained overdenture']));
    expect(fr.caseTypes).toEqual(['Worn dentition', 'Failing dentition', 'Implant-supported rehabilitation', 'Combined fixed–removable']);
    expect(fr.findings.length).toBeGreaterThan(0);
    expect(fr.cc.length).toBeGreaterThan(0);
  });

  it('has the tooth chart, the plan chart and the prosthodontic tools, all of them tools the app has', () => {
    expect(fr.widgets).toEqual(['teeth', 'shade', 'prosthoDiagnosis', 'abutmentEval', 'teethPlan']);
    for (const w of fr.widgets) expect(KNOWN_WIDGET_IDS).toContain(w);
    expect(fr.widgets).toEqual(BUILT_IN_SPECIALTIES.prostho!.widgets);
  });

  it('has a photo setup like Prosthodontics: every shot points at a category the specialty has', () => {
    const cats = new Set(fr.photoCats.map((c) => c.id));
    for (const s of fr.shots) expect(cats.has(s.cat), s.label).toBe(true);
    expect(fr.photoCats.map((c) => c.id)).toEqual(expect.arrayContaining(['extraoral', 'intraoral', 'opg', 'radiograph', 'during', 'final']));
    expect(fr.shots.length).toBeGreaterThanOrEqual(8);
  });

  it('has its own icon colour and its prosthodontic first-shown plan items (the table the tests keep equal to the built-in list)', () => {
    expect(specialtyHue('fullrehab')).toBe(12);
    expect(Object.keys(PLAN_ITEMS_BY_SPECIALTY)).toContain('fullrehab');
    expect(planItemsFor('fullrehab').main.slice(0, 4)).toEqual(['crown', 'bridgeAbutment', 'bridgePontic', 'implant']);
    expect(Object.keys(PLAN_ROW_HINTS.fullrehab!)).toEqual(expect.arrayContaining(['crown', 'implant']));
    // the row a plan chip goes into really exists in the specialty
    for (const row of new Set(Object.values(PLAN_ROW_HINTS.fullrehab!))) expect(fr.plan.map((r) => r.label)).toContain(row);
  });
});

/* ---------------------------------------------------------------- six phases and an added stage still export */

const FOOTER_TOP = 7.5 - 0.72;
type Op = unknown[] & { 1: unknown; 2: { x: number; y: number; w: number; h: number; fontSize?: number } };
type Slide = { background: string; ops: unknown[][] };

function lowestCell(slide: Slide): number {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }));
  let low = 0;
  for (const el of host.querySelectorAll('[data-part="cell-border"], [data-part="cell-fill"]')) low = Math.max(low, Number(el.getAttribute('y')) + Number(el.getAttribute('height')));
  return low;
}
const textLines = (op: Op): number => {
  const raw = op[1];
  const size = op[2].fontSize ?? 14;
  const runs = (Array.isArray(raw) ? raw : [{ text: String(raw), options: {} }]) as { text: string; options?: { fontSize?: number; bold?: boolean; breakLine?: boolean } }[];
  const logical: (typeof runs)[] = [[]];
  runs.forEach((r) => {
    logical[logical.length - 1]!.push(r);
    if (r.options?.breakLine) logical.push([]);
  });
  let lines = 0;
  for (const l of logical.filter((x) => x.length)) lines += wrapRuns(l, (r) => r.text, op[2].w * 72, (r, t) => approxMeasure(t, r.options?.fontSize ?? size, !!r.options?.bold, false)).length;
  return lines;
};

/** A real Full-mouth case: its own six phases (every preset step filled in), a journey under way and a stage added from Endodontics. */
function rehabCase(lang: 'en' | 'ar', stepsPerPhase: number) {
  const f = fixtureCase('fullrehab', { lang });
  f.sp.steps.forEach((col, i) => {
    f.c.steps[String(i)] = col.presets.slice(0, stepsPerPhase).map((text, k) => ({ text, hl: k === 0 }));
  });
  let j = undefined as ReturnType<typeof setOwner> | undefined;
  f.c.steps['0']!.forEach((t, k) => (j = cycleMark(j, 'p:0', t.text, journeyDay(5 + k))));
  f.c.steps['1']!.slice(0, 2).forEach((t, k) => (j = cycleMark(j, 'p:1', t.text, journeyDay(12 + k))));
  j = setOwner(j, 'p:2', lang === 'ar' ? 'د. منى' : 'Dr. Mona');
  j = addStage(j, { id: 'endo', name: 'Endodontics' }, { newId: () => 'added0' });
  j = setAddedSteps(j, 'x:added0', [{ text: 'Canal 1', hl: false }, { text: 'Canal 2', hl: false }]);
  j = setOwner(j, 'x:added0', lang === 'ar' ? 'د. سارة' : 'Dr. Sara');
  f.c.journey = j;
  return f;
}

describe('a Full-mouth case with its six phases and an added stage exports', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const steps of [3, 9]) {
      it(`${lang === 'en' ? 'English' : 'Arabic'}, ${steps} steps in each phase: 7 stages on the journey slide, every table above the footer, every text inside its box`, () => {
        const f = rehabCase(lang, steps);
        expect(deriveJourney(f.c, f.sp).stages).toHaveLength(7);
        const deck = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
        const kinds = deck.sections.map((s) => s.entry.kind);
        expect(kinds).toContain('journey');
        expect(kinds).toContain('steps');
        const journey = deck.sections.find((s) => s.entry.kind === 'journey')!;
        expect(journey.slides).toHaveLength(2); // 6 stages on the first slide, the added one on the next
        expect(journey.slides.length).toBe(journey.entry.pages);
        const problems: string[] = [];
        for (const sec of deck.sections) {
          sec.slides.forEach((slide, n) => {
            const low = ['steps', 'journey', 'widget'].includes(sec.entry.kind) ? lowestCell(slide) : 0;
            if (low > FOOTER_TOP + 1e-6) problems.push(`${sec.entry.kind}[${n + 1}] table ends at ${low.toFixed(2)} in`);
            for (const op of slide.ops as Op[]) {
              if (sec.entry.kind !== 'journey' && sec.entry.kind !== 'steps') continue;
              if ((op[0] === 'text' || op[0] === 'shape') && op[2].y > 1.1 && op[2].y < FOOTER_TOP && op[2].y + op[2].h > FOOTER_TOP + 1e-6) problems.push(`${sec.entry.kind}[${n + 1}] a ${String(op[0])} ends at ${(op[2].y + op[2].h).toFixed(2)} in`);
              if (sec.entry.kind === 'journey' && op[0] === 'text' && op[2].y > 1.1 && op[2].y < FOOTER_TOP) {
                const size = Math.max(...((Array.isArray(op[1]) ? (op[1] as { options?: { fontSize?: number } }[]) : []).map((r) => r.options?.fontSize ?? 0)), op[2].fontSize ?? 0);
                const need = (textLines(op) * (Array.isArray(op[1]) ? Math.max(size, 1) : size) * 1.2) / 72;
                if (need > op[2].h + 0.03) problems.push(`journey[${n + 1}] text needs ${need.toFixed(2)} in, box is ${op[2].h.toFixed(2)} in`);
              }
            }
            expect(renderToStaticMarkup(renderSlideSvg(slide, { measure: approxMeasure }))).not.toMatch(/NaN|undefined|Infinity/);
          });
        }
        expect(problems).toEqual([]);
        // the long steps list continues over as many slides as it needs
        const stepsSection = deck.sections.find((s) => s.entry.kind === 'steps')!;
        expect(stepsSection.slides.length).toBe(stepsSection.entry.pages);
      });
    }
  }

  it('fills every tool of the specialty (tooth chart, plan chart, prosthodontic tools) into slides that stay above the footer', () => {
    for (const lang of ['en', 'ar'] as const) {
      const f = fixtureCase('fullrehab', { lang });
      f.c.widgets = fixtureWidgets(f.sp.widgets);
      const deck = buildPreviewDeck(buildLivePreviewContext(f.c, getSpecialty('fullrehab'), f.photos, { thumbs: fakeThumbs(f.photos) }));
      const tooLow: string[] = [];
      for (const sec of deck.sections.filter((s) => s.entry.kind === 'widget')) sec.slides.forEach((slide, n) => lowestCell(slide) > FOOTER_TOP + 1e-6 && tooLow.push(`${sec.entry.ref}[${n + 1}]`));
      expect(tooLow).toEqual([]);
    }
  });
});
