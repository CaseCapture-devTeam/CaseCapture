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

/** Draws the SVG on a canvas at its own pixel size (a data-URL SVG carries its photos with it) and encodes a PNG. Browser only. */
export const canvasRasterize: Rasterize = async (svg, w, h, background) => {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('Canvas is not available on this device.');
    g.fillStyle = '#' + background;
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the picture.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
};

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
