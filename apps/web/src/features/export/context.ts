import type { CaseRecord, PhotoRecord, Tag } from '@/domain/types';
import { photoCategoriesFor, type PhotoCategory, type Specialty } from '@/features/specialties/catalog';
import type { DeckDesign, DeckTheme, WebStyle } from './styles';
import { resolveLook, type Look } from './looks/exportStyles';
import { paletteForLogo, type BrandPalette } from './looks/brandPalette';
import { blobToDataUrl } from '@/features/photos/service';
import { shrinkImage } from '@/features/photos/shrink';
import { formatAge, formatDoctor } from '@/lib/text';
import { slotKey } from '@/features/templates/identity';
import { deckLabels, presetAr, type DeckLabels } from './labels';
import { widgetImagesPng, widgetImagesSync, type WidgetImage } from '@/features/specialties/widgets/images';
import { ensureCaseTools } from '@/features/specialties/widgets/registry';
import type { MadeWith } from './madeWith';

export interface DeckPhoto {
  id: string;
  name: string;
  category: string;
  cover: boolean;
  w: number;
  h: number;
  dataUrl: string;
}

export interface Branding {
  doctor: string;
  clinic: string;
  logoDataUrl: string | null;
  /** Colours read from the logo (only needed by the clinic-brand style; read on demand when missing). */
  palette?: BrandPalette | null;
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
  problemCols: { name: string; items: Tag[] }[];
  phases: { label: string; items: Tag[] }[];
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
  c: CaseRecord,
  sp: Specialty,
  photos: PhotoRecord[],
  opts: {
    brand?: Partial<Branding>;
    watermark?: string | null;
    madeWith?: MadeWith | null;
    /** Make every picture at most this many pixels on its longest side before it is turned into text (the shared web page: 1024). Default: pictures are used as they are. */
    photoMax?: number;
    /** JPEG quality (0..1) of the pictures made smaller by `photoMax`. Default 0.72. */
    photoQuality?: number;
  } = {},
): Promise<DeckContext> {
  const cats = photoCategoriesFor(sp).map((x) => ({ ...x, label: presetAr(x.label, c.output.lang) }));
  const valid = new Set(cats.map((x) => x.id));
  // Pictures are turned into base64 text ONE AT A TIME (a case can hold dozens of multi-megabyte photos; doing them all at once is what
  // makes a phone run out of memory), and a photo in "Don't use" is skipped unless something names it: it is the cover strip's photo,
  // the hero, or part of the before / after pair. No export engine reads any other photo of that category.
  const named = new Set<string>([...(c.heroId ? [c.heroId] : []), ...c.beforeIds, ...c.afterIds]);
  const deckPhotos: DeckPhoto[] = [];
  for (const p of photos.slice().sort((a, b) => a.order - b.order)) {
    const category = valid.has(p.category) ? p.category : 'unused';
    if (category === 'unused' && !p.cover && !named.has(p.id)) continue;
    const small = opts.photoMax ? await shrinkImage(p.blob, opts.photoMax, opts.photoQuality ?? 0.72) : null;
    deckPhotos.push({ id: p.id, name: p.name, category, cover: p.cover, w: small?.w ?? p.w, h: small?.h ?? p.h, dataUrl: await blobToDataUrl(small?.blob ?? p.blob) });
  }
  const [cap, capCard] = await Promise.all([assetDataUrl('/brand/wordmark-color.png'), assetDataUrl('/brand/wordmark-color-dark.png')]);
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '', c.output.lang);
  await ensureCaseTools(c, sp.widgets); // the clinical tools of this case, before anything reads their tables or pictures
  const widgetImages = await widgetImagesPng(c, sp);
  const logo = opts.brand?.logoDataUrl ?? null;
  const palette = c.output.style === 'brand' ? (opts.brand?.palette !== undefined ? opts.brand.palette : await paletteForLogo(logo)) : null;
  const rl = resolveLook(c.output, { palette });
  return {
    c,
    sp,
    cats,
    photos: deckPhotos,
    C: rl.C,
    D: rl.D,
    look: rl.look,
    web: rl.web,
    L: deckLabels(c.output.lang),
    doctor,
    ageStr: formatAge(c.patient.age, c.output.lang),
    brand: { doctor, clinic: opts.brand?.clinic ?? '', logoDataUrl: logo, palette },
    assets: { cap, capCard },
    widgetImages,
    watermark: opts.watermark ?? null,
    madeWith: opts.madeWith ?? null,
    problemCols: sp.problem
      .map((col, i) => ({ name: col.label, items: c.problem[slotKey(col, i)] ?? [] }))
      .filter((x) => x.name),
    phases: sp.steps.map((col, i) => ({ label: col.label, items: c.steps[slotKey(col, i)] ?? [] })).filter((x) => x.label),
  };
}

export const catPhotos = (ctx: DeckContext, catId: string) => ctx.photos.filter((p) => p.category === catId);

/** Where the two-tone CaseCapture wordmark lives (the real export reads the same files). */
export const WORDMARK_URL = '/brand/wordmark-color.png';
export const WORDMARK_DARK_URL = '/brand/wordmark-color-dark.png';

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
  opts: { thumbs: ReadonlyMap<string, string>; brand?: Partial<Branding>; watermark?: string | null },
): DeckContext {
  const palette = c.output.style === 'brand' ? (opts.brand?.palette ?? null) : null;
  const base = buildPreviewContext(c, sp, photos, { palette });
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '', c.output.lang);
  return {
    ...base,
    photos: base.photos.map((p) => ({ ...p, dataUrl: opts.thumbs.get(p.id) ?? '' })),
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
export function buildPreviewContext(c: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: { palette?: BrandPalette | null } = {}): DeckContext {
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
    }));
  const doctor = formatDoctor(c.doctor, c.output.lang);
  const rl = resolveLook(c.output, { palette: opts.palette });
  return {
    c,
    sp,
    cats,
    photos: deckPhotos,
    C: rl.C,
    D: rl.D,
    look: rl.look,
    web: rl.web,
    L: deckLabels(c.output.lang),
    doctor,
    ageStr: formatAge(c.patient.age, c.output.lang),
    brand: { doctor, clinic: '', logoDataUrl: null, palette: opts.palette ?? null },
    assets: { cap: '', capCard: '' },
    watermark: null,
    madeWith: null,
    problemCols: sp.problem
      .map((col, i) => ({ name: col.label, items: c.problem[slotKey(col, i)] ?? [] }))
      .filter((x) => x.name),
    phases: sp.steps.map((col, i) => ({ label: col.label, items: c.steps[slotKey(col, i)] ?? [] })).filter((x) => x.label),
  };
}

/**
 * The pictures for the before / after of a case: the ones the dentist picked on the photos step, else the first face (or intra-oral,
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
  const autoBefore = faceP[0] || intraP[0] || (dCat ? catPhotos(ctx, dCat.id)[0] : undefined);
  const autoAfter = fCat ? catPhotos(ctx, fCat.id)[0] : undefined;
  return {
    before: beforeSel.length ? beforeSel : autoBefore ? [autoBefore] : [],
    after: afterSel.length ? afterSel : autoAfter ? [autoAfter] : [],
  };
}
