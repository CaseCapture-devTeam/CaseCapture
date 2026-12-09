import type { DeckContext } from '../context';
import { getMeasure, type Measure } from '../preview/measure';
import { buildStorySlides, STORY_H_IN, STORY_PX, STORY_W_IN, type StoryId } from './storySlides';

/** One finished story picture. */
export interface StoryFile {
  id: StoryId;
  name: string;
  mime: 'image/png';
  data: Blob;
  width: number;
  height: number;
  /** The picture shows a photo of the patient: remind the dentist about consent before it is shared. */
  hasPhotos: boolean;
}

/** Turns an SVG document into a PNG of exactly `w` x `h` pixels. Replaceable, so the story logic can be tested without a canvas. */
export type Rasterize = (svg: string, w: number, h: number, background: string) => Promise<Blob>;

/** The few things the rasteriser needs from the browser, so the retry logic can be tested with fakes. */
export interface RasterDeps {
  /** Loads and fully decodes one picture (a data URL or an object URL). */
  loadImage(src: string): Promise<CanvasImageSource>;
  createCanvas(w: number, h: number): {
    getContext(kind: '2d'): {
      fillStyle: string | CanvasGradient | CanvasPattern;
      fillRect(x: number, y: number, w: number, h: number): void;
      drawImage(img: CanvasImageSource, x: number, y: number, w: number, h: number): void;
      getImageData(x: number, y: number, w: number, h: number): { data: ArrayLike<number> };
    } | null;
    toBlob(cb: (b: Blob | null) => void, type: string): void;
  };
  wait(ms: number): Promise<void>;
}

/** Where each embedded photo sits in the finished picture, in pixels (read from the SVG: `viewBox` units are inches). */
export function photoBoxes(svg: string, w: number, h: number): { x: number; y: number; w: number; h: number }[] {
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const kx = vb ? w / Number(vb[1]) : 1;
  const ky = vb ? h / Number(vb[2]) : 1;
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (const m of svg.matchAll(/<image[^>]*>/g)) {
    const tag = m[0];
    if (!/href="data:image\//.test(tag)) continue;
    const n = (k: string) => Number(new RegExp('[ ]' + k + '="(-?[0-9.]+)"').exec(tag)?.[1]);
    const [x, y, bw, bh] = [n('x'), n('y'), n('width'), n('height')];
    if ([x, y, bw, bh].every((v) => Number.isFinite(v)) && bw > 0 && bh > 0) out.push({ x: Math.round(x * kx), y: Math.round(y * ky), w: Math.max(1, Math.round(bw * kx)), h: Math.max(1, Math.round(bh * ky)) });
  }
  return out;
}

/** Does this photo area look empty (every sampled pixel the same)? A real photograph always has some variation. */
function looksBlank(g: NonNullable<ReturnType<ReturnType<RasterDeps['createCanvas']>['getContext']>>, box: { x: number; y: number; w: number; h: number }, cw: number, ch: number): boolean {
  const x = Math.max(0, Math.min(cw - 1, box.x)), y = Math.max(0, Math.min(ch - 1, box.y));
  const w = Math.max(1, Math.min(cw - x, box.w)), h = Math.max(1, Math.min(ch - y, box.h));
  const { data } = g.getImageData(x, y, w, h);
  const step = Math.max(1, Math.floor((w * h) / 400)) * 4; // about 400 samples
  const r0 = data[0], g0 = data[1], b0 = data[2];
  for (let i = 0; i < data.length - 3; i += step) if (Math.abs(data[i] - r0) > 3 || Math.abs(data[i + 1] - g0) > 3 || Math.abs(data[i + 2] - b0) > 3) return false;
  return true;
}

/**
 * Draws an SVG on a canvas of exactly w x h and encodes a PNG. WebKit (Safari, every iPhone browser) can draw an SVG before the photos
 * embedded in it are decoded, which leaves the photo areas empty. So: the embedded photos are decoded first on their own, the SVG is drawn,
 * the photo areas are checked, and a blank result is drawn again after a short wait (a few tries, then the picture is kept as it is).
 */
export async function rasterizeSvg(svg: string, w: number, h: number, background: string, deps: RasterDeps, opts: { attempts?: number; delayMs?: number } = {}): Promise<Blob> {
  const attempts = Math.max(1, opts.attempts ?? 4);
  const delayMs = opts.delayMs ?? 150;
  const objectUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    // 1. warm up: decode every embedded photo once, on its own
    const embedded = [...new Set([...svg.matchAll(/href="(data:image\/[^"]+)"/g)].map((m) => m[1]))];
    await Promise.all(embedded.map((u) => deps.loadImage(u).catch(() => undefined)));
    const boxes = photoBoxes(svg, w, h);
    const canvas = deps.createCanvas(w, h);
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Canvas is not available on this device.');
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const img = await deps.loadImage(objectUrl);
      g.fillStyle = '#' + background;
      g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      // 2. look at the photo areas; 3. a blank one means the photos were not ready: wait a moment and draw again
      const blank = boxes.length > 0 && boxes.some((b) => looksBlank(g, b, w, h));
      if (!blank || attempt === attempts) break;
      await deps.wait(delayMs * attempt);
    }
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the picture.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const browserDeps: RasterDeps = {
  async loadImage(src) {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    return img;
  },
  createCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c as unknown as ReturnType<RasterDeps['createCanvas']>;
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** Draws the SVG on a canvas at its own pixel size (a data-URL SVG carries its photos with it) and encodes a PNG. Browser only. */
export const canvasRasterize: Rasterize = (svg, w, h, background) => rasterizeSvg(svg, w, h, background, browserDeps);

/**
 * The story pictures (1080 x 1920 PNG) of a case. Part of an export that is already paid for: nothing here talks to the server
 * or to the credit logic, and the pictures never leave the device unless the dentist shares them.
 */
export async function makeStoryImages(
  ctx: DeckContext,
  opts: { baseName: string; rasterize?: Rasterize; measure?: Measure } = { baseName: 'case' },
): Promise<StoryFile[]> {
  const rasterize = opts.rasterize ?? canvasRasterize;
  const measure = opts.measure ?? getMeasure();
  // Loaded only when a story is made, so the web app's first load does not carry it.
  const [{ renderToStaticMarkup }, { renderSlideSvg }] = await Promise.all([import('react-dom/server'), import('../preview/renderSvg')]);
  const slides = buildStorySlides(ctx);
  const files: StoryFile[] = [];
  for (const [i, sl] of slides.entries()) {
    const svg = renderToStaticMarkup(
      renderSlideSvg({ background: sl.background, ops: sl.ops }, { measure, size: { w: STORY_W_IN, h: STORY_H_IN }, pixels: { w: STORY_PX.w, h: STORY_PX.h }, label: sl.id }),
    );
    const data = await rasterize(svg, STORY_PX.w, STORY_PX.h, sl.background);
    files.push({ id: sl.id, name: `${opts.baseName}_story_${i + 1}_${sl.id}.png`, mime: 'image/png', data, width: STORY_PX.w, height: STORY_PX.h, hasPhotos: sl.hasPhotos });
  }
  return files;
}
