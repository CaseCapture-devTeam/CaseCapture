import { justifyKey } from '@/domain/types';
import { esc } from '@/lib/text';
import { presetAr } from '../labels';
import { deckPhotoCats } from '@/features/specialties/catalog';
import { blobToDataUrl } from '@/features/photos/service';
import { beforeAfterPhotos, catPhotos, type DeckContext } from '../context';
import { patientSteps, referenceLines } from '../pptx/deck';
import { ISTYLES, WEB_FONTS } from '../styles';
import { buildCaseHTML } from './buildCaseHtml';
import { planDisplayRows } from '../planRows';
import { WIDGET_DEFS } from '@/features/specialties/widgets/defs';
import { effectiveTool } from '@/features/specialties/widgets/effective';
import { caseWidgets, pageTitle, widgetPages, widgetSlides } from '@/features/specialties/widgets/slides';
import { isPlanStepWidget } from '@casecapture/shared';

/**
 * The "Clinical records" section of the web page: one card per page of every widget that has data (a widget with several pages,
 * like a tooth-by-tooth canal record or the two arches of the gum chart, gives several cards), in the case's own language,
 * honouring hidden slides and custom slide titles like every other section. Tables carry flagged cells; the tooth chart and the
 * gum chart bring their pictures as inline SVG (print palette on their own white card), so the page needs no external file.
 * Quiet form prompts never appear here; only the tables do. The charts that belong to the treatment plan are kept out of the clinical
 * list (`planChartSections` gives them their own block after the plan).
 */
function widgetCards(ctx: DeckContext, keep: (id: string) => boolean) {
  const { c } = ctx;
  const hidden = new Set(c.slides.hidden);
  const lang = c.output?.lang === 'ar' ? 'ar' : 'en';
  return widgetSlides(ctx)
    .filter((w) => keep(w.id) && !hidden.has(`widget:${w.id}`))
    .flatMap((w) => {
      const def = effectiveTool(ctx.sp, w.id)?.def ?? WIDGET_DEFS[w.id];
      const data = caseWidgets(ctx)[w.id];
      const single = def.image?.(data, lang);
      const many = def.images?.(data, lang, c) ?? {};
      return widgetPages(ctx, w.id).map((p) => {
        const keyed = (p.images ?? []).map((k) => many[k]).find(Boolean);
        const chart = keyed ?? (p.images?.includes(w.id) ? single : undefined);
        return {
          id: w.id,
          title: pageTitle(c.slides.titles[`widget:${w.id}`]?.trim() || w.title, p),
          head: p.table.head,
          rows: p.table.rows,
          svg: chart?.svg ?? '',
          note: p.note ?? '',
        };
      });
    });
}

export const clinicalSections = (ctx: DeckContext) => widgetCards(ctx, (id) => !isPlanStepWidget(id));

/** The charts of the Treatment plan step (the planning tooth chart): one block right after the plan section, not among the clinical records. */
export const planChartSections = (ctx: DeckContext) => widgetCards(ctx, isPlanStepWidget);

const fontCache = new Map<string, string>();
async function fontDataUrl(file: string): Promise<string> {
  if (fontCache.has(file)) return fontCache.get(file)!;
  const url = await blobToDataUrl(await (await fetch(`/fonts/${file}`)).blob());
  fontCache.set(file, url);
  return url;
}

/** Map a case to the interactive-page data model (ported from v1's caseHtmlData). */
export async function caseHtmlData(ctx: DeckContext) {
  const { c, cats } = ctx;
  const dCat = cats.find((x) => x.kind === 'during');
  const fCat = cats.find((x) => x.kind === 'final');
  const byId = (id: string) => ctx.photos.find((p) => p.id === id);
  const { before: beforeArr, after: afterArr } = beforeAfterPhotos(ctx);
  const hero = c.heroId ? byId(c.heroId) : undefined;
  const hidden = new Set(c.slides.hidden);

  const gallery: { src: string; label: string }[] = [];
  deckPhotoCats(cats).forEach((cat) => {
    if (hidden.has(`photos:${cat.id}`)) return;
    catPhotos(ctx, cat.id).forEach((p) => gallery.push({ src: p.dataUrl, label: cat.label }));
  });
  const planRows = planDisplayRows(c, ctx.L.caseType, { dropEmpty: true });
  // A page whose plan is empty keeps hiding the section: the case type alone is not a plan.
  const plan = (planRows.some((r) => !r.caseType) ? planRows : []).map((r) => ({
    label: r.label,
    values: r.values,
    why: r.caseType ? '' : r.values.map((v) => c.justify[justifyKey(r.label.trim(), v.trim())]).find(Boolean) || '',
  }));

  // The chosen export style decides the page look (ctx.web); a context without one (old callers) falls back to the web style picked.
  const st = ctx.web ?? ISTYLES[c.output.istyle] ?? ISTYLES.aurora;
  const look = ctx.look;
  const patient = !!look?.patient;
  const journal = !!look?.journal;
  // The style's own `name` must not overwrite the patient's name.
  const { name: _styleName, ...styleVars } = st;
  const fontId = c.output.ifont && c.output.ifont !== 'auto' ? c.output.ifont : st.titleFont;
  const wf = WEB_FONTS[fontId];
  let titleFontData = '';
  if (wf) {
    try {
      titleFontData = await fontDataUrl(wf.file);
    } catch {
      titleFontData = '';
    }
  }
  const lang = c.output?.lang === 'ar' ? 'ar' : 'en';
  const W = ctx.L.web;
  return {
    lang,
    rtl: lang === 'ar',
    /** Every word of the page that is not the dentist's own (labels.ts): an Arabic page has no English UI word. */
    web: W,
    ageWord: ctx.L.age.replace(/[:：]\s*$/, '').trim(),
    dobWord: ctx.L.dob.replace(/[:：]\s*$/, '').trim(),
    patientWord: ctx.L.patientLabel,
    caseWord: ctx.L.caseLabel,
    presentedBy: ctx.L.presentedBy,
    generatedBy: ctx.L.generatedBy,
    /** The sign-up line at the end of the page (null: none). */
    madeWith: ctx.madeWith ?? null,
    name: c.patient.name,
    casetype: c.casetype,
    age: ctx.ageStr,
    dob: c.patient.dob,
    gender: c.patient.gender,
    cc: c.patient.cc,
    doctor: ctx.doctor,
    findings: patient ? [] : c.findings.filter((f) => f.text).map((f) => ({ text: f.text, hl: f.flag })),
    hero: { img: hero?.dataUrl ?? null, strip: ctx.photos.filter((p) => p.cover).map((p) => p.dataUrl) },
    before: beforeArr.map((p) => ({ src: p!.dataUrl })),
    after: afterArr.map((p) => ({ src: p!.dataUrl })),
    gallery: patient ? [] : gallery,
    galleryTitle: W.caseDocumentation,
    during: { label: dCat?.label ?? W.duringTreatment, photos: dCat && !patient && !hidden.has('record:during') ? catPhotos(ctx, dCat.id).map((p) => ({ src: p.dataUrl, label: dCat.label })) : [] },
    final: { label: fCat?.label ?? W.finalResult, photos: fCat && !hidden.has('record:final') ? catPhotos(ctx, fCat.id).map((p) => ({ src: p.dataUrl, label: fCat.label })) : [] },
    problemTitle: c.slides.titles.problem || presetAr(ctx.sp.titles.problem, lang),
    problem: patient || hidden.has('problem') ? [] : ctx.problemCols.filter((x) => x.items.length),
    planTitle: c.slides.titles.plan || presetAr(ctx.sp.titles.plan, lang),
    plan: patient || hidden.has('plan') ? [] : plan,
    stepsTitle: c.slides.titles.steps || (patient ? ctx.L.whatWeDid : presetAr(ctx.sp.titles.steps, lang)),
    // Patient-friendly: the steps become a short bulleted "What we did" list; the clinical tables are left out.
    steps: patient || hidden.has('steps') ? [] : ctx.phases.filter((p) => p.items.length),
    stepsList: patient && !hidden.has('steps') ? patientSteps(ctx) : [],
    clinical: patient ? [] : clinicalSections(ctx),
    planChart: patient ? [] : planChartSections(ctx),
    planChartTitle: W.planChart,
    clinicalPre: lang === 'ar' ? 'السجلات' : 'Clinical',
    clinicalHeading: lang === 'ar' ? 'السريرية' : 'Records',
    clinicalTitle: W.clinicalRecords,
    // Words of the page in the case's language, with or without a chosen style.
    thanks: ctx.L.thankYou,
    tagBefore: ctx.L.before.toUpperCase(),
    tagAfter: ctx.L.after.toUpperCase(),
    baHeading: patient ? `${ctx.L.before} · ${ctx.L.after}` : undefined,
    patientLook: patient,
    journal,
    figureWord: ctx.L.figure,
    references: journal ? referenceLines(ctx) : [],
    referencesTitle: ctx.L.references,
    frames: look?.dark ? 'thin' : '',
    // The clinic's own mark (plan branding is already applied: the export passes no brand when the plan has none).
    clinicName: ctx.brand?.clinic ?? '',
    clinicLogo: ctx.brand?.logoDataUrl ?? '',
    motion: c.output.motion,
    arrange: c.output.arrange,
    bgfx: c.output.bgfx,
    // Light page styles get the navy/cyan logo; dark styles get the light-on-dark version.
    logo: st.light ? ctx.assets.cap : ctx.assets.capCard,
    ...styleVars,
    titleFontData,
    titleFontFmt: wf?.fmt ?? 'truetype',
    titleFontFallback: wf?.fb ?? 'inherit',
  };
}

export async function buildInteractiveHtml(ctx: DeckContext): Promise<string> {
  let html = buildCaseHTML(await caseHtmlData(ctx));
  const footer = footerLine(ctx);
  if (footer) html = html.replace('</body>', () => `${footer}</body>`);
  return html;
}

/**
 * The fixed line at the bottom centre of the page: the trial watermark and/or the "Made with CaseCapture" sign-up link. `inset-inline:0` + centred
 * text needs no left/right, so it is the same in both directions. The line itself ignores the pointer (it never blocks a tap on the page
 * under it); only the link takes it. Both are plain HTML, so they show without JavaScript. Printing drops the link (the closing page carries
 * it) but not the watermark. With neither, nothing is added.
 */
export function footerLine(ctx: DeckContext): string {
  const mw = ctx.madeWith
    ? `<a class="ccmw" href="${esc(ctx.madeWith.url)}" target="_blank" rel="noopener" style="display:inline-block;pointer-events:auto;color:inherit;font-size:11px;padding:4px 8px;text-decoration:underline">${esc(ctx.madeWith.line)} · ${esc(ctx.madeWith.cta)}</a>`
    : '';
  // the watermark alone is exactly the line it always was; beside the link it takes a row of its own
  const wm = ctx.watermark ? (mw ? `<span style="display:block">${esc(ctx.watermark)}</span>` : esc(ctx.watermark)) : '';
  if (!wm && !mw) return '';
  return `<div style="position:fixed;bottom:10px;inset-inline:0;text-align:center;pointer-events:none;font:12px system-ui;opacity:.6;z-index:70">${wm}${mw}</div>`;
}
