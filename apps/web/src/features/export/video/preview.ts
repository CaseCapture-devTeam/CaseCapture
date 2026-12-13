import { createRenderer, type Bitmap, type Renderer } from './draw';
import { browserEnv, type EngineEnv } from './engine';
import { photoNeeds } from './layout';
import { resolveStyle } from './style';
import type { Storyboard } from './types';

/**
 * THE PREVIEW: the real film, drawn frame by frame on a small canvas for the studio's player. It is the same renderer the maker uses (`draw.ts`), so what the dentist sees is
 * the film, but it records nothing, draws at half the size (the canvas is smaller, the drawing is scaled), decodes the pictures at the size the preview needs, keeps the
 * pictures it has already decoded when only the words or the look change, and does nothing at all until a frame is asked for. Nothing leaves the device.
 */

/** The preview canvas is this fraction of the film's size. */
export const PREVIEW_SCALE = 0.5;

export interface PreviewDeps {
  /** The picture of one of the case's photos (a thumbnail is plenty), or null when it cannot be read. */
  loadPhoto: (id: string) => Promise<Blob | null>;
  /** The clinic's logo as a data URL, or null. */
  logo: string | null;
  /** The browser's pieces, replaced in tests. */
  env?: Partial<EngineEnv>;
  scale?: number;
}

export interface Preview {
  /** Show this storyboard: brings in the pictures it needs that are not here yet, then can draw it. Resolves when it can; a newer `show` makes an older one give up. */
  show(sb: Storyboard): Promise<void>;
  /** Paint second `t` of the storyboard last shown (nothing before the first `show` is ready). */
  paint(t: number): void;
  /** The length of the storyboard last shown, in seconds. */
  readonly duration: number;
  /** The film is ready to be painted. */
  readonly ready: boolean;
  dispose(): void;
}

export function createPreview(canvas: HTMLCanvasElement, deps: PreviewDeps): Preview {
  const env: EngineEnv = { ...browserEnv(), ...deps.env };
  const scale = deps.scale ?? PREVIEW_SCALE;
  const bitmaps = new Map<string, { bm: Bitmap | null; asked: number }>();
  let logo: Bitmap | null | undefined;
  let fontsFor: string | null = null;
  let renderer: Renderer | null = null;
  let current: Storyboard | null = null;
  let token = 0;
  let disposed = false;
  let ctx: CanvasRenderingContext2D | null = null;
  let sizeKey = '';

  const place = (sb: Storyboard) => {
    const key = `${sb.width}x${sb.height}`;
    if (key !== sizeKey || !ctx) {
      sizeKey = key;
      canvas.width = Math.max(1, Math.round(sb.width * scale));
      canvas.height = Math.max(1, Math.round(sb.height * scale));
      ctx = canvas.getContext('2d', { alpha: false });
    }
    return ctx;
  };

  return {
    async show(sb) {
      const mine = ++token;
      if (fontsFor !== sb.lang) {
        await env.loadFonts(sb.lang);
        fontsFor = sb.lang;
      }
      if (mine !== token || disposed) return;
      if (logo === undefined) {
        logo = null;
        if (sb.hasLogo && deps.logo) {
          try {
            const blob = await (await fetch(deps.logo)).blob();
            logo = await env.loadBitmap(blob, { w: 256, h: 256 });
          } catch {
            logo = null;
          }
        }
      }
      const style = resolveStyle(sb.style, sb.brand, sb.lang);
      const needs = photoNeeds(sb, style.radius);
      for (const id of sb.photoIds) {
        if (mine !== token || disposed) return;
        const need = needs.get(id) ?? { w: 1080, h: 1080 };
        const w = Math.max(64, Math.round(need.w * scale));
        const h = Math.max(64, Math.round(need.h * scale));
        const have = bitmaps.get(id);
        // decoded already at (about) this size, or tried at this size and could not do better: keep it
        if (have && have.asked >= Math.max(w, h) * 0.8) continue;
        const blob = await deps.loadPhoto(id);
        const bm = blob ? await env.loadBitmap(blob, { w, h }).catch(() => null) : null;
        bitmaps.set(id, { bm: bm ?? have?.bm ?? null, asked: Math.max(w, h) });
        await env.yieldNow();
      }
      if (mine !== token || disposed) return;
      const c = place(sb);
      if (!c) return;
      renderer?.dispose();
      const photos = new Map<string, Bitmap>();
      for (const id of sb.photoIds) {
        const b = bitmaps.get(id)?.bm;
        if (b) photos.set(id, b);
      }
      renderer = createRenderer(c, sb, { photos, logo: logo ?? null }, { makeCanvas: env.makeCanvas }, style);
      current = sb;
    },
    paint(t) {
      if (!renderer || !ctx || !current || disposed) return;
      ctx.save();
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      try {
        renderer.frame(t);
      } finally {
        ctx.restore();
      }
    },
    get duration() {
      return current?.duration ?? 0;
    },
    get ready() {
      return !!renderer;
    },
    dispose() {
      disposed = true;
      token++;
      renderer?.dispose();
      renderer = null;
      bitmaps.clear();
    },
  };
}
