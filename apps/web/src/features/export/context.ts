import type { CaseRecord, PhotoRecord, Tag } from '@/domain/types';
import { photoCategoriesFor, type PhotoCategory, type Specialty } from '@/features/specialties/catalog';
import { DESIGNS, THEMES, type DeckDesign, type DeckTheme } from './styles';
import { blobToDataUrl } from '@/features/photos/service';
import { formatAge, formatDoctor } from '@/lib/text';
import { slotKey } from '@/features/templates/identity';
import { deckLabels, type DeckLabels } from './labels';
import { widgetImagesPng, widgetImagesSync, type WidgetImage } from '@/features/specialties/widgets/images';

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
}

/** Everything the export engines need, resolved once — no globals, no DOM. */
export interface DeckContext {
  c: CaseRecord;
  sp: Specialty;
  cats: PhotoCategory[];
  photos: DeckPhoto[];
  C: DeckTheme;
  D: DeckDesign;
  L: DeckLabels;
  doctor: string;
  ageStr: string;
  brand: Branding;
  /** Two-tone CaseCapture wordmark PNGs (data URLs): `cap` for light backgrounds, `capCard` for dark ones. */
  assets: { cap: string; capCard: string };
  watermark: string | null;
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
  opts: { brand?: Partial<Branding>; watermark?: string | null } = {},
): Promise<DeckContext> {
  const cats = photoCategoriesFor(sp);
  const valid = new Set(cats.map((x) => x.id));
  const deckPhotos: DeckPhoto[] = await Promise.all(
    photos
      .slice()
      .sort((a, b) => a.order - b.order)
      .map(async (p) => ({
        id: p.id,
        name: p.name,
        category: valid.has(p.category) ? p.category : 'unused',
        cover: p.cover,
        w: p.w,
        h: p.h,
        dataUrl: await blobToDataUrl(p.blob),
      })),
  );
  const [cap, capCard] = await Promise.all([assetDataUrl('/brand/wordmark-color.png'), assetDataUrl('/brand/wordmark-color-dark.png')]);
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '');
  const widgetImages = await widgetImagesPng(c, sp);
  return {
    c,
    sp,
    cats,
    photos: deckPhotos,
    C: { ...(THEMES[c.output.theme] ?? THEMES.teal) },
    D: { ...(DESIGNS[c.output.design] ?? DESIGNS.cards) },
    L: deckLabels(c.output.lang),
    doctor,
    ageStr: formatAge(c.patient.age),
    brand: { doctor, clinic: opts.brand?.clinic ?? '', logoDataUrl: opts.brand?.logoDataUrl ?? null },
    assets: { cap, capCard },
    widgetImages,
    watermark: opts.watermark ?? null,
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
  const base = buildPreviewContext(c, sp, photos);
  const doctor = formatDoctor(c.doctor || opts.brand?.doctor || '');
  return {
    ...base,
    photos: base.photos.map((p) => ({ ...p, dataUrl: opts.thumbs.get(p.id) ?? '' })),
    doctor,
    brand: { doctor, clinic: opts.brand?.clinic ?? '', logoDataUrl: opts.brand?.logoDataUrl ?? null },
    assets: { cap: WORDMARK_URL, capCard: WORDMARK_DARK_URL },
    widgetImages: widgetImagesSync(c, sp),
    watermark: opts.watermark ?? null,
  };
}

/**
 * Cheap, synchronous stand-in for {@link buildContext} used by the review screen: same shape, but photo
 * data URLs are left empty (no blob→base64 conversion) so the slide list can be rebuilt instantly while
 * the dentist reorders/toggles slides. Never pass this context to the actual export engines.
 */
export function buildPreviewContext(c: CaseRecord, sp: Specialty, photos: PhotoRecord[]): DeckContext {
  const cats = photoCategoriesFor(sp);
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
  const doctor = formatDoctor(c.doctor);
  return {
    c,
    sp,
    cats,
    photos: deckPhotos,
    C: { ...(THEMES[c.output.theme] ?? THEMES.teal) },
    D: { ...(DESIGNS[c.output.design] ?? DESIGNS.cards) },
    L: deckLabels(c.output.lang),
    doctor,
    ageStr: formatAge(c.patient.age),
    brand: { doctor, clinic: '', logoDataUrl: null },
    assets: { cap: '', capCard: '' },
    watermark: null,
    problemCols: sp.problem
      .map((col, i) => ({ name: col.label, items: c.problem[slotKey(col, i)] ?? [] }))
      .filter((x) => x.name),
    phases: sp.steps.map((col, i) => ({ label: col.label, items: c.steps[slotKey(col, i)] ?? [] })).filter((x) => x.label),
  };
}
