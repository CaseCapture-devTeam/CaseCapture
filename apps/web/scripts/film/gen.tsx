/**
 * DEVELOPER TOOL (never shipped): the page `gen.mjs` drives to make the real outputs the home page film shows.
 * For one specialty and one language it builds the drawn sample case with the app's own code (`buildSampleCase`, the drawing kit), then makes the REAL outputs from it
 * with the app's own engines: a slide and a page of the PDF (the deck's recorded drawing, painted as the app's own preview paints it), the interactive web page and the
 * patient's progress page. `gen.mjs` takes pictures of them and writes the files under `src/features/home/film/`. (`?sheet=1` adds a contact sheet of every slide, to choose by eye.)
 */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import i18n from '@/i18n';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES, photoCategoriesFor } from '@/features/specialties/catalog';
import { loadRecipe } from '@/features/sample/recipes';
import { buildSampleCase, linkSamplePhotos, chartOf, plannedOf, type MadePhoto } from '@/features/sample/build';
import { artInputOfRecipe } from '@/features/sample/artInput';
import { drawing } from '@/features/sample/art';
import { rasterize } from '@/features/sample/art/render';
import type { Lang } from '@/features/specialties/widgets/schema';
import { justifyKey, type PhotoRecord } from '@/domain/types';
import { buildLivePreviewContext } from '@/features/export/context';
import { buildPreviewDeck } from '@/features/export/preview/buildPreview';
import { SLIDE_H, SLIDE_W, renderSlideSvg } from '@/features/export/preview/renderSvg';
import { getMeasure } from '@/features/export/preview/measure';
import { buildInteractiveHtml } from '@/features/export/html';
import { buildPatientPage } from '@/features/patientPage/build';
import { deriveJourney } from '@/features/cases/journey';
import { blobToDataUrl } from '@/features/photos/service';
import { presetAr } from '@/features/export/labels';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';

/** A fixed moment, so every run of the tool writes the same pictures (the steps are dated back from it). */
const NOW = Date.UTC(2026, 9, 14, 9, 0, 0);

const q = new URLSearchParams(location.search);
const SP = q.get('sp') ?? 'ortho';
const LANG: Lang = q.get('lang') === 'ar' ? 'ar' : 'en';

const DOCTOR = { en: 'Dr. Sample', ar: 'د. عيّنة' };
const CLINIC = { en: 'Sample Dental Clinic', ar: 'عيادة العيّنة للأسنان' };

async function dataUrlOfSvgJpeg(svg: { svg: string; w: number; h: number }, maxWidth: number) {
  const blob = await rasterize(svg, { maxWidth, type: 'image/jpeg', quality: 0.82 });
  return { blob, dataUrl: await blobToDataUrl(blob) };
}

function paint(host: HTMLElement, node: React.ReactElement) {
  const root = createRoot(host);
  flushSync(() => root.render(node));
}

async function make() {
  await i18n.changeLanguage(LANG);
  document.documentElement.lang = LANG;
  document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  await document.fonts.ready;
  const recipe = await loadRecipe(SP);
  if (!recipe) throw new Error(`no sample for ${SP}`);
  const sp = BUILT_IN_SPECIALTIES[SP]!;

  let c = await buildSampleCase(recipe, {
    lang: LANG,
    now: NOW,
    doctor: DOCTOR[LANG],
    output: { ...DEFAULT_OUTPUT, lang: LANG, formats: ['pptx', 'pdf', 'html'] },
    untitled: (n) => i18n.t('journey.untitled', { n, lng: LANG }),
  });
  c.output = { ...c.output, motion: 'none' as never };

  // The pictures: the recipe's drawings, as photos of this case.
  const cats = photoCategoriesFor(sp);
  const photos: PhotoRecord[] = [];
  const made: MadePhoto[] = [];
  const thumbs = new Map<string, string>();
  const full = new Map<string, string>();
  let order = 0;
  for (const spec of recipe.photos) {
    const d = drawing(spec.kind, spec.phase, artInputOfRecipe(recipe, spec), LANG);
    const big = await dataUrlOfSvgJpeg(d, 900);
    const id = `p${order}${SP}`;
    const rec: PhotoRecord = {
      id,
      caseId: c.id,
      name: spec.name,
      category: spec.cat,
      order: order++,
      cover: !!spec.cover,
      w: d.w,
      h: d.h,
      blob: big.blob,
      thumb: big.blob,
      mime: 'image/jpeg',
      createdAt: NOW,
    };
    photos.push(rec);
    made.push({ spec, photo: { id, category: spec.cat } });
    thumbs.set(id, big.dataUrl);
    full.set(id, big.dataUrl);
  }
  c = linkSamplePhotos(c, made);

  const ctx = buildLivePreviewContext(c, sp, photos, { thumbs, brand: { doctor: DOCTOR[LANG], clinic: CLINIC[LANG], logoDataUrl: null, palette: null } });

  // The deck: a slide and a page of the PDF (the same drawing the PDF replays), painted as the app's preview paints them.
  const deck = buildPreviewDeck(ctx);
  const sections = deck.sections.filter((s) => !s.entry.hidden && s.slides.length);
  const kinds = sections.map((s) => `${s.entry.kind}:${s.entry.ref ?? ''}`);
  const pick = (kind: string, nth = 0) => sections.filter((s) => s.entry.kind === kind)[nth]?.slides[0];
  const slide = pick('cover') ?? sections[0]!.slides[0]!;
  // The PDF page: the planning chart when the case has one (a clear picture of the plan), else a page of pictures of the result, else the plan page, else the steps.
  const chartPage = sections.find((s) => s.entry.kind === 'widget' && s.entry.ref === 'teethPlan')?.slides[0];
  const resultPage = sections.find((s) => s.entry.kind === 'record' && (s.entry.ref === 'final' || s.entry.ref === 'during'))?.slides[0];
  const page = chartPage ?? resultPage ?? pick('plan') ?? pick('steps') ?? pick('problem') ?? sections[Math.min(2, sections.length - 1)]!.slides[0]!;
  const measure = getMeasure();
  if (q.get('sheet')) {
    const sheet = document.createElement('div');
    sheet.id = 'sheet';
    sheet.style.cssText = 'display:grid;grid-template-columns:repeat(5,300px);gap:8px;padding:8px;background:#999';
    document.body.prepend(sheet);
    for (const sec of sections) for (const sl of sec.slides) {
      const cell = document.createElement('div');
      cell.style.cssText = 'width:300px;height:169px;background:#fff;position:relative';
      const tag = document.createElement('div');
      tag.textContent = `${sec.entry.kind}:${sec.entry.ref ?? ''}`;
      tag.style.cssText = 'position:absolute;left:0;top:0;z-index:2;background:#000;color:#fff;font:11px sans-serif;padding:1px 4px';
      const box = document.createElement('div');
      box.style.cssText = 'width:300px;height:169px';
      cell.append(tag, box);
      sheet.append(cell);
      paint(box, renderSlideSvg(sl, { measure, label: '' }));
    }
  }
  paint(document.getElementById('slide')!, renderSlideSvg(slide, { measure, label: '' }));
  paint(document.getElementById('pdf')!, renderSlideSvg(page, { measure, label: '' }));

  // The web page.
  const htmlCtx = { ...ctx, photos: ctx.photos.map((p) => ({ ...p, dataUrl: full.get(p.id) ?? '' })) };
  htmlCtx.stepBucket = htmlCtx.stepBucket.map((p) => ({ ...p, dataUrl: full.get(p.id) ?? '' }));
  const web = await buildInteractiveHtml({ ...htmlCtx, assets: { cap: `${location.origin}/brand/wordmark-color.png`, capCard: `${location.origin}/brand/wordmark-color-dark.png` } });
  (document.getElementById('web') as HTMLIFrameElement).srcdoc = web;

  // The patient's progress page.
  const photoIds = [...new Set([...c.beforeIds, ...c.afterIds, ...photos.filter((p) => p.cover).map((p) => p.id)])];
  const patient = await buildPatientPage(c, sp, {
    photos,
    photoIds,
    showName: true,
    say: { en: {}, ar: {} },
    brand: { clinic: CLINIC[LANG], doctor: DOCTOR[LANG], logo: null, whatsapp: null, madeWith: false },
    origin: location.origin,
    wording: null,
    today: '2026-10-14',
  });
  const pf = document.getElementById('patient') as HTMLIFrameElement;
  pf.srcdoc = patient.html;

  // What the film's own scenes draw (words, chart, plan, steps).
  const chart = recipe.teeth ? chartOf(c) : null;
  const tree = treeFor(c);
  const findings: Record<string, string[]> = {};
  if (chart) for (const [fdi, t] of Object.entries(chart.teeth)) if (t.status?.length) findings[fdi] = [...t.status];
  const planned: Record<string, string[]> = {};
  for (const p of plannedOf(c)) for (const fdi of p.teeth) (planned[fdi] ??= []).push(p.item);
  void tree;
  const view = deriveJourney(c, sp);
  const steps = view.stages.flatMap((st) => st.steps.map((s) => ({ name: s.text, stage: st.title ?? '', state: s.status })));
  const problem = sp.problem
    .map((col, i) => ({ label: presetAr(col.label, LANG), chips: ((c.problem?.[String(col.slot ?? i)] ?? []) as Array<{ text: string }>).map((t) => t.text) }))
    .filter((p) => p.chips.length);
  // each plan line with the reason the dentist gave for it (the problem it answers), the same words the deck's rationale slide prints
  const plan = c.plan
    .filter((r) => r.values.length)
    .map((r) => ({ label: presetAr(r.label, LANG), values: r.values, why: r.values.map((v) => c.justify[justifyKey(r.label.trim(), v.trim())]).find(Boolean) ?? '' }));
  const order2 = photos.map((p) => ({ id: p.id, name: p.name, cat: p.category, label: presetAr(cats.find((x) => x.id === p.category)?.label ?? p.category, LANG), cover: p.cover, kind: recipe.photos[Number(p.order)]!.kind, role: recipe.photos[Number(p.order)]!.role ?? null }));
  const jpegs: Record<string, string> = {};
  for (const p of photos) jpegs[p.id] = full.get(p.id)!;
  return {
    specialty: SP,
    lang: LANG,
    specialtyName: LANG === 'ar' ? sp.nameAr : sp.name,
    caseType: c.casetype,
    patient: { name: c.patient.name, age: c.patient.age, cc: c.patient.cc },
    dentition: recipe.teeth?.dentition ?? 'permanent',
    findings,
    planned,
    keyFindings: c.findings.filter((f) => f.text).map((f) => ({ text: f.text, flag: !!f.flag })),
    problem,
    plan,
    steps,
    photos: order2,
    kinds,
    jpegs,
    slideAspect: SLIDE_W / SLIDE_H,
    htmlBytes: web.length,
    patientBytes: patient.bytes,
  };
}

declare global {
  interface Window {
    __film?: { make: () => ReturnType<typeof make> };
  }
}
window.__film = { make };
