import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { safeFileName } from '@/lib/text';
import { buildContext, beforeAfterPhotos, type Branding, type DeckContext } from '../context';
import type { MadeWith } from '../madeWith';
import { getMeasure, type Measure } from '../preview/measure';
import { canvasRasterize, type Rasterize } from '../stories/makeStories';
import { patientStepsView } from '../pptx/deck';
import { buildSocialSlide, drawnTexts } from './socialPicture';
import { SOCIAL_SIZES, type SocialShape } from './socialLayout';
import { socialCaption, socialCopy, type SocialCopy } from './socialText';

/** The finished picture, its words, and the caption that goes with it. */
export interface SocialPicture {
  shape: SocialShape;
  name: string;
  mime: 'image/png';
  data: Blob;
  width: number;
  height: number;
  copy: SocialCopy;
  /** The caption to copy; the dentist can change it first. */
  caption: string;
  /** Everything written on the picture, for the "nothing about the patient" check. */
  texts: string[];
}

export interface SocialPictureOptions {
  shape: SocialShape;
  /** The photos to show: the case's own before and after pair, or the two the dentist chose. */
  beforeId: string;
  afterId: string;
  brand?: Partial<Branding>;
  /** The Made-with line this export carries (null = none: then the footer is left off, address included). */
  madeWith?: MadeWith | null;
  rasterize?: Rasterize;
  measure?: Measure;
}

/** The case as the picture reads it: only the two chosen photos are the before and after (nothing else is turned into text, so it is quick on a phone). */
export function pairCase(c: CaseRecord, beforeId: string, afterId: string): CaseRecord {
  return { ...c, beforeIds: [beforeId], afterIds: [afterId], heroId: null };
}

/** The picture of a case for social media, 1080 x 1080 (square) or 1080 x 1920 (story). Made on this device; nothing is sent anywhere. */
export async function makeSocialPicture(c: CaseRecord, sp: Specialty, photos: PhotoRecord[], opts: SocialPictureOptions): Promise<SocialPicture> {
  const chosen = photos.filter((p) => p.id === opts.beforeId || p.id === opts.afterId);
  const ctx = await buildContext(pairCase(c, opts.beforeId, opts.afterId), sp, chosen, { brand: opts.brand, madeWith: opts.madeWith ?? null, team: null });
  return pictureFromContext(ctx, opts);
}

/** Draws the picture from a ready context (also what the tests call, with a context made without photos' bytes). */
export async function pictureFromContext(ctx: DeckContext, opts: SocialPictureOptions): Promise<SocialPicture> {
  const measure = opts.measure ?? getMeasure();
  const rasterize = opts.rasterize ?? canvasRasterize;
  const pair = beforeAfterPhotos(ctx);
  const before = pair.before[0];
  const after = pair.after[0];
  if (!before || !after) throw new Error('A before and an after photo are needed.');
  const lang = ctx.c.output.lang === 'ar' ? 'ar' : 'en';
  const copy = socialCopy({
    lang,
    patient: ctx.c.patient,
    casetype: ctx.c.casetype ?? '',
    specialtyName: lang === 'ar' ? ctx.sp.nameAr || ctx.sp.name : ctx.sp.name,
    steps: patientStepsView(ctx).map((x) => x.text),
  });
  const slide = buildSocialSlide(ctx, { shape: opts.shape, before, after, copy }, measure);
  const size = SOCIAL_SIZES[opts.shape];
  // Loaded only when a picture is made, so the app's first load does not carry it.
  const [{ renderToStaticMarkup }, { renderSlideSvg }] = await Promise.all([import('react-dom/server'), import('../preview/renderSvg')]);
  const svg = renderToStaticMarkup(renderSlideSvg({ background: slide.background, ops: slide.ops }, { measure, size: { w: size.w, h: size.h }, pixels: size.px, label: 'social' }));
  const data = await rasterize(svg, size.px.w, size.px.h, slide.background);
  const base = safeFileName(ctx.brand?.clinic?.trim() || 'case');
  return {
    shape: opts.shape,
    name: `${base}_${opts.shape === 'square' ? 'post' : 'story'}.png`,
    mime: 'image/png',
    data,
    width: size.px.w,
    height: size.px.h,
    copy,
    caption: socialCaption(copy, { clinic: ctx.brand?.clinic ?? '', doctor: ctx.doctor ?? '' }, lang),
    texts: drawnTexts(slide.ops),
  };
}
