/**
 * Pictures of widgets (today: the tooth chart) for the exports. The export builds a context ONCE, asynchronously, and
 * `buildDeck` stays synchronous, so the pictures are made here, ahead of time, and travel in `DeckContext.widgetImages`.
 *   - real export (PPTX / PDF): the SVG is drawn onto a canvas and kept as a PNG data URL (works in every viewer);
 *   - live slide preview and tests: the SVG itself as a data URL (synchronous, nothing to decode).
 */
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { WIDGET_DEFS } from './defs';
import { effectiveTool, toolIdsForExport } from './effective';
import type { Lang } from './schema';
import type { PrintedChart } from './teeth/printSvg';

export interface WidgetImage {
  dataUrl: string;
  /** Pixel (or SVG unit) size, for keeping the aspect ratio on the slide. */
  w: number;
  h: number;
}

const svgDataUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** The widgets of this case that have a picture, drawn as print-safe SVG. Old cases without `widgets` give nothing. */
export function widgetCharts(c: CaseRecord, sp: Specialty): Record<string, PrintedChart> {
  const lang: Lang = c.output?.lang === 'ar' ? 'ar' : 'en';
  const out: Record<string, PrintedChart> = {};
  for (const id of toolIdsForExport(sp, c.widgets)) {
    const def = effectiveTool(sp, id)?.def ?? WIDGET_DEFS[id];
    const data = (c.widgets ?? {})[id];
    const chart = def?.image?.(data, lang, c);
    if (chart) out[id] = chart;
    // a widget with several pictures (the periodontal chart: one per arch) names them `id:part`
    if (def?.images) Object.assign(out, def.images(data, lang, c));
  }
  return out;
}

/** SVG data URLs: synchronous, for the live preview. */
export function widgetImagesSync(c: CaseRecord, sp: Specialty): Record<string, WidgetImage> {
  return Object.fromEntries(Object.entries(widgetCharts(c, sp)).map(([id, ch]) => [id, { dataUrl: svgDataUrl(ch.svg), w: ch.w, h: ch.h }]));
}

/** Draw an SVG onto a white canvas and return it as a PNG data URL; null when the browser cannot (or takes too long). */
async function rasterizeSvg(chart: PrintedChart, scale = 2, timeoutMs = 8000): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  // jsdom has a canvas element but no working 2d context; a real browser can rasterize. Bail out fast where drawing cannot work at all.
  const canDraw = (() => {
    try {
      return !!document.createElement('canvas').getContext('2d');
    } catch {
      return false;
    }
  })();
  if (!canDraw) return null;
  let url = '';
  try {
    url = URL.createObjectURL(new Blob([chart.svg], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('image timeout')), timeoutMs);
      img.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error('image error'));
      };
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(chart.w * scale);
    canvas.height = Math.round(chart.h * scale);
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** PNG data URLs for the real export. A picture that cannot be drawn is left out (its slide shows the table only). */
export async function widgetImagesPng(c: CaseRecord, sp: Specialty): Promise<Record<string, WidgetImage>> {
  const out: Record<string, WidgetImage> = {};
  for (const [id, chart] of Object.entries(widgetCharts(c, sp))) {
    const png = await rasterizeSvg(chart);
    if (png) out[id] = { dataUrl: png, w: Math.round(chart.w * 2), h: Math.round(chart.h * 2) };
  }
  return out;
}
