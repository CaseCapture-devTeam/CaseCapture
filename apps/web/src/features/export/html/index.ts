import { justifyKey } from '@/domain/types';
import { esc } from '@/lib/text';
import { isSample } from '@/features/sample/flag';
import { presetAr } from '../labels';
import { deckPhotoCats } from '@/features/specialties/catalog';
import { blobToDataUrl } from '@/features/photos/service';
import { shrinkDataUrl } from '@/features/photos/shrink';
import { beforeAfterPhotos, catPhotos, galleryPhotos, type DeckContext } from '../context';
import { patientSteps, referenceLines } from '../pptx/deck';
import { journeyOutline, withForItems } from '../journeyPlan';
import { teamOutline } from '../teamPlan';
import { stepPhotoGroups } from '../journeyPhotoPlan';
import { findingGroups } from '../findingPhotoPlan';
import { ISTYLES, WEB_FONTS } from '../styles';
import { buildCaseHTML } from './buildCaseHtml';
import { addEditable, type EditableOptions } from './editable';
import { chipKey } from '@/lib/chipAlias';
import { viewerOrder } from './viewerOrder';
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
      const single = def.image?.(data, lang, c);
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

const clinicalSections = (ctx: DeckContext) => widgetCards(ctx, (id) => !isPlanStepWidget(id));

/** The charts of the Treatment plan step (the planning tooth chart): one block right after the plan section, not among the clinical records. */
const planChartSections = (ctx: DeckContext) => widgetCards(ctx, isPlanStepWidget);

const fontCache = new Map<string, string>();
async function fontDataUrl(file: string): Promise<string> {
  if (fontCache.has(file)) return fontCache.get(file)!;
  const url = await blobToDataUrl(await (await fetch(`/fonts/${file}`)).blob());
  fontCache.set(file, url);
  return url;
}

/** One stage's step photos for the page: a step's before / after pairs, then its other pictures, each with its caption. */
function webStepPhotos(g: ReturnType<typeof stepPhotoGroups>[number]) {
  const pic = (c: { photo: { dataUrl: string }; caption: string; role: string }) => ({ src: c.photo.dataUrl, caption: c.caption, role: c.role });
  return {
    stageId: g.stageId,
    stage: g.stage,
    steps: g.steps.map((x) => ({
      step: x.step,
      pairs: x.units.filter((u) => u.length === 2).map((u) => ({ before: pic(u[0]!), after: pic(u[1]!) })),
      rest: x.units.filter((u) => u.length === 1).map((u) => pic(u[0]!)),
    })),
  };
}

/** How the page is made when it is not a file for the dentist's own use (the shared link). Every switch off = today's page. */
export interface HtmlOptions {
  /** Leave out the patient's name, age and date of birth (the page says "Patient"). Gender, complaint, doctor and clinic stay. */
  hidePatient?: boolean;
  /** A light page: no embedded title font (the system font is used) and the clinic logo at most 256 px. */
  compact?: boolean;
  /** Only the cover strip, before / after, the plan summary and a short "What we did" list; no findings, gallery, records or tables. */
  highlights?: boolean;
  /** Include free-text the dentist typed (chief complaint) in Highlights. Default false = mask it to protect patient privacy. */
  includeFreeText?: boolean;
  /** The page the "link for another app" shows: the same page with small edit buttons (see editable.ts). Missing = the page every file and share link has, unchanged. */
  editable?: EditableOptions;
  /** The page is a link page (the shared case): its words are English whatever the case's language, but the dentist's own typed words may be Arabic, so an Arabic-capable font stays behind the page's own. (Old shared pages were built twice, once per language: see langPair.ts.) */
  bilingual?: boolean;
}

/** The longest side of the clinic logo in a compact page. */
const COMPACT_LOGO_MAX = 256;

/** Map a case to the interactive-page data model (ported from v1's caseHtmlData). */
export async function caseHtmlData(ctx: DeckContext, opts: HtmlOptions = {}) {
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
    // the "Diagnosis photos" bucket keeps only the photos no finding holds: the rest are under their finding ("Findings in pictures")
    galleryPhotos(ctx, cat.id).forEach((p) => gallery.push({ src: p.dataUrl, label: cat.label }));
  });
  const planRows = planDisplayRows(c, ctx.L.caseType, { dropEmpty: true });
  // A page whose plan is empty keeps hiding the section: the case type alone is not a plan.
  // (Editable page: each plan line carries the id of its stored row, handed out in order to the lines that are not the case type.)
  const planIds = opts.editable ? [...opts.editable.planIds] : [];
  const plan = (planRows.some((r) => !r.caseType) ? planRows : []).map((r) => ({
    ...(opts.editable && !r.caseType ? { id: planIds.shift() ?? '' } : {}),
    label: r.label,
    values: r.values,
    why: r.caseType ? '' : r.values.map((v) => c.justify[justifyKey(r.label.trim(), v.trim())]).find(Boolean) || '',
  }));

  // The chosen export style decides the page look (ctx.web); a context without one (old callers) falls back to the web style picked.
  const st = ctx.web ?? ISTYLES[c.output.istyle] ?? ISTYLES.aurora;
  const look = ctx.look;
  const hidePatient = !!opts.hidePatient;
  const compact = !!opts.compact;
  const highlights = !!opts.highlights;
  const patient = !!look?.patient;
  // Both the patient-friendly look and the shared "highlights" drop the clinical sections and tables (the same switches).
  const brief = patient || highlights;
  const journal = !!look?.journal;
  // The style's own `name` must not overwrite the patient's name.
  const { name: _styleName, ...styleVars } = st;
  const fontId = c.output.ifont && c.output.ifont !== 'auto' ? c.output.ifont : st.titleFont;
  // A compact page does not embed the title font (about 100 KB of text); it uses the system font.
  const wf = compact ? undefined : WEB_FONTS[fontId];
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
  // Editable page: the number of the diagnosis line a printed finding or problem is (the words, compared the way chips are), so its photo button can name it.
  const dxIndex = new Map((opts.editable?.dxLines ?? []).map((t, i) => [chipKey(t), i] as const).reverse());
  const dxOf = (text: string): { dx?: number } => {
    const i = dxIndex.get(chipKey(text));
    return i === undefined ? {} : { dx: i };
  };
  // The treatment journey takes the place of the steps section once it has started: stages with their marks, owners, dates and steps. The shared
  // "highlights" page keeps its short "What we did" list. Owners are the dentist's colleagues, not the patient, so hiding the patient changes nothing.
  const journey = ctx.journey?.started && !highlights && !hidden.has('journey') ? journeyOutline(ctx) : [];
  const clinicLogo = ctx.brand?.logoDataUrl ?? '';
  // The photos put on steps: in the journey timeline under their stage; when the journey section is not shown (not started, or the shared highlights page) in
  // a section of their own. The highlights page keeps only the before / after pairs. Hidden like any slide.
  const stepPhotosRaw = hidden.has('journeyPhotos') ? [] : stepPhotoGroups(ctx, highlights).map(webStepPhotos);
  // The order of the full-screen viewer, worked out once for every picture the page shows (see viewerOrder.ts): category by category. Each picture then
  // carries its number and its category's name, wherever the page shows it.
  const findingPhotosRaw = brief || hidden.has('findingPhotos') ? [] : findingGroups(ctx).map((g) => ({ text: g.text, teeth: g.teeth, isKey: g.isKey, photos: g.cells.map((x) => ({ src: x.photo.dataUrl, caption: x.caption })) }));
  const stepGalleryRaw = brief || hidden.has('photos:steps') ? [] : ctx.stepBucket.map((p) => ({ src: p.dataUrl, label: ctx.L.stepPhotosTitle }));
  const duringRaw = dCat && !brief && !hidden.has('record:during') ? catPhotos(ctx, dCat.id).map((p) => ({ src: p.dataUrl, label: dCat.label })) : [];
  const finalRaw = fCat && !highlights && !hidden.has('record:final') ? catPhotos(ctx, fCat.id).map((p) => ({ src: p.dataUrl, label: fCat.label })) : [];
  const stripUrls = ctx.photos.filter((p) => p.cover).map((p) => p.dataUrl);
  const stepUrls = stepPhotosRaw.flatMap((g) => g.steps.flatMap((s) => [...s.pairs.flatMap((pr) => [pr.before.src, pr.after.src]), ...s.rest.map((r) => r.src)]));
  const place = viewerOrder(ctx, [
    (brief ? [] : gallery).map((g) => g.src),
    duringRaw.map((g) => g.src),
    findingPhotosRaw.flatMap((f) => f.photos.map((p) => p.src)),
    stepUrls,
    stepGalleryRaw.map((g) => g.src),
    finalRaw.map((g) => g.src),
    hero ? [hero.dataUrl] : [],
    stripUrls,
  ]);
  const at = (src: string): { lb?: number; lbc?: string } => {
    const v = place.get(src);
    return v ? { lb: v.n, lbc: v.label } : {};
  };
  const stepPhotos = stepPhotosRaw.map((g) => ({
    ...g,
    steps: g.steps.map((s) => ({
      ...s,
      pairs: s.pairs.map((pr) => ({ before: { ...pr.before, ...at(pr.before.src) }, after: { ...pr.after, ...at(pr.after.src) } })),
      rest: s.rest.map((r) => ({ ...r, ...at(r.src) })),
    })),
  }));
  const photosOf = (id: string) => stepPhotos.find((g) => g.stageId === id)?.steps ?? [];
  const stepKeys = opts.editable?.stepKeys;
  // The one list of a never-grouped case holds the steps of several stages: each step keeps its own stage (for its edit buttons) and the list shows every stage's step photos.
  const stagesOf = (r: (typeof journey)[number]): string[] => (r.origin ? [...new Set(r.origin.map((o) => o.stage))] : [r.id]);
  const journeyRows = journey.map((r) => ({
    ...r,
    ...(stepKeys
      ? {
          chips: r.chips.map((ch, i) => {
            const o = r.origin?.[i];
            return { ...ch, k: stepKeys[o?.stage ?? r.id]?.[o?.index ?? i], ...(o ? { sid: o.stage } : {}) };
          }),
        }
      : {}),
    photos: stagesOf(r).flatMap(photosOf),
  }));
  const inJourney = new Set(journeyRows.filter((r) => r.chips.length).flatMap(stagesOf));
  // The findings that have photos: one card each, key findings first. Not in the patient-friendly page and not in the shared highlights (nothing clinical there); hidden like any slide.
  const findingPhotos = findingPhotosRaw.map((f) => ({ ...f, photos: f.photos.map((p) => ({ ...p, ...at(p.src) })) }));
  const stepGallery = stepGalleryRaw.map((g) => ({ ...g, ...at(g.src) }));
  return {
    lang,
    rtl: lang === 'ar',
    bilingual: !!opts.bilingual,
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
    name: hidePatient ? '' : c.patient.name,
    casetype: c.casetype,
    age: hidePatient ? '' : ctx.ageStr,
    dob: hidePatient ? '' : c.patient.dob,
    gender: c.patient.gender,
    cc: highlights && !opts.includeFreeText ? '' : c.patient.cc,
    doctor: ctx.doctor,
    findings: brief ? [] : c.findings.filter((f) => f.text).map((f) => ({ text: f.text, hl: f.flag, ...dxOf(f.text) })),
    hero: { img: hero?.dataUrl ?? null, ...(hero ? { imgLb: at(hero.dataUrl) } : {}), strip: stripUrls.map((src) => ({ src, ...at(src) })) },
    before: beforeArr.map((p) => ({ src: p!.dataUrl })),
    after: afterArr.map((p) => ({ src: p!.dataUrl })),
    gallery: brief ? [] : gallery.map((g) => ({ ...g, ...at(g.src) })),
    galleryTitle: W.caseDocumentation,
    during: { label: dCat?.label ?? W.duringTreatment, photos: duringRaw.map((g) => ({ ...g, ...at(g.src) })) },
    final: { label: fCat?.label ?? W.finalResult, photos: finalRaw.map((g) => ({ ...g, ...at(g.src) })) },
    problemTitle: c.slides.titles.problem || presetAr(ctx.sp.titles.problem, lang),
    problem: brief || hidden.has('problem') ? [] : ctx.problemCols.filter((x) => x.items.length).map((col) => (opts.editable ? { ...col, items: col.items.map((it) => ({ ...it, ...dxOf(it.text) })) } : col)),
    // the findings that are not problems: a quiet block after the problem list (only when there are some)
    ...(!brief && !hidden.has('problem') && ctx.noted?.length ? { noted: ctx.noted.map((x) => x.text), notedTitle: ctx.L.findingsNoted } : {}),
    planTitle: c.slides.titles.plan || presetAr(ctx.sp.titles.plan, lang),
    // the plan summary is one of the highlights, even under the patient-friendly look
    plan: (patient && !highlights) || hidden.has('plan') ? [] : plan,
    stepsTitle: c.slides.titles.steps || (brief ? ctx.L.whatWeDid : presetAr(ctx.sp.titles.steps, lang)),
    // Patient-friendly: the steps become a short bulleted "What we did" list; the clinical tables are left out.
    steps: brief || hidden.has('steps') || journey.length ? [] : ctx.phases.filter((p) => p.items.length).map(withForItems),
    stepsList: brief && !hidden.has('steps') && !journey.length ? patientSteps(ctx) : [],
    /** The journey (empty = not started, hidden, or the shared highlights page): its title and one row per stage. */
    journeyTitle: c.slides.titles.journey?.trim() || (patient ? ctx.L.yourJourney : ctx.L.journeyTitle),
    journey: journeyRows,
    /** The treatment team (empty = not shared, no colleague, hidden, or a patient / highlights page): its title and one entry per dentist. */
    teamTitle: c.slides.titles.team?.trim() || ctx.L.teamTitle,
    team: brief || hidden.has('team') ? [] : teamOutline(ctx),
    /** The step photos of stages that are not in the journey section (empty when every stage is there, or there are none). */
    stepPhotos: stepPhotos.filter((g) => !inJourney.has(g.stageId)),
    stepPhotosTitle: c.slides.titles.journeyPhotos?.trim() || (patient ? ctx.L.yourJourneyPhotos : ctx.L.journeyPhotosTitle),
    stepGallery,
    /** The findings with their pictures (empty = none, hidden, or a patient / highlights page): their title and one entry per finding. */
    findingPhotosTitle: c.slides.titles.findingPhotos?.trim() || ctx.L.findingPhotosTitle,
    findingPhotos,
    stepGalleryTitle: c.slides.titles['photos:steps']?.trim() || ctx.L.stepPhotosTitle,
    clinical: brief ? [] : clinicalSections(ctx),
    planChart: brief ? [] : planChartSections(ctx),
    planChartTitle: W.planChart,
    /** The edit buttons (editable page only). */
    ...(opts.editable ? { edit: { on: true, words: opts.editable.words } } : {}),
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
    clinicLogo: compact ? await shrinkDataUrl(clinicLogo, COMPACT_LOGO_MAX) : clinicLogo,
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

export async function buildInteractiveHtml(ctx: DeckContext, opts: HtmlOptions = {}): Promise<string> {
  let html = buildCaseHTML(await caseHtmlData(ctx, opts));
  if (opts.editable) html = addEditable(html, opts.editable.restore ?? null);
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
  // The made-up sample case's line is a clear amber label on every page and in print (features/sample), not the quiet grey line of a trial.
  const sample = !!ctx.watermark && isSample(ctx.c);
  const label = sample ? `<span class="ccsample" style="display:inline-block;background:#fbbf24;color:#1f2937;font-weight:700;letter-spacing:.04em;padding:4px 12px;border-radius:999px;opacity:1">${esc(ctx.watermark!)}</span>` : '';
  const wm = sample ? `<span style="display:block;margin-bottom:2px">${label}</span>` : ctx.watermark ? (mw ? `<span style="display:block">${esc(ctx.watermark)}</span>` : esc(ctx.watermark)) : '';
  if (!wm && !mw) return '';
  return `<div style="position:fixed;bottom:10px;inset-inline:0;text-align:center;pointer-events:none;font:12px system-ui;opacity:${sample ? 1 : ".6"};z-index:70">${wm}${mw}</div>`;
}
