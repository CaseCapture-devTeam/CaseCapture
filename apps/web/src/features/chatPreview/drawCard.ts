import { CHAT_PREVIEW_IMAGE_HEIGHT as H, CHAT_PREVIEW_IMAGE_TARGET_BYTES, CHAT_PREVIEW_IMAGE_WIDTH as W, type ChatPreviewCard, type ChatPreviewLang } from '@casecapture/shared';

/**
 * THE CARD A CHAT APP SHOWS (1200 x 630), drawn on a canvas by the dentist's device. Two looks, both approved by the owner as pictures:
 *   - "photo": the dentist's own picked photo full-bleed, a navy ribbon with the words top-left (top-right in Arabic) and the CaseCapture mark and wordmark in a navy pill bottom-left;
 *   - "branded": no photo at all: the big CaseCapture mark, the specialty with its icon, the case type and who shared it.
 * One drawing code for the dialogs, the real upload and the ready-made cards of the specialties (scripts/chatPreviewCards.mjs draws them with this very file in a headless browser), so what the dentist
 * sees is what the chat shows. Drawing a photo onto a canvas also drops everything the file carried (the camera's data, the place, the time): only the pixels remain.
 */

export const CARD_WIDTH = W;
export const CARD_HEIGHT = H;

export interface CardSpec {
  mode: 'photo' | 'branded';
  kind: 'share' | 'patient';
  lang: ChatPreviewLang;
  /** Photo look: the words in the ribbon. */
  ribbon: string;
  /** Branded look: the big line, the quieter line under it, and the line at the bottom. */
  big: string;
  sub: string;
  bottom: string;
  /** The specialty (decides the little icon). */
  card: ChatPreviewCard;
}

/** What the drawing needs besides the spec. `logo` is the mark with the wordmark on the dark background (public/brand/wordmark-color-dark.png); without it the name is written in letters. */
export interface CardAssets {
  photo?: CanvasImageSource | null;
  logo?: CanvasImageSource | null;
}

const NAVY = '#0B3C7D';
const NAVY_DEEP = '#06244f';
const CYAN = '#38c3ea';
const ICE = '#9fd8f5';
const FONT_LATIN = '"Inter Variable", "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';
const FONT_ARABIC = '"IBM Plex Sans Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif';

/** The font stack of a language (Arabic letters first in an Arabic card). */
export const fontFor = (lang: ChatPreviewLang): string => (lang === 'ar' ? FONT_ARABIC : FONT_LATIN);

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** The size of a picture source (an image, a bitmap or a canvas). */
function sizeOf(src: CanvasImageSource): { w: number; h: number } {
  const s = src as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; width?: number; height?: number };
  return { w: s.naturalWidth || s.videoWidth || s.width || 1, h: s.naturalHeight || s.height || 1 };
}

/** Fill the whole card with a picture, cropped to the card's shape and centred (the picture is never stretched). */
function drawCover(ctx: Ctx, src: CanvasImageSource, bleed = 0): void {
  const { w, h } = sizeOf(src);
  const scale = Math.max((W + bleed * 2) / w, (H + bleed * 2) / h);
  const dw = w * scale;
  const dh = h * scale;
  ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/** Fit a picture inside a box, never stretched and never cropped. */
function drawContain(ctx: Ctx, src: CanvasImageSource, x: number, y: number, boxW: number, boxH: number): void {
  const { w, h } = sizeOf(src);
  const scale = Math.min(boxW / w, boxH / h);
  const dw = w * scale;
  const dh = h * scale;
  ctx.drawImage(src, x + (boxW - dw) / 2, y + (boxH - dh) / 2, dw, dh);
}

/** Shrink a text (down to `min`) until it fits `maxWidth`; cut it with an ellipsis if it still does not. Returns the text to draw. */
function fit(ctx: Ctx, text: string, maxWidth: number, weight: string, size: number, min: number, family: string): string {
  let px = size;
  ctx.font = `${weight} ${px}px ${family}`;
  while (px > min && ctx.measureText(text).width > maxWidth) {
    px -= 2;
    ctx.font = `${weight} ${px}px ${family}`;
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = Array.from(text);
  while (t.length > 1 && ctx.measureText(`${t.join('')}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.join('')}…`;
}

/** The CaseCapture mark with its name, `height` px tall, its left edge (or right edge, `alignRight`) at `x`, its top at `y`. Returns the width used. */
function drawWordmark(ctx: Ctx, logo: CanvasImageSource | null | undefined, x: number, y: number, height: number, alignRight = false): number {
  if (logo) {
    const { w, h } = sizeOf(logo);
    const width = (height * w) / h;
    ctx.drawImage(logo, alignRight ? x - width : x, y, width, height);
    return width;
  }
  // no picture of the logo (offline, not loaded): the name in letters, so the card still says who made it
  const size = Math.round(height * 0.62);
  ctx.save();
  ctx.font = `800 ${size}px ${FONT_LATIN}`;
  ctx.textBaseline = 'middle';
  const a = ctx.measureText('Case').width;
  const b = ctx.measureText('Capture').width;
  const left = alignRight ? x - (a + b) : x;
  ctx.fillStyle = '#e6edf5';
  ctx.fillText('Case', left, y + height / 2);
  ctx.fillStyle = CYAN;
  ctx.fillText('Capture', left + a, y + height / 2);
  ctx.restore();
  return a + b;
}

/** A tooth outline (drawn in a 64 x 64 box). */
const TOOTH = 'M32 8c-6 0-10 3-14 3s-8-2-11 2c-3 4-2 10 0 16 2 7 3 14 6 21 2 5 6 5 8 0 2-6 3-14 11-14s9 8 11 14c2 5 6 5 8 0 3-7 4-14 6-21 2-6 3-12 0-16-3-4-8-2-11-2s-8-3-14-3z';

/** The little icon of the branded card: a tooth (with a bracket for the straightening specialties) or, for a patient page, the steps of a journey. */
function drawIcon(ctx: Ctx, spec: CardSpec, x: number, y: number, size: number): void {
  ctx.save();
  roundRect(ctx, x, y, size, size, size * 0.22);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();
  ctx.translate(x + size * 0.2, y + size * 0.2);
  const k = (size * 0.6) / 64;
  ctx.scale(k, k);
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ffffff';
  if (spec.kind === 'patient') {
    // three points joined by a line, the last one done: "your journey"
    ctx.beginPath();
    ctx.moveTo(8, 46);
    ctx.lineTo(28, 22);
    ctx.lineTo(54, 40);
    ctx.stroke();
    for (const [px, py, done] of [[8, 46, false], [28, 22, false], [54, 40, true]] as const) {
      ctx.beginPath();
      ctx.arc(px, py, done ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = done ? CYAN : '#ffffff';
      ctx.fill();
    }
  } else {
    try {
      ctx.stroke(new Path2D(TOOTH));
    } catch {
      /* no Path2D here: the card simply has no icon */
    }
    if (spec.card === 'ortho' || spec.card === 'aligner') {
      ctx.beginPath();
      ctx.moveTo(14, 25);
      ctx.lineTo(50, 25);
      ctx.stroke();
      roundRect(ctx, 26, 20, 12, 10, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Draw the whole card. The canvas must be CARD_WIDTH x CARD_HEIGHT. */
export function drawCard(ctx: Ctx, spec: CardSpec, assets: CardAssets): void {
  const rtl = spec.lang === 'ar';
  const family = fontFor(spec.lang);
  ctx.save();
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textBaseline = 'middle';

  if (spec.mode === 'photo' && assets.photo) {
    const { w: photoW, h: photoH } = sizeOf(assets.photo);
    const portrait = photoH > photoW;
    if (portrait) {
      ctx.save();
      ctx.filter = 'blur(18px)';
      drawCover(ctx, assets.photo, 60);
      ctx.restore();
    } else {
      drawCover(ctx, assets.photo);
    }
    // a soft shade at the top and the bottom so the ribbon and the pill read on any photo
    const top = ctx.createLinearGradient(0, 0, 0, 230);
    top.addColorStop(0, 'rgba(6,24,56,0.50)');
    top.addColorStop(1, 'rgba(6,24,56,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, W, 230);
    const bottom = ctx.createLinearGradient(0, H - 260, 0, H);
    bottom.addColorStop(0, 'rgba(6,24,56,0)');
    bottom.addColorStop(1, 'rgba(6,24,56,0.55)');
    ctx.fillStyle = bottom;
    ctx.fillRect(0, H - 260, W, 260);
    if (portrait) {
      const panelW = 560;
      const px = rtl ? 0 : W - panelW;
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, 0, panelW, H);
      ctx.clip();
      drawContain(ctx, assets.photo, px, 0, panelW, H);
      ctx.restore();
    }

    // the ribbon: the words, top-left (top-right in Arabic)
    const pad = 30;
    const maxText = portrait ? 510 : W - 88 - pad * 2;
    const text = fit(ctx, spec.ribbon, maxText, '700', 42, 30, family);
    const tw = ctx.measureText(text).width;
    const bw = tw + pad * 2;
    const bh = 82;
    const bx = rtl ? W - 44 - bw : 44;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    roundRect(ctx, bx, 38, bw, bh, bh / 2);
    ctx.fillStyle = 'rgba(11,60,125,0.96)';
    ctx.fill();
    ctx.restore();
    roundRect(ctx, bx, 38, bw, bh, bh / 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(text, bx + bw / 2, 38 + bh / 2 + 2);

    // the mark and the name in a navy pill, bottom-left: at least a quarter of the card's width
    const lh = 92;
    const lw = assets.logo ? (lh * sizeOf(assets.logo).w) / sizeOf(assets.logo).h : 330;
    const pw = lw + 70;
    const ph = lh + 44;
    const px = portrait && rtl ? W - 44 - pw : 44;
    const py = H - 44 - ph;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.40)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;
    roundRect(ctx, px, py, pw, ph, ph / 2);
    ctx.fillStyle = NAVY;
    ctx.fill();
    ctx.restore();
    roundRect(ctx, px, py, pw, ph, ph / 2);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    drawWordmark(ctx, assets.logo, px + 35, py + 22, lh);
  } else {
    // the branded card: no photo at all
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0f4c9c');
    bg.addColorStop(0.55, NAVY);
    bg.addColorStop(1, NAVY_DEEP);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 2;
    for (const r of [210, 330]) {
      ctx.beginPath();
      ctx.arc(rtl ? 150 : W - 150, H - 110, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    const margin = 72;
    const edge = rtl ? W - margin : margin;
    drawWordmark(ctx, assets.logo, edge, 50, 118, rtl);

    const tile = 176;
    const tileX = rtl ? W - margin - tile : margin;
    drawIcon(ctx, spec, tileX, 232, tile);
    const textEdge = rtl ? tileX - 48 : tileX + tile + 48;
    const textMax = (rtl ? textEdge : W - textEdge) - margin;
    ctx.textAlign = rtl ? 'right' : 'left';
    ctx.fillStyle = '#ffffff';
    const big = fit(ctx, spec.big, textMax, '800', 104, 56, family);
    ctx.fillText(big, textEdge, 282);
    if (spec.sub) {
      ctx.fillStyle = ICE;
      const sub = fit(ctx, spec.sub, textMax, '500', 54, 34, family);
      ctx.fillText(sub, textEdge, 366);
    }
    if (spec.bottom) {
      const barX = rtl ? W - margin - 6 : margin;
      ctx.fillStyle = CYAN;
      ctx.fillRect(barX, 524, 6, 48);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = rtl ? 'right' : 'left';
      const bottom = fit(ctx, spec.bottom, W - margin * 2 - 30, '700', 36, 26, family);
      ctx.fillText(bottom, rtl ? barX - 20 : barX + 26, 549);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------- making the JPEG on a device

/** Load a picture file into something a canvas can draw (the photo's orientation applied). */
export async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return createImageBitmap(blob);
  }
}

/** Make sure the fonts the card uses are ready before it is drawn (best effort: a missing font only changes the letter shapes). */
export async function loadCardFonts(lang: ChatPreviewLang): Promise<void> {
  const fonts = (globalThis as { document?: { fonts?: { load: (f: string) => Promise<unknown> } } }).document?.fonts;
  if (!fonts) return;
  try {
    await Promise.all([fonts.load(`800 40px ${fontFor(lang)}`), fonts.load(`700 40px ${fontFor(lang)}`), fonts.load(`500 40px ${fontFor(lang)}`)]);
  } catch {
    /* draw with what is there */
  }
}

/** Draw the card on a fresh canvas and return it. */
export function renderCardCanvas(spec: CardSpec, assets: CardAssets): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas_unavailable');
  drawCard(ctx, spec, assets);
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('jpeg_failed'))), 'image/jpeg', quality));

/** The card as a JPEG of about 150 KB at most (the quality comes down in steps until it fits; the last try is what is sent, the server accepts up to 200 KB). */
export async function cardToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  let blob = await toBlob(canvas, 0.78);
  for (const q of [0.7, 0.62, 0.54, 0.46]) {
    if (blob.size <= CHAT_PREVIEW_IMAGE_TARGET_BYTES) break;
    blob = await toBlob(canvas, q);
  }
  return blob;
}
