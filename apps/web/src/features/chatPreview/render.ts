import type { ChatPreviewCard, ChatPreviewKind, ChatPreviewLang, ChatPreviewWords } from '@casecapture/shared';
import { cardToJpeg, decodeImage, loadCardFonts, renderCardCanvas, type CardSpec } from './drawCard';

/** The logo the card carries: the mark with the name on a dark background. Fetched once from the app's own files; offline or missing, the card writes the name in letters instead. */
let logoPromise: Promise<ImageBitmap | null> | null = null;
export function loadLogo(): Promise<ImageBitmap | null> {
  logoPromise ??= (async () => {
    try {
      const res = await fetch('/brand/wordmark-color-dark.png');
      if (!res.ok) return null;
      return await decodeImage(await res.blob());
    } catch {
      return null;
    }
  })().then((logo) => {
    if (!logo) logoPromise = null; // try again next time (a missing file is not remembered)
    return logo;
  });
  return logoPromise;
}

export interface RenderInput {
  words: ChatPreviewWords;
  kind: ChatPreviewKind;
  lang: ChatPreviewLang;
  card: ChatPreviewCard;
  /** The dentist's teeth-only photo, when the patient agreed; null = the branded card, with no photo at all. */
  photo: Blob | null;
}

/** The drawing's instructions for a card. */
export function specOf(i: Pick<RenderInput, 'words' | 'kind' | 'lang' | 'card'>, withPhoto: boolean): CardSpec {
  return { mode: withPhoto ? 'photo' : 'branded', kind: i.kind, lang: i.lang, ribbon: i.words.ribbon, big: i.words.card.big, sub: i.words.card.sub, bottom: i.words.card.bottom, card: i.card };
}

/**
 * The card a chat app will show, as a JPEG of about 150 KB (1200 x 630): the photo with the ribbon and the logo pill, or the branded card. Drawn on a canvas, so nothing the photo file carried (the camera's
 * data, the place, the time) survives: only the pixels. A photo that cannot be read gives the branded card instead (never an error: the link is made either way).
 */
export async function renderPreviewJpeg(i: RenderInput): Promise<{ blob: Blob; usedPhoto: boolean }> {
  // a place that cannot draw (no canvas, no picture decoder) says so at once, before anything is fetched
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') throw new Error('canvas_unavailable');
  await loadCardFonts(i.lang);
  const logo = await loadLogo();
  let photo: ImageBitmap | null = null;
  if (i.photo) {
    try {
      photo = await decodeImage(i.photo);
    } catch {
      photo = null;
    }
  }
  try {
    const canvas = renderCardCanvas(specOf(i, !!photo), { photo, logo });
    return { blob: await cardToJpeg(canvas), usedPhoto: !!photo };
  } finally {
    photo?.close();
  }
}

/** A JPEG blob as base64 (what the preview request carries). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
