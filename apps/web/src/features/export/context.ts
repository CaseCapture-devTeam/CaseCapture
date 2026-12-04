import type { CaseRecord, PhotoPhase, PhotoRecord, Tag } from '@/domain/types';
import { phasePair } from '@/features/photos/phase/pairs';
import { photoCategoriesFor, type PhotoCategory, type Specialty } from '@/features/specialties/catalog';
import type { DeckDesign, DeckTheme, WebStyle } from './styles';
import { resolveLook, type Look } from './looks/exportStyles';
import { paletteForLogo, type BrandPalette } from './looks/brandPalette';
import { blobToDataUrl } from '@/features/photos/service';
import { shrinkImage } from '@/features/photos/shrink';
import { formatAge, formatDoctor } from '@/lib/text';
import { slotKey } from '@/features/templates/identity';
import { readProtoCalm } from '@/app/diagnoseProto';
import { deriveJourney, isGrouped, type JourneyView, type StageState, type StepView } from '@/features/cases/journey';
import { deckLabels, presetAr, type DeckLabels } from './labels';
import { widgetImagesPng, widgetImagesSync, type WidgetImage } from '@/features/specialties/widgets/images';
import { ensureCaseTools } from '@/features/specialties/widgets/registry';
import type { MadeWith } from './madeWith';
import { teamCredit, type CreditMember, type CreditRow } from '@/features/team/credit';
import { localizeCase } from '@/features/cases/appWords';
import { diagnosisPoints } from '@/features/cases/diagnosisPoints';
import { chipKey } from '@/lib/chipAlias';
import { hasPointPhotos } from '@/features/cases/pointPhotos';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { teethListText } from '@/features/specialties/widgets/teeth/toothGroups';
import { toothText } from '@/features/specialties/widgets/teeth/numbering';
import { stepForTexts } from './stepFor';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

/** The case as the export engines get it: without the patient's phone number (it is only for the chat with the patient, never for a file). */
const forFiles = (c: CaseRecord): CaseRecord => {
  if (c.patient.phone === undefined) return c;
  const { phone: _phone, ...patient } = c.patient;
  return { ...c, patient };
};

/**
 * The case as the deck prints it: the names the app wrote (steps, plan lines, findings of the charts) in the deck's language, whatever language the app was in when they
 * were written. A copy; the saved case is never changed. See `features/cases/appWords.ts`.
 */
const inDeckLanguage = (c: CaseRecord): CaseRecord => localizeCase(c, treeFor(c), c.output.lang === 'ar' ? 'ar' : 'en');

export interface DeckPhoto {
  id: string;
  name: string;
  category: string;
  cover: boolean;
  w: number;
  h: number;
  dataUrl: string;
  /** Start, during or final records (the photo phases), when the photo has been placed. */
  phase?: PhotoPhase;
}

export interface Branding {
  doctor: string;
  clinic: string;
  logoDataUrl: string | null;
  /** Colours read from the logo (only needed by the clinic-brand style; read on demand when missing). */
  palette?: BrandPalette | null;
}

/**
 * One treatment phase as the exports print it. `label` and `items` are what every consumer has always read; the rest is the treatment journey
 * (see `features/cases/journey.ts`): where the stage stands, who is responsible, and the status and date of each step (`steps` runs parallel to
 * `items`). For a case whose journey has not started every step is "planned" and the rest is neutral.
 */
export interface PhaseView {
  label: string;
  items: Tag[];
  /** `p:<slot>` for a phase of the specialty, `x:<id>` for a stage added from another specialty. */
  id: string;
  kind: 'phase' | 'added';
  state: StageState;
  /** The person responsible, as typed; null = the dentist themself. */
  owner: string | null;
  /** Steps settled (done or skipped) and all steps. */
  done: number;
  total: number;
  skipped: number;
  steps: StepView[];
  /**
   * Only on the ONE list a never-grouped case prints (the new design's flat steps): for each step of `steps`, the stage it really belongs to and its place in that stage,
   * so a page with edit buttons ticks the right step of the right stage (`id` is only the first stage's).
   */
  origin?: Array<{ stage: string; index: number }>;
  /**
   * Only when the dentist switched "Show what each step is for" on: what to print after each step that is for a problem, by the step's key ("for Upper crowding", "for the whole treatment").
   * A step with no entry is for nothing known. Missing = print nothing (every case without the switch has exactly the phases it always had).
   */
  forText?: Record<string, string>;
}

/**
 * One finding of the diagnosis that has at least one photo in the export ("Findings in pictures"): the words the diagnosis writes it in (the deck's
 * language), the teeth as the deck numbers them, and its photos that really are in the file, in the order they were linked.
 * Nothing here is the patient's name.
 */
export interface FindingView {
  /** The point key (see `features/cases/pointPhotos.ts`). */
  key: string;
  text: string;
  /** The teeth in the case's numbering, or the name of their group ("Upper arch"); '' when the finding is about no tooth, or its words already say them. */
  teeth: string;
  /** A key finding: listed first. */
  isKey: boolean;
  /** Its photos that are in the file; `tooth` = the tooth the photo shows (as the deck numbers it) when the dentist said which. */
  photos: { id: string; tooth?: string }[];
}

/** Everything the export engines need, resolved once — no globals, no DOM. */
export interface DeckContext {
  c: CaseRecord;
  sp: Specialty;
  cats: PhotoCategory[];
  photos: DeckPhoto[];
  C: DeckTheme;
  D: DeckDesign;
  /** The look flags of the chosen export style (dark, journal, patient...), and the web page style it resolved to. */
  look: Look;
  web: WebStyle;
  L: DeckLabels;
  doctor: string;
  ageStr: string;
  brand: Branding;
  /** Two-tone CaseCapture wordmark PNGs (data URLs): `cap` for light backgrounds, `capCard` for dark ones. */
  assets: { cap: string; capCard: string };
  watermark: string | null;
  /** The small "Made with CaseCapture" sign-up line every file carries unless a paid plan switched it off. null in the on-screen previews. */
  madeWith: MadeWith | null;
  /** The problem-list columns with the PROBLEMS only (a chip that is a finding, not a problem, is in `noted`). */
  problemCols: { name: string; items: Tag[] }[];
  /**
   * The chips of the problem list that are findings (a straight profile, a normal reading), in column order, each once: the files print them as a quiet "Findings" block after the problem
   * list. Missing = none (a case whose chips are all problems has exactly the context it always had).
   */
  noted?: Tag[];
  /**
   * The treatment phases in print order. A case whose journey has not started (or when the owner switched the journey off) gets exactly the
   * specialty's named phases, as it always did; a started journey brings its own order, the stages added from other specialties and the
   * phases the template has since lost.
   */
  phases: PhaseView[];
  /**
   * The photos of the "Treatment-step photos" category that no printed step has claimed: what is left of the case-wide bucket. They get
   * their own gallery; the photos a step holds are printed with the step (`PhaseView.steps[].photos`).
   */
  stepBucket: DeckPhoto[];
  /**
   * The findings of the diagnosis that have a photo in the file, key findings first, then in diagnosis order. Missing or empty = the case links no photo
   * to a finding: no "Findings in pictures" part, and the "Diagnosis photos" bucket is one plain gallery (see `galleryPhotos`).
   */
  findings?: FindingView[];
  /**
   * The treatment journey, derived with the resolved specialty. With the journey switched off for everybody it is the "nothing marked yet"
   * journey (`started` is false), so no exporter shows it.
   */
  journey: JourneyView;
  /**
   * The "Treatment team" credit: one row per dentist of a SHARED case (the lead first, viewers last; see `features/team/credit.ts`). Empty / missing = the case
   * is not shared or has no colleague, so no file carries the credit.
   */
  team?: CreditRow[];
  /**
   * Pictures of clinical widgets (the tooth chart), by widget id, made ahead of time so the deck builders stay synchronous:
   * PNG data URLs in the real export, SVG data URLs in the live preview. Missing = the widget's slide is table-only.
   */
  widgetImages?: Record<string, WidgetImage>;
}

const assetCache = new Map<string, string>();
async function assetDataUrl(path: string): Promise<string> {
  const hit = assetCache.get(path);
  if (hit) return hit;
  try {
    const blob = await (await fetch(path)).blob();
    const url = await blobToDataUrl(blob);
    assetCache.set(path, url);
    return url;
  } catch {
    return '';
  }
}

export async function buildContext(
  saved: CaseRecord,
  sp: Specialty,
  photos: PhotoRecord[],
  opts: {
    brand?: Partial<Branding>;
    watermark?: string | null;
    madeWith?: MadeWith | null;
    /** Is the treatment journey switched on (the owner's global switch)? Default true. */
    journey?: boolean;
    /** Make every picture at most this many pixels on its longest side before it is turned into text (the shared web page: 1024). Default: pictures are used as they are. */
    photoMax?: number;
    /** JPEG quality (0..1) of the pictures made smaller by `photoMax`. Default 0.72. */
    photoQuality?: number;
    /** The people of a shared case (the lead and the colleagues), for the "Treatment team" credit. null / missing = no credit. */
    team?: readonly CreditMember[] | null;
    /** The pictures as an earlier context of the SAME photos made them (its `photos`): used as they are, nothing is shrunk or turned into text again. The second language of a page that exists in both (share/build.ts). */
    deckPhotos?: DeckPhoto[];
  } = {},
): Promise<DeckContext> {
  const c = inDeckLanguage(saved);
  const cats = photoCategoriesFor(sp).map((x) => ({ ...x, label: presetAr(x.label, c.output.lang) }));
  const valid = new Set(cats.map((x) => x.id));
  // Pictures are turned into base64 text ONE AT A TIME (a case can hold dozens of multi-megabyte photos; doing them all at once is what
  // makes a phone run out of memory), and a photo in "Don't use" is skipped unless something names it: it is the cover strip's photo,
  // the hero, or part of the before / after pair. No export engine reads any other photo of that category.
  const named = new Set<string>([...(c.heroId ? [c.heroId] : []), ...c.beforeIds, ...c.afterIds]);
  const deckPhotos: DeckPhoto[] = opts.deckPhotos ? [...opts.deckPhotos] : [];
  for (const p of opts.deckPhotos ? [] : photos.slice().sort((a, b) => a.order - b.order)) {
    const category = valid.has(p.category) ? p.category : 'unused';
    if (category === 'unused' && !p.cover && !named.has(p.id)) continue;
    const small = opts.photoMax ? await shrinkImage(p.blob, opts.photoMax, opts.photoQuality ?? 0.72) : null;
    deckPhotos.push({ id: p.id, name: p.name, category, cover: p.cover, w: small?.w ?? p.w, h: small?.h ?? p.h, dataUrl: await blobToDataUrl(small?.blob ?? p.blob), ...(p.phase ? { phase: p.phase } : {}) });
  }
  const [cap, capCard] = await Promise.all([assetDataUrl('/brand/wordmark-color.png'), assetDataUrl('/brand/wordmark-color-dark.png')]);
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '', c.output.lang);
  await ensureCaseTools(c, sp.widgets); // the clinical tools of this case, before anything reads their tables or pictures
  const widgetImages = await widgetImagesPng(c, sp);
  const logo = opts.brand?.logoDataUrl ?? null;
  const palette = c.output.style === 'brand' ? (opts.brand?.palette !== undefined ? opts.brand.palette : await paletteForLogo(logo)) : null;
  const rl = resolveLook(c.output, { palette });
  const L = deckLabels(c.output.lang);
  const journey = journeyFor(c, sp, L, opts.journey !== false, deckPhotos);
  const phases = phasesFor(c, sp, journey, opts.journey !== false ? stepForTexts(c, sp, journey, L) : undefined);
  return {
    c: forFiles(c),
    sp,
    cats,
    photos: deckPhotos,
    C: rl.C,
    D: rl.D,
    look: rl.look,
    web: rl.web,
    L,
    doctor,
    ageStr: formatAge(c.patient.age, c.output.lang),
    brand: { doctor, clinic: opts.brand?.clinic ?? '', logoDataUrl: logo, palette },
    assets: { cap, capCard },
    widgetImages,
    watermark: opts.watermark ?? null,
    madeWith: opts.madeWith ?? null,
    ...problemFields(c, sp),
    phases,
    stepBucket: stepBucketOf(phases, deckPhotos),
    ...findingsField(c, sp, deckPhotos),
    journey,
    team: creditFor(opts.team, phases, c.output.lang),
  };
}

/**
 * The problem list for the files: the columns with the problems only, and the chips that are findings apart (`noted`). A chip is a finding by the dentist's flip, else by the app's
 * guess (see cycle/pointKind.ts). Nothing at all is separated for a case with no finding, so its files are what they always were.
 */
function problemFields(c: CaseRecord, sp: Specialty): { problemCols: DeckContext['problemCols']; noted?: Tag[] } {
  const named = sp.problem.map((col, i) => ({ name: col.label, items: c.problem?.[slotKey(col, i)] ?? [] })).filter((x) => x.name);
  const lang = c.output.lang === 'ar' ? 'ar' : 'en';
  // the kind of each chip's words; the same words said by a problem point and a finding point are a problem
  const kinds = new Map<string, 'finding' | 'problem'>();
  for (const p of diagnosisPoints(c, sp, treeFor(c), lang)) if (p.kind === 'problem' || !kinds.has(chipKey(p.text))) kinds.set(chipKey(p.text), p.kind);
  const finding = new Set([...kinds].filter(([, kind]) => kind === 'finding').map(([k]) => k));
  if (!finding.size) return { problemCols: named };
  const noted: Tag[] = [];
  const seen = new Set<string>();
  const problemCols = named.map((col) => ({
    name: col.name,
    items: col.items.filter((t) => {
      const k = chipKey(t.text);
      if (!finding.has(k)) return true;
      if (!seen.has(k)) {
        seen.add(k);
        noted.push(t);
      }
      return false;
    }),
  }));
  return { problemCols, ...(noted.length ? { noted } : {}) };
}

/** The credit rows of a shared case: the roster's people with the titles of the stages the deck prints. No roster = no rows. */
function creditFor(team: readonly CreditMember[] | null | undefined, phases: readonly PhaseView[], lang: 'en' | 'ar'): CreditRow[] {
  return team?.length ? teamCredit(team, phases.map((p) => ({ id: p.id, title: p.label })), lang) : [];
}

/**
 * The journey of a case for the exports. Switched off, it is derived from the case WITHOUT its journey: nothing marked, no added stage, so
 * `started` is false and every exporter behaves as it did before the journey existed.
 */
function journeyFor(c: CaseRecord, sp: Specialty, L: Pick<DeckLabels, 'stage'>, on: boolean, photos?: readonly Pick<DeckPhoto, 'id' | 'category'>[]): JourneyView {
  // A step shows only photos that are in the file: a deleted one, or one in "Don't use", is skipped.
  const photoIds = photos ? new Set(photos.filter((p) => p.category !== 'unused').map((p) => p.id)) : undefined;
  return deriveJourney(on || !c.journey ? c : { ...c, journey: undefined }, sp, { untitled: (n) => `${L.stage} ${n}`, photoIds });
}

/** The "Treatment-step photos" no printed step holds, in gallery order (nothing is dropped: a photo whose step is gone is still shown). */
function stepBucketOf(phases: readonly PhaseView[], photos: readonly DeckPhoto[]): DeckPhoto[] {
  const claimed = new Set(phases.flatMap((p) => p.steps.flatMap((s) => s.photos.map((x) => x.id))));
  return photos.filter((p) => p.category === 'steps' && !claimed.has(p.id));
}

/**
 * The diagnosis findings that have a photo in the file, for "Findings in pictures": key findings first, then in diagnosis order (the order of
 * `diagnosisPoints`). Only photos that are in the file count (a deleted photo, one in "Don't use", or one a category lost is not). The words are the
 * diagnosis's own, in the deck's language; the teeth are numbered in the system of the case's tooth chart (FDI when it has none), a group by its name.
 * A case that links no photo to a finding gets `[]` without the diagnosis being worked out at all.
 */
function findingsFor(c: CaseRecord, sp: Specialty, photos: readonly Pick<DeckPhoto, 'id' | 'category'>[]): FindingView[] {
  if (!hasPointPhotos(c)) return [];
  const lang = c.output.lang === 'ar' ? 'ar' : 'en';
  const tree = treeFor(c);
  const photoIds = new Set(photos.filter((p) => p.category !== 'unused').map((p) => p.id));
  const { system, dentition } = planChartContext(c.widgets, parseToothPlan(c.widgets?.teethPlan, tree), defaultSystem(), c.specialty === 'pedo' ? 'mixed' : 'permanent', tree);
  const points = diagnosisPoints(c, sp, tree, lang, { photoIds }).filter((p) => p.photos.length > 0);
  const view = points.map((p): FindingView => {
    const line = p.teeth.length ? teethListText(p.teeth, { system, dentition, lang }) : '';
    return {
      key: p.key,
      text: p.text,
      teeth: line && !p.text.toLowerCase().includes(line.toLowerCase()) ? line : '',
      isKey: p.isKey,
      photos: p.photos.map((x) => ({ id: x.id, ...(x.t ? { tooth: toothText(x.t, system) } : {}) })),
    };
  });
  return [...view.filter((f) => f.isKey), ...view.filter((f) => !f.isKey)];
}

/** `{ findings }` when the case has findings with photos in the file, else nothing at all (the context of a case without such photos is exactly what it was). */
function findingsField(c: CaseRecord, sp: Specialty, photos: readonly Pick<DeckPhoto, 'id' | 'category'>[]): { findings?: FindingView[] } {
  const findings = findingsFor(c, sp, photos);
  return findings.length ? { findings } : {};
}

/**
 * The photos of the "Diagnosis photos" bucket that no printed finding holds: what is left of it after "Findings in pictures" took its photos. A photo that
 * is linked to a finding is shown with the finding (it is not shown twice); a photo whose link was taken off (or whose finding is gone) stays a gallery
 * picture, so nothing is ever dropped. A context that knows no findings gives the whole bucket.
 */
export function diagnosisBucketOf(ctx: Pick<DeckContext, 'photos' | 'findings'>): DeckPhoto[] {
  const linked = new Set((ctx.findings ?? []).flatMap((f) => f.photos.map((x) => x.id)));
  return ctx.photos.filter((p) => p.category === 'diagnosis' && !linked.has(p.id));
}

/**
 * The photos a category's gallery slide / web section shows: the photos of the category, except that the "Diagnosis photos" bucket shows only what no
 * finding holds (`diagnosisBucketOf`). A photo of ANOTHER category that is linked to a finding stays in its own gallery too.
 */
export const galleryPhotos = (ctx: Pick<DeckContext, 'photos' | 'findings'>, catId: string): DeckPhoto[] =>
  catId === 'diagnosis' ? diagnosisBucketOf(ctx) : ctx.photos.filter((p) => p.category === catId);

/**
 * The phases the exports print, from the one journey view. Not started: exactly the specialty's named phases with the chips of each slot,
 * as before (the stage figures are read from the matching stage). Started: the journey's stages in their order, so stages added from other
 * specialties and phases the template lost are included. One helper for the real and the preview context.
 */
export function phasesFor(c: CaseRecord, sp: Specialty, journey: JourneyView, forText?: ReadonlyMap<string, string>): PhaseView[] {
  const forOf = (s: JourneyView['stages'][number]): Pick<PhaseView, 'forText'> => {
    const mine = forText ? Object.fromEntries(s.steps.flatMap((x) => (forText.has(`${s.id}|${x.key}`) ? [[x.key, forText.get(`${s.id}|${x.key}`)!]] : []))) : {};
    return Object.keys(mine).length ? { forText: mine } : {};
  };
  const view = (s: JourneyView['stages'][number]): PhaseView => ({
    ...forOf(s),
    label: s.title,
    items: s.steps.map((x) => ({ text: x.text, hl: x.hl })),
    id: s.id,
    kind: s.kind,
    state: s.state,
    owner: s.owner,
    done: s.done,
    total: s.total,
    skipped: s.skipped,
    steps: s.steps,
  });
  // PROTOTYPE (flat steps): a case the dentist never grouped prints its steps as ONE list with no stage heading (a blank label: the slide's own title says what they are)
  if (readProtoCalm() && !isGrouped(journey)) {
    const own = journey.stages.filter((s) => s.steps.length > 0);
    if (own.length) {
      const merged = own.map(view);
      const steps = own.flatMap((s) => s.steps);
      const doneAll = steps.length > 0 && steps.every((x) => x.status !== 'planned');
      return [
        {
          label: '​',
          items: merged.flatMap((p) => p.items),
          id: merged[0]!.id,
          kind: 'phase',
          state: doneAll ? 'done' : 'current',
          owner: null,
          done: merged.reduce((n, p) => n + p.done, 0),
          total: merged.reduce((n, p) => n + p.total, 0),
          skipped: merged.reduce((n, p) => n + p.skipped, 0),
          steps,
          origin: own.flatMap((s) => s.steps.map((_, index) => ({ stage: s.id, index }))),
          ...(merged.some((p) => p.forText) ? { forText: Object.assign({}, ...merged.map((p) => p.forText ?? {})) } : {}),
        },
      ];
    }
  }
  if (journey.started) return journey.stages.filter((s) => s.title).map(view);
  const byId = new Map(journey.stages.map((s) => [s.id, s]));
  return sp.steps
    .map((col, i) => {
      const slot = slotKey(col, i);
      const items = c.steps[slot] ?? [];
      const stage = byId.get(`p:${slot}`);
      const base: PhaseView = stage
        ? view(stage)
        : { label: col.label, items, id: `p:${slot}`, kind: 'phase', state: 'todo', owner: null, done: 0, total: items.length, skipped: 0, steps: [] };
      // the label and the chips stay exactly what the specialty and the case hold, except a name the dentist gave the stage in this case
      return { ...base, label: stage?.renamed ? stage.title : col.label, items };
    })
    .filter((x) => x.label);
}

export const catPhotos = (ctx: DeckContext, catId: string) => ctx.photos.filter((p) => p.category === catId);

/** Where the two-tone CaseCapture wordmark lives (the real export reads the same files). */
const WORDMARK_URL = '/brand/wordmark-color.png';
const WORDMARK_DARK_URL = '/brand/wordmark-color-dark.png';

/**
 * Preview context with real pictures, for the on-screen slide preview: like {@link buildContext} but synchronous,
 * photos carry the URL of their 480px thumbnail (an object URL the caller owns and revokes) instead of base64 data,
 * and the wordmark is referenced by its public path. Branding and watermark are passed exactly as the real export
 * passes them. Never hand this context to the actual export engines.
 */
export function buildLivePreviewContext(
  c: CaseRecord,
  sp: Specialty,
  photos: PhotoRecord[],
  opts: { thumbs: ReadonlyMap<string, string>; brand?: Partial<Branding>; watermark?: string | null; journey?: boolean; team?: readonly CreditMember[] | null },
): DeckContext {
  const palette = c.output.style === 'brand' ? (opts.brand?.palette ?? null) : null;
  const base = buildPreviewContext(c, sp, photos, { palette, journey: opts.journey, team: opts.team });
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '', c.output.lang);
  const photosWithThumbs = base.photos.map((p) => ({ ...p, dataUrl: opts.thumbs.get(p.id) ?? '' }));
  return {
    ...base,
    photos: photosWithThumbs,
    // The loose step photos are copies of the base photos, made before the thumbnails were put in: work them out again from the photos that carry them,
    // or the gallery slide of the preview draws empty frames.
    stepBucket: stepBucketOf(base.phases, photosWithThumbs),
    doctor,
    brand: { doctor, clinic: opts.brand?.clinic ?? '', logoDataUrl: opts.brand?.logoDataUrl ?? null, palette },
    assets: { cap: WORDMARK_URL, capCard: WORDMARK_DARK_URL },
    widgetImages: widgetImagesSync(c, sp),
    watermark: opts.watermark ?? null,
    madeWith: null,
  };
}

/**
 * Cheap, synchronous stand-in for {@link buildContext} used by the review screen: same shape, but photo
 * data URLs are left empty (no blob→base64 conversion) so the slide list can be rebuilt instantly while
 * the dentist reorders/toggles slides. Never pass this context to the actual export engines.
 */
export function buildPreviewContext(saved: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: { palette?: BrandPalette | null; journey?: boolean; team?: readonly CreditMember[] | null } = {}): DeckContext {
  const c = inDeckLanguage(saved);
  const cats = photoCategoriesFor(sp).map((x) => ({ ...x, label: presetAr(x.label, c.output.lang) }));
  const valid = new Set(cats.map((x) => x.id));
  const deckPhotos: DeckPhoto[] = photos
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: valid.has(p.category) ? p.category : 'unused',
      cover: p.cover,
      w: p.w,
      h: p.h,
      dataUrl: '',
      ...(p.phase ? { phase: p.phase } : {}),
    }));
  const doctor = formatDoctor(c.doctor, c.output.lang);
  const rl = resolveLook(c.output, { palette: opts.palette });
  const L = deckLabels(c.output.lang);
  const journey = journeyFor(c, sp, L, opts.journey !== false, deckPhotos);
  const phases = phasesFor(c, sp, journey, opts.journey !== false ? stepForTexts(c, sp, journey, L) : undefined);
  return {
    c: forFiles(c),
    sp,
    cats,
    photos: deckPhotos,
    C: rl.C,
    D: rl.D,
    look: rl.look,
    web: rl.web,
    L,
    doctor,
    ageStr: formatAge(c.patient.age, c.output.lang),
    brand: { doctor, clinic: '', logoDataUrl: null, palette: opts.palette ?? null },
    assets: { cap: '', capCard: '' },
    watermark: null,
    madeWith: null,
    ...problemFields(c, sp),
    phases,
    stepBucket: stepBucketOf(phases, deckPhotos),
    ...findingsField(c, sp, deckPhotos),
    journey,
    team: creditFor(opts.team, phases, c.output.lang),
  };
}

/**
 * The pictures for the before / after of a case: the ones the dentist picked on the photos step (confirmed pairs are exactly that), else the start-records photo of the lead view and the final
 * photo of the same view (photos that have been placed in a phase), else the first face (or intra-oral,
 * or during-treatment) photo as "before" and the first final-result photo as "after". Shared by the web page, the patient-friendly
 * deck and the story pictures, so all three show the same pair.
 */
export function beforeAfterPhotos(ctx: DeckContext): { before: DeckPhoto[]; after: DeckPhoto[] } {
  const { c, cats } = ctx;
  const byId = (id: string) => ctx.photos.find((p) => p.id === id);
  const pick = (ids: string[]) => ids.map(byId).filter((p): p is DeckPhoto => !!p);
  const dCat = cats.find((x) => x.kind === 'during');
  const fCat = cats.find((x) => x.kind === 'final');
  const faceP = cats.filter((x) => x.kind === 'face').flatMap((x) => catPhotos(ctx, x.id));
  const intraP = cats.filter((x) => x.kind === 'intra').flatMap((x) => catPhotos(ctx, x.id));
  const beforeSel = pick(c.beforeIds);
  const afterSel = pick(c.afterIds);
  const phased = phasePair(ctx.photos.map((p, i) => ({ ...p, order: i, composite: undefined })), cats, beforeSel[0]?.category);
  const phasedPhoto = (id: string | undefined) => (id ? byId(id) : undefined);
  const autoBefore = phasedPhoto(phased.before?.id) || faceP[0] || intraP[0] || (dCat ? catPhotos(ctx, dCat.id)[0] : undefined);
  const autoAfter = phasedPhoto(phased.after?.id) || (fCat ? catPhotos(ctx, fCat.id)[0] : undefined);
  return {
    before: beforeSel.length ? beforeSel : autoBefore ? [autoBefore] : [],
    after: afterSel.length ? afterSel : autoAfter ? [autoAfter] : [],
  };
}
