/**
 * Where everything goes on the picture for social media. Pure numbers (inches on a page that is 7.5 wide; at 144 pixels per inch that is 1080),
 * so the layout can be tested without a canvas, and the square post and the story share one set of rules.
 *
 *  - square post: 7.5 x 7.5 in = 1080 x 1080 px. Before and after side by side.
 *  - story:       7.5 x 13.333 in = 1080 x 1920 px. Before and after stacked, kept clear of the top bar and the reply bar the apps draw on a story.
 *
 * In a right-to-left language everything is mirrored (the "before" photo sits on the right, where the eye starts).
 */

export type SocialShape = 'square' | 'story';

export const SOCIAL_PX_PER_IN = 144;
export const SOCIAL_W_IN = 7.5;
export const SOCIAL_SIZES: Record<SocialShape, { w: number; h: number; px: { w: number; h: number } }> = {
  square: { w: 7.5, h: 7.5, px: { w: 1080, h: 1080 } },
  story: { w: 7.5, h: 13.333, px: { w: 1080, h: 1920 } },
};

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SocialLayoutOpts {
  shape: SocialShape;
  rtl: boolean;
  /** The clinic logo is drawn at the start of the header. */
  logo: boolean;
  /** The sign-up address and "Made with CaseCapture" line is drawn at the bottom. */
  footer: boolean;
  /** There is a second line under the title. */
  subtitle: boolean;
  /** The shapes (width / height) of the before and the after photo, when known: a story puts two portrait photos side by side, where they come out bigger than stacked. */
  aspects?: { before: number; after: number };
}

export type Arrangement = 'side' | 'stacked';

export interface SocialLayout {
  shape: SocialShape;
  /** The page, in inches. */
  page: { w: number; h: number };
  px: { w: number; h: number };
  /** No drawing outside this box (the side margins, and for a story also clear of the app's bars). */
  safe: Box;
  logo: Box | null;
  clinic: Box;
  doctor: Box;
  /** How the two photos sit: side by side (always on a square post) or stacked (a story, unless two portrait photos are bigger side by side). */
  arrangement: Arrangement;
  /** The two places for the photos, before first (the start side, or the top). */
  before: Box;
  after: Box;
  title: Box;
  subtitle: Box | null;
  rule: Box | null;
  address: Box | null;
  madeText: Box | null;
  madeLogo: Box | null;
}

/** A box mirrored across the page's middle (for right-to-left). */
export const mirror = (b: Box, pageW: number): Box => ({ ...b, x: pageW - b.x - b.w });

/** The area a photo of this shape takes when shown whole in a slot. */
function shownArea(aspect: number, sw: number, sh: number): number {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : sw / sh;
  const w = Math.min(sw, sh * a);
  return w * (w / a);
}

/**
 * Stacked or side by side in a story? Stacked is the way a story is read, so it stays unless the photos clearly come out bigger side by side
 * (two portrait photos: stacked they are each as wide as a stamp). A square post is always side by side.
 */
export function storyArrangement(zone: { w: number; h: number }, gap: number, aspects: { before: number; after: number } | undefined): Arrangement {
  if (!aspects) return 'stacked';
  const stacked = [aspects.before, aspects.after].reduce((n, a) => n + shownArea(a, zone.w, (zone.h - gap) / 2), 0);
  const side = [aspects.before, aspects.after].reduce((n, a) => n + shownArea(a, (zone.w - gap) / 2, zone.h), 0);
  return side > stacked * 1.25 ? 'side' : 'stacked';
}

/** The layout for a picture. Everything lies inside `safe`, and the blocks run top to bottom without touching. */
export function socialLayout(o: SocialLayoutOpts): SocialLayout {
  const size = SOCIAL_SIZES[o.shape];
  const W = size.w;
  const H = size.h;
  const story = o.shape === 'story';
  const M = story ? 0.5 : 0.4;
  const top = story ? 1.5 : 0.35; // a story keeps clear of the app's own top bar
  const bottom = story ? H - 1.7 : H - 0.35; // ... and of its reply bar
  const CW = W - 2 * M;
  const headerH = story ? 0.65 : 0.7;
  const gap = story ? 0.3 : 0.2;

  // The bottom block, from the bottom up: footer, rule, subtitle, title.
  const footerH = o.footer ? 0.5 : 0;
  const footerY = bottom - footerH;
  const ruleY = o.footer ? footerY - 0.18 : null;
  const textBottom = ruleY !== null ? ruleY - 0.12 : bottom;
  const subH = o.subtitle ? (story ? 0.45 : 0.4) : 0;
  const subY = textBottom - subH;
  const titleH = story ? 0.8 : 0.65;
  const titleY = subY - titleH - (o.subtitle ? 0.02 : 0);

  // Photos fill what is left between the header and the title.
  const photosY = top + headerH + 0.15;
  const photosBottom = titleY - 0.2;
  const photosH = photosBottom - photosY;

  const logoW = o.logo ? headerH : 0;
  const logoGap = o.logo ? 0.15 : 0;
  const doctorW = story ? 2.6 : 2.4;
  const clinicW = CW - doctorW - 0.2 - logoW - logoGap;

  const arrangement: Arrangement = story ? storyArrangement({ w: CW, h: photosH }, gap, o.aspects) : 'side';
  let before: Box;
  let after: Box;
  if (arrangement === 'stacked') {
    const h = (photosH - gap) / 2;
    before = { x: M, y: photosY, w: CW, h };
    after = { x: M, y: photosY + h + gap, w: CW, h };
  } else {
    const w = (CW - gap) / 2;
    before = { x: M, y: photosY, w, h: photosH };
    after = { x: M + w + gap, y: photosY, w, h: photosH };
  }

  const left = {
    logo: o.logo ? ({ x: M, y: top, w: logoW, h: headerH } satisfies Box) : null,
    clinic: { x: M + logoW + logoGap, y: top, w: clinicW, h: headerH } satisfies Box,
    doctor: { x: W - M - doctorW, y: top, w: doctorW, h: headerH } satisfies Box,
    title: { x: M, y: titleY, w: CW, h: titleH } satisfies Box,
    subtitle: o.subtitle ? ({ x: M, y: subY, w: CW, h: subH } satisfies Box) : null,
    rule: ruleY !== null ? ({ x: M, y: ruleY, w: CW, h: 0.02 } satisfies Box) : null,
    address: o.footer ? ({ x: M, y: footerY, w: story ? 3.3 : 3.0, h: footerH } satisfies Box) : null,
    madeLogo: o.footer ? ({ x: W - M - 1.4, y: footerY + 0.08, w: 1.4, h: footerH - 0.16 } satisfies Box) : null,
    madeText: o.footer ? ({ x: W - M - 1.4 - 1.25, y: footerY, w: 1.2, h: footerH } satisfies Box) : null,
  };

  const m = (b: Box | null): Box | null => (b ? (o.rtl ? mirror(b, W) : b) : null);
  const flip = (b: Box): Box => (o.rtl ? mirror(b, W) : b);
  return {
    shape: o.shape,
    page: { w: W, h: H },
    px: size.px,
    safe: { x: M, y: top, w: CW, h: bottom - top },
    arrangement,
    logo: m(left.logo),
    clinic: flip(left.clinic),
    doctor: flip(left.doctor),
    before: flip(before),
    after: flip(after),
    title: flip(left.title),
    subtitle: m(left.subtitle),
    rule: m(left.rule),
    address: m(left.address),
    madeText: m(left.madeText),
    madeLogo: m(left.madeLogo),
  };
}

/** How a photo sits in its place. */
export interface PlacedPhoto {
  /** The rounded frame, in inches. */
  frame: Box;
  /** The picture inside the frame. */
  image: Box;
  /** `cover` fills the frame (a thin edge is cut off); `contain` shows the whole photo and the frame hugs it. */
  mode: 'cover' | 'contain';
}

/**
 * How a photo of `pw` x `ph` pixels sits in `slot`. A photo whose shape is near the slot's fills it (the frame is the slot, the overflow is cut off);
 * any other photo is shown whole and the frame shrinks to hug it and is centred in the slot, so nothing is stretched and no clinical detail is cut.
 */
export function placePhoto(slot: Box, pw: number, ph: number, inset = 0.06): PlacedPhoto {
  const slotAspect = slot.w / slot.h;
  const aspect = pw > 0 && ph > 0 ? pw / ph : slotAspect;
  const inner = { w: slot.w - 2 * inset, h: slot.h - 2 * inset };
  if (Math.abs(Math.log(aspect / slotAspect)) <= 0.18) {
    return { frame: slot, image: { x: slot.x + inset, y: slot.y + inset, w: inner.w, h: inner.h }, mode: 'cover' };
  }
  const scale = Math.min(inner.w / (pw > 0 ? pw : 1), inner.h / (ph > 0 ? ph : 1));
  const w = (pw > 0 ? pw : inner.w) * scale;
  const h = (ph > 0 ? ph : inner.h) * scale;
  const frame: Box = { x: slot.x + (slot.w - w - 2 * inset) / 2, y: slot.y + (slot.h - h - 2 * inset) / 2, w: w + 2 * inset, h: h + 2 * inset };
  return { frame, image: { x: frame.x + inset, y: frame.y + inset, w, h }, mode: 'contain' };
}

/**
 * The largest font size (points) at which `text` fits on one line `widthIn` inches wide, between `max` and `min`. `measure` gives the width of the text in points
 * at a size. Returns `min` when even that is too wide (the caller then cuts the text, see `fitText`).
 */
export function fitPt(text: string, widthIn: number, max: number, min: number, measure: (text: string, pt: number) => number): number {
  for (let pt = max; pt > min; pt -= 1) if (measure(text, pt) <= widthIn * 72) return pt;
  return min;
}

/** The text cut with "…" so that it fits `widthIn` inches at `pt` points. */
export function fitText(text: string, widthIn: number, pt: number, measure: (text: string, pt: number) => number): string {
  const chars = [...text];
  if (measure(text, pt) <= widthIn * 72) return text;
  while (chars.length > 1 && measure(chars.join('').trimEnd() + '…', pt) > widthIn * 72) chars.pop();
  return chars.join('').trimEnd() + '…';
}
