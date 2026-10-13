/**
 * Turns a drawing into a picture file the normal photo pipeline can take. Browser only (Image + canvas); importing this file does
 * nothing, the canvas is touched only when `rasterize` is called.
 */
import type { Drawing } from './types';

export interface RasterOptions {
  /** Width of the picture in pixels (default 1600 for photo-style drawings, 1200 for dark X-ray style ones). */
  maxWidth?: number;
  type?: 'image/jpeg' | 'image/png';
  /** JPEG quality 0..1 (default 0.9). */
  quality?: number;
}

const isDark = (svg: string): boolean => svg.slice(0, 400).includes('data-dark="1"');

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The drawing could not be rendered.'));
    img.src = url;
  });
}

/** Render a drawing to a Blob (JPEG by default). */
export async function rasterize(d: Drawing, opts: RasterOptions = {}): Promise<Blob> {
  const type = opts.type ?? 'image/jpeg';
  const maxWidth = opts.maxWidth ?? (isDark(d.svg) ? 1200 : 1600);
  const w = Math.min(maxWidth, Math.max(d.w, 1));
  const scale = w / d.w;
  const h = Math.round(d.h * scale);
  const url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w);
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas available.');
    // Fill first: JPEG has no transparency and the drawing's own background is part of the SVG.
    ctx.fillStyle = isDark(d.svg) ? '#0a0a0a' : '#eceae6';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be saved.'))), type, opts.quality ?? 0.9);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The same, as a File with the right extension. */
export async function drawingFile(d: Drawing, name: string, opts: RasterOptions = {}): Promise<File> {
  const type = opts.type ?? 'image/jpeg';
  const blob = await rasterize(d, opts);
  const ext = type === 'image/png' ? 'png' : 'jpg';
  const base = name.replace(/\.(jpe?g|png)$/i, '');
  return new File([blob], `${base}.${ext}`, { type });
}
