import { publicOrigin } from '@/app/publicAddress';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { beforeAfterPhotos, buildContext, type Branding } from '@/features/export/context';
import { buildInteractiveHtml } from '@/features/export/html';
import { packPair, type PageLang } from '@/features/export/html/langPair';
import { stepPairPhotoIds } from '@/features/export/journeyPhotoPlan';
import { madeWith } from '@/features/export/madeWith';
import { shrinkDataUrl } from '@/features/photos/shrink';
import { paletteForLogo } from '@/features/export/looks/brandPalette';
import { clinicMetas, doctorMeta, titleMeta } from './visit';

/** What the shared page is made of. `highlights`: the cover strip, before / after (and the before / after pairs of the steps), the plan and a short "What we did" list. `full`: the whole web page. */
export type ShareScope = 'highlights' | 'full';

/** The longest side of a picture on the shared page, and its JPEG quality (a phone screen needs no more; it keeps the page small and quick to open). */
export const SHARE_PHOTO_MAX = 1024;
export const SHARE_PHOTO_QUALITY = 0.72;

export interface ShareBuildOptions {
  /** Leave out the patient's name, age and date of birth. */
  hidePatient: boolean;
  scope: ShareScope;
  /** The clinic's own mark and the doctor's name (the same the export passes; none when the plan has no branding). */
  brand?: Partial<Branding>;
  /** The app's own address for the sign-up link at the bottom of the page. Default: the address this app runs on. */
  origin?: string;
  /** The free-trial line some exports carry. Default: none. */
  watermark?: string | null;
  /** The owner's switch for the treatment journey (default on). */
  journey?: boolean;
  /**
   * A Pro clinic link: the page also carries the dentist's identity card for a colleague (clinic name, small logo, two colours, specialty and city) and, when the dentist can take questions, the "Ask Dr ..."
   * flag, all in small `<meta>` tags INSIDE the page (so they are encrypted with it and reach nobody but the viewer's browser). Missing = a plain link.
   */
  pro?: { ask: boolean; specialty?: { en: string; ar: string } | null; city?: string };
}

/** The colours of the clinic's bar when the logo gives none: the app's own teal and a warm gold. */
const BAR_DEFAULTS = { primary: '#0f5c6e', accent: '#f2c14e' } as const;
/** The logo of the clinic bar is shown at about 40 px: 96 px keeps it sharp on a phone and the tag small. */
export const BAR_LOGO_MAX = 96;

export interface ShareBuild {
  /** The finished page, one self-contained text (pictures inside). */
  html: string;
  /** Its size in bytes as text (UTF-8). The encrypted upload is 32 bytes larger (4 + 12 + 16). */
  bytes: number;
  /** A face photo is part of the page: the dentist must be told before sharing (a face can identify the patient even without a name). */
  hasFacePhotos: boolean;
  /** The page carries the dentist's identity card (a Pro link): the device remembers it (`ShareLocal.card`), so a link made before the card existed can be brought up to date. */
  card: boolean;
}

/**
 * The case's web page, made light enough to send as a link: pictures at 1024 px / JPEG 72 %, the system font instead of the embedded title font,
 * a small clinic logo, and (the dentist's choice) no patient name, age or date of birth. The page carries the "Made with CaseCapture" sign-up line
 * whose link says `src=share`. Nothing here talks to the server.
 *
 * `photos` must already be complete (call `ensureFullPhotos` first, like the export does).
 */
export async function buildShareHtml(c: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: ShareBuildOptions): Promise<ShareBuild> {
  const origin = opts.origin ?? publicOrigin();
  const highlights = opts.scope === 'highlights';
  // The page exists in BOTH languages (see export/html/langPair.ts): English first, because every link opens in English unless the visitor chose Arabic. The pictures are made once and written once.
  const forLang = (lang: PageLang): CaseRecord => ({ ...c, output: { ...c.output, lang } });
  const common = { brand: opts.brand, watermark: opts.watermark ?? null, journey: opts.journey, photoMax: SHARE_PHOTO_MAX, photoQuality: SHARE_PHOTO_QUALITY };
  const ctx = await buildContext(forLang('en'), sp, photos, { ...common, madeWith: madeWith('en', origin, 'share') });
  const ctxAr = await buildContext(forLang('ar'), sp, photos, { ...common, madeWith: madeWith('ar', origin, 'share'), deckPhotos: ctx.photos });
  const pageOpts = { hidePatient: opts.hidePatient, compact: true, highlights, bilingual: true };
  let html = packPair(await buildInteractiveHtml(ctx, pageOpts), await buildInteractiveHtml(ctxAr, pageOpts), { primary: 'en', other: 'ar' });
  // The doctor's name, when the page prints it anyway, goes into one small tag so the share page can greet the visitor with it (one more for the Arabic form of the title). It never leaves the browser (see visit.ts).
  const meta = doctorMeta(ctx.doctor) + doctorMeta(ctxAr.doctor, 'ar');
  // A short plain title (specialty and case type, never the patient) for the "Followed cases" list of a dentist who follows the page.
  const titleOf = (lang: PageLang) => [lang === 'ar' && sp.nameAr ? sp.nameAr : sp.name, c.casetype].filter(Boolean).join(' · ');
  const title = titleMeta(titleOf('en')) + titleMeta(titleOf('ar'), 'ar');
  // The clinic's own bar (a Pro link): read from the decrypted page in the viewer's browser, nothing new for the server.
  let clinic = '';
  if (opts.pro && opts.brand?.clinic) {
    const logo = opts.brand.logoDataUrl ? await shrinkDataUrl(opts.brand.logoDataUrl, BAR_LOGO_MAX).catch(() => '') : '';
    const palette = logo ? await paletteForLogo(logo).catch(() => null) : null;
    clinic = clinicMetas({ name: opts.brand.clinic, logo: logo || '', primary: palette?.primary ?? BAR_DEFAULTS.primary, accent: palette?.accent ?? BAR_DEFAULTS.accent, specialty: opts.pro.specialty?.en, specialtyAr: opts.pro.specialty?.ar, city: opts.pro.city, pro: true, ask: opts.pro.ask });
  }
  if (meta || title || clinic) html = html.replace('<meta charset="utf-8">', (m) => m + meta + title + clinic);

  // Which pictures are on the page: all of them in the full page; only the cover strip, the hero, the before / after pair and the before / after pairs of the steps in the highlights.
  // the "Cover / profile photo" group (kind 'profile') is a picture of the patient's face too: it needs the patient's agreement like the face group does
  const faceCategories = new Set(ctx.cats.filter((x) => x.kind === 'face' || x.kind === 'profile').map((x) => x.id));
  const onPage = highlights
    ? (() => {
        const ba = beforeAfterPhotos(ctx);
        const ids = new Set<string>([...ctx.photos.filter((p) => p.cover).map((p) => p.id), ...(c.heroId ? [c.heroId] : []), ...ba.before.map((p) => p.id), ...ba.after.map((p) => p.id), ...(c.slides.hidden.includes('journeyPhotos') ? [] : stepPairPhotoIds(ctx))]);
        return ctx.photos.filter((p) => ids.has(p.id));
      })()
    : ctx.photos;
  return { html, bytes: new TextEncoder().encode(html).length, hasFacePhotos: onPage.some((p) => faceCategories.has(p.category)), card: clinic.includes('name="cc-clinic"') };
}
