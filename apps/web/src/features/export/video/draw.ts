import { clamp01, easeSet } from './ease';
import { mouthLayout } from '@/features/specialties/widgets/teeth/mouthMap';
import { CAMERA_MOVE, CAMERA_WAIT, baseScale, boxOf, cameraAt, drawMouth, toFilm } from './chart';
import { frameFor, photoPlacement, type Rect } from './fit';
import {
  coverBox,
  frameSet,
  galleryRegion,
  headBottom,
  metricsOf,
  problemRegions,
  rowPhotoRegion,
  rowRects,
  stepsLeft,
  toothRegions,
  wipeRegions,
  type Metrics,
} from './layout';
import { FONT_AR, FONT_SANS, FONT_SERIF, resolveStyle, type ResolvedStyle } from './style';
import { ARABIC, layoutText, type TextLayout } from './text';
import { PACKS } from './packs';
import { castScene } from './packs/characters';
import type { DrawKit } from './packs/kit';
import { frameAt, type Frame } from './timeline';
import type { Scene, Storyboard, StoryItem, StoryPhoto } from './types';

/**
 * DRAWING THE FILM. `createRenderer(...)` returns `frame(t)`: it paints the film at second `t` on a canvas (1080 wide and 1920 or 1080 tall, or 1920 x 1080) from the
 * storyboard, the look and the pictures. Every frame is a pure function of `t` (no state between frames that changes what is drawn), so a recorder can ask for frame
 * after frame at exact times, on a fixed clock, and get the same film every time.
 *
 * Built to be cheap per frame, because it is called thousands of times: backgrounds, soft shadows, glints and glows are painted ONCE into small pictures (sprites) and
 * re-used, text is measured once, pictures are decoded once at the size they are drawn (see `layout.ts photoNeeds`) with a small blurred copy for the fill behind them,
 * and a hand-over between two scenes blends two layers (the last picture of the old scene, kept; the new scene) instead of drawing both scenes twice.
 *
 * A picture is never cut: it is fitted whole in its frame (`fit.ts`), the rest of the frame is a soft blurred copy of the same picture, and the slow camera move is a
 * zoom of the whole picture of at most 6 per cent that never reaches the frame's edge.
 */

type Ctx = CanvasRenderingContext2D;
type Cv = HTMLCanvasElement | OffscreenCanvas;

/** A picture the film can draw, already scaled to a size that is enough for the film. */
export interface Bitmap {
  src: CanvasImageSource;
  w: number;
  h: number;
  /** A small blurred copy of the same picture (the soft fill behind it), and its size. */
  soft?: CanvasImageSource;
  softW?: number;
  softH?: number;
}

/** The dentist's own hello while the film is made: the picture of the clip at the second that was asked for (the engine seeks, then draws), or null before the first. */
export interface HelloAsset {
  current: Bitmap | null;
}

export interface Assets {
  photos: ReadonlyMap<string, Bitmap>;
  logo: Bitmap | null;
  hello?: HelloAsset | null;
}

export interface Renderer {
  /** Paint the film at second `t` (clamped to the film). */
  frame(t: number): void;
  /** Paint what `frameAt` says is on screen. */
  paint(f: Frame): void;
  /** Let go of the cached pictures. */
  dispose(): void;
}

export interface RendererDeps {
  /** Makes a canvas for a cached picture (a real canvas in the browser; tests pass a fake). */
  makeCanvas: (w: number, h: number) => Cv;
}

const defaultDeps: RendererDeps = {
  makeCanvas: (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  },
};

export { FONT_AR, FONT_SANS, FONT_SERIF };

const mixHex = (a: string, b: string, t: number): string => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [ar, ag, ab] = p(a);
  const [br, bg, bb] = p(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `#${[m(ar!, br!), m(ag!, bg!), m(ab!, bb!)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

/** The tooth drawn when the clinic has no logo. */
const TOOTH_D = 'M30 18 C42 10 50 18 50 18 C50 18 58 10 70 18 C84 28 78 52 72 66 C68 80 64 88 58 88 C52 88 52 66 50 66 C48 66 48 88 42 88 C36 88 32 80 28 66 C22 52 16 28 30 18 Z';

const PAD = 70;
type Reveal = 'words' | 'pop' | 'fade' | 'plain';

export function createRenderer(mainCtx: Ctx, sb: Storyboard, assets: Assets, deps: RendererDeps = defaultDeps, styleOverride?: ResolvedStyle): Renderer {
  const { width: W, height: H, rtl } = sb;
  const S = styleOverride ?? resolveStyle(sb.style, sb.brand, sb.lang);
  const col = S.colors;
  const E = easeSet(S.easing);
  const M: Metrics = metricsOf(W, H, S.radius);
  const tall = M.orient === 'tall';
  const wide = M.orient === 'wide';
  const toothPath = typeof Path2D !== 'undefined' ? new Path2D(TOOTH_D) : null;
  const titleFont = (size: number) => `${S.fonts.titleWeight} ${size}px ${S.titleFont}`;
  const bodyFont = (size: number, weight = S.fonts.bodyWeight) => `${weight} ${size}px ${S.bodyFont}`;

  /** The context everything is drawn on now: the film's canvas, or a layer while two scenes meet. */
  let cx: Ctx = mainCtx;
  mainCtx.imageSmoothingEnabled = true;
  mainCtx.imageSmoothingQuality = 'high';

  // ------------------------------------------------------------------ caches
  const measureCache = new Map<string, number>();
  const measure = (font: string, s: string): number => {
    const key = `${font}|${s}`;
    let w = measureCache.get(key);
    if (w === undefined) {
      mainCtx.font = font;
      w = mainCtx.measureText(s).width;
      measureCache.set(key, w);
    }
    return w;
  };
  const layoutCache = new Map<string, TextLayout>();
  const layout = (text: string, font: string, size: number, maxW: number, lh: number, align: 'start' | 'center'): TextLayout => {
    const key = `${font}|${maxW}|${lh}|${align}|${text}`;
    let l = layoutCache.get(key);
    if (!l) {
      l = layoutText(text, (s) => measure(font, s), { maxW, size, lh, rtl, align, space: measure(font, ' ') });
      layoutCache.set(key, l);
    }
    return l;
  };
  /** The biggest of the sizes at which the text fits the room (`lines` lines of `maxW`); the smallest when none does. */
  const fit = (text: string, font: (size: number) => string, sizes: readonly number[], maxW: number, maxLines: number, lhK = 1.22, align: 'start' | 'center' = 'start') => {
    let size = sizes[sizes.length - 1]!;
    for (const sz of sizes) {
      if (layout(text, font(sz), sz, maxW, Math.round(sz * lhK), align).lines <= maxLines) {
        size = sz;
        break;
      }
    }
    const lh = Math.round(size * lhK);
    return { size, lh, font: font(size), lay: layout(text, font(size), size, maxW, lh, align) };
  };

  const sprites = new Map<string, Cv>();
  const sprite = (key: string, w: number, h: number, paint: (g: Ctx) => void): Cv => {
    let s = sprites.get(key);
    if (!s) {
      s = deps.makeCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
      const g = s.getContext('2d') as Ctx;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      paint(g);
      sprites.set(key, s);
    }
    return s;
  };
  const img = (c: Cv) => c as CanvasImageSource;

  // ---- the backgrounds
  const contentBg = sprite('bg-content', W, H, (g) => {
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    if (S.background === 'glow') {
      const a = g.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, Math.max(W, H) * 0.62);
      a.addColorStop(0, col.glow);
      a.addColorStop(1, `${col.bg}00`);
      g.fillStyle = a;
      g.fillRect(0, 0, W, H);
      const b = g.createRadialGradient(0, H, 0, 0, H, Math.max(W, H) * 0.5);
      b.addColorStop(0, S.dark ? mixHex(col.bg, col.accent, 0.1) : mixHex(col.bg, col.accent, 0.1));
      b.addColorStop(1, `${col.bg}00`);
      g.fillStyle = b;
      g.fillRect(0, 0, W, H);
    }
    if (S.background === 'bands') {
      // a wide slanted band of the accent, faint, low in the picture
      g.save();
      g.fillStyle = mixHex('#ffffff', col.accent, 0.07);
      g.beginPath();
      g.moveTo(0, H * 0.72);
      g.lineTo(W, H * 0.6);
      g.lineTo(W, H);
      g.lineTo(0, H);
      g.closePath();
      g.fill();
      g.restore();
    }
    if (S.dark) {
      // a fine gold line near the edge of the picture
      g.strokeStyle = `${col.accent}55`;
      g.lineWidth = 2;
      g.strokeRect(26, 26, W - 52, H - 52);
    }
  });
  const heroBg = sprite('bg-hero', W, H, (g) => {
    if (S.dark) {
      g.fillStyle = col.bg;
      g.fillRect(0, 0, W, H);
      const r = g.createRadialGradient(W / 2, H * 0.38, 0, W / 2, H * 0.38, Math.max(W, H) * 0.7);
      r.addColorStop(0, mixHex(col.bg, col.accent, 0.3));
      r.addColorStop(1, `${col.bg}00`);
      g.fillStyle = r;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = `${col.accent}88`;
      g.lineWidth = 3;
      g.strokeRect(40, 40, W - 80, H - 80);
      g.strokeStyle = `${col.accent}44`;
      g.lineWidth = 1.5;
      g.strokeRect(54, 54, W - 108, H - 108);
    } else {
      const lin = g.createLinearGradient(0, 0, W * 0.55, H);
      lin.addColorStop(0, col.heroA);
      lin.addColorStop(0.55, mixHex(col.heroA, col.heroB, 0.5));
      lin.addColorStop(1, col.heroB);
      g.fillStyle = lin;
      g.fillRect(0, 0, W, H);
    }
  });
  const orb = (key: string, r: number, color: string) =>
    sprite(key, r * 2, r * 2, (g) => {
      const rg = g.createRadialGradient(r, r, 0, r, r, r);
      rg.addColorStop(0, color);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, r * 2, r * 2);
    });
  const orbA = orb('orb-a', 380, S.dark ? `${col.accent}33` : 'rgba(255,255,255,0.18)');
  const orbB = orb('orb-b', 450, S.dark ? `${col.accent}22` : 'rgba(125,211,252,0.24)');

  // ---- soft shadows: one small picture per look of a card, drawn in nine pieces at any size
  interface Glow {
    r: number;
    blur: number;
    dy: number;
    rgb: string;
    alpha: number;
    fill: string;
    edge?: string;
  }
  const glowSprite = (g: Glow): { cv: Cv; c: number } => {
    const c = PAD + g.r;
    const size = 2 * c + 2;
    const key = `glow|${g.r}|${g.blur}|${g.dy}|${g.rgb}|${g.alpha}|${g.fill}|${g.edge ?? ''}`;
    const cv = sprite(key, size, size, (p) => {
      p.shadowColor = `rgba(${g.rgb},${g.alpha})`;
      p.shadowBlur = g.blur;
      p.shadowOffsetY = g.dy;
      p.fillStyle = g.fill;
      p.beginPath();
      p.roundRect(PAD, PAD, size - 2 * PAD, size - 2 * PAD, g.r);
      p.fill();
      if (g.edge) {
        p.shadowColor = 'transparent';
        p.strokeStyle = g.edge;
        p.lineWidth = 2;
        p.beginPath();
        p.roundRect(PAD + 1, PAD + 1, size - 2 * PAD - 2, size - 2 * PAD - 2, g.r);
        p.stroke();
      }
    });
    return { cv, c };
  };
  /** Draw a card (its shadow and its surface) at a rectangle, from the nine pieces of a small picture. */
  const slab = (x: number, y: number, w: number, h: number, g: Glow) => {
    const r = Math.min(g.r, w / 2, h / 2);
    const { cv, c } = glowSprite({ ...g, r });
    const X = x - PAD;
    const Y = y - PAD;
    const DW = w + 2 * PAD;
    const DH = h + 2 * PAD;
    const sz = 2 * c + 2;
    const s = img(cv);
    cx.drawImage(s, 0, 0, c, c, X, Y, c, c);
    cx.drawImage(s, sz - c, 0, c, c, X + DW - c, Y, c, c);
    cx.drawImage(s, 0, sz - c, c, c, X, Y + DH - c, c, c);
    cx.drawImage(s, sz - c, sz - c, c, c, X + DW - c, Y + DH - c, c, c);
    cx.drawImage(s, c, 0, 2, c, X + c, Y, DW - 2 * c, c);
    cx.drawImage(s, c, sz - c, 2, c, X + c, Y + DH - c, DW - 2 * c, c);
    cx.drawImage(s, 0, c, c, 2, X, Y + c, c, DH - 2 * c);
    cx.drawImage(s, sz - c, c, c, 2, X + DW - c, Y + c, c, DH - 2 * c);
    cx.drawImage(s, c, c, 2, 2, X + c, Y + c, DW - 2 * c, DH - 2 * c);
  };
  const cardGlow = (r: number, strength = 1): Glow => ({
    r,
    blur: 44,
    dy: 16,
    rgb: S.dark ? '0,0,0' : '16,24,40',
    alpha: Math.min(0.9, (S.dark ? 0.5 : 0.17) * S.shadow * strength),
    fill: col.surface,
    edge: S.dark ? 'rgba(255,255,255,0.08)' : S.id === 'bold' ? `${col.ink}33` : undefined,
  });

  // ---- a soft glint across a picture, and a glow along the wipe edge
  const glintSprite = sprite('glint', 256, 16, (g) => {
    const l = g.createLinearGradient(0, 0, 256, 0);
    l.addColorStop(0, 'rgba(255,255,255,0)');
    l.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    l.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = l;
    g.fillRect(0, 0, 256, 16);
  });
  const edgeGlow = sprite('edge-glow', 120, 8, (g) => {
    const l = g.createLinearGradient(0, 0, 120, 0);
    l.addColorStop(0, 'rgba(255,255,255,0)');
    l.addColorStop(0.5, 'rgba(255,255,255,0.8)');
    l.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = l;
    g.fillRect(0, 0, 120, 8);
  });

  // ------------------------------------------------------------------ small drawing helpers
  /** The left edge of a box that is `x` from the logical start (the left in English, the right in Arabic) and `w` wide. */
  const bx = (x: number, w: number): number => (rtl ? W - x - w : x);
  /** A rectangle laid out for a left-to-right film, turned round for a right-to-left one. */
  const flip = (r: Rect): Rect => (rtl ? { ...r, x: W - r.x - r.w } : r);
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    cx.beginPath();
    cx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  };

  /** Words appearing one after another. `u` is the scene's local second. */
  const words = (
    text: string,
    o: { x: number; y: number; w: number; size: number; weight?: number; family?: string; font?: string; color: string; lh?: number; align?: 'start' | 'center'; u: number; start: number; per?: number; alpha?: number; mode?: Reveal },
  ) => {
    if (!text) return 0;
    const lh = o.lh ?? Math.round(o.size * 1.25);
    const font = o.font ?? `${o.weight ?? 700} ${o.size}px ${o.family ?? S.bodyFont}`;
    const lay = layout(text, font, o.size, o.w, lh, o.align ?? 'start');
    const left = o.align === 'center' ? o.x : bx(o.x, o.w);
    cx.save();
    cx.font = font;
    cx.fillStyle = o.color;
    cx.textAlign = 'left';
    cx.textBaseline = 'alphabetic';
    const mode = o.mode ?? 'words';
    const per = o.per ?? (mode === 'pop' ? 0.06 : 0.07);
    lay.toks.forEach((tk, i) => {
      let k = 1;
      let rise = 0;
      if (mode === 'words') {
        k = E.seg(o.u, o.start + i * per, o.start + i * per + 0.5);
        rise = (1 - k) * 34;
      } else if (mode === 'pop') {
        const kb = E.segBack(o.u, o.start + i * per, o.start + i * per + 0.4);
        k = clamp01(kb * 1.4);
        rise = (1 - kb) * 56;
      } else if (mode === 'fade') {
        k = E.seg(o.u, o.start, o.start + 0.9);
        rise = (1 - k) * 14;
      }
      if (k <= 0) return;
      // a piece with no Arabic letter in it (a phone number, "29 Aug") always reads left to right
      cx.direction = rtl && ARABIC.test(tk.s) ? 'rtl' : 'ltr';
      cx.globalAlpha = k * (o.alpha ?? 1);
      cx.fillText(tk.s, left + tk.x, o.y + tk.y + rise);
    });
    cx.restore();
    return lay.height;
  };

  /** A pill of text. `x` is the offset from the logical start of a container `box` wide (the whole film by default); with `abs` it is the absolute left edge instead. */
  const pill = (label: string, x: number, y: number, o: { bg: string; fg: string; size: number; a?: number; s?: number; border?: string; abs?: boolean; box?: number }) => {
    if (!label) return 0;
    const font = bodyFont(o.size, 700);
    const w = measure(font, label) + o.size * 1.5;
    const h = Math.round(o.size * 1.9);
    const left = o.abs ? x : rtl ? (o.box ?? W) - x - w : x;
    cx.save();
    cx.globalAlpha *= o.a ?? 1;
    cx.translate(left + w / 2, y + h / 2);
    cx.scale(o.s ?? 1, o.s ?? 1);
    cx.translate(-w / 2, -h / 2);
    rr(0, 0, w, h, h / 2);
    cx.fillStyle = o.bg;
    cx.fill();
    if (o.border) {
      cx.strokeStyle = o.border;
      cx.lineWidth = 2;
      cx.stroke();
    }
    cx.fillStyle = o.fg;
    cx.font = font;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.direction = rtl ? 'rtl' : 'ltr';
    cx.fillText(label, w / 2, h / 2 + 2);
    cx.restore();
    return w;
  };

  /** A card with a soft shadow, scaled around its centre. The caller draws the contents inside in the card's own coordinates (0,0 = its top-left), then calls the returned function. */
  const card = (x: number, y: number, w: number, h: number, o: { a?: number; s?: number; r?: number; dx?: number; dy?: number; strength?: number } = {}) => {
    cx.save();
    cx.globalAlpha *= o.a ?? 1;
    cx.translate(x + w / 2 + (o.dx ?? 0), y + h / 2 + (o.dy ?? 0));
    cx.scale(o.s ?? 1, o.s ?? 1);
    cx.translate(-w / 2, -h / 2);
    slab(0, 0, w, h, cardGlow(o.r ?? M.radius, o.strength));
    return () => cx.restore();
  };

  // ---- pictures: whole, on a soft fill of their own colours, with a slow zoom that never reaches the edge
  const aspectOfPhoto = (p: StoryPhoto): number => {
    const bm = assets.photos.get(p.photoId);
    return bm && bm.w > 0 && bm.h > 0 ? bm.w / bm.h : p.aspect;
  };

  /** The content of a picture frame at (0,0,w,h) in the current coordinates: the soft fill, then the whole picture. The clip is the caller's. */
  const photoContent = (bm: Bitmap | undefined, aspect: number, w: number, h: number, r: number, ken: number) => {
    if (!bm) {
      cx.fillStyle = col.glow;
      cx.fillRect(0, 0, w, h);
      return;
    }
    cx.fillStyle = col.glow;
    cx.fillRect(0, 0, w, h);
    if (bm.soft && bm.softW && bm.softH) {
      const k = Math.max(w / bm.softW, h / bm.softH);
      const sw = w / k;
      const sh = h / k;
      cx.drawImage(bm.soft, (bm.softW - sw) / 2, (bm.softH - sh) / 2, sw, sh, 0, 0, w, h);
      // a veil, so the picture in front stands out from its own fill
      cx.fillStyle = S.dark ? 'rgba(8,10,14,0.38)' : 'rgba(255,255,255,0.3)';
      cx.fillRect(0, 0, w, h);
    }
    const p = photoPlacement(bm.w > 0 && bm.h > 0 ? bm.w / bm.h : aspect, { x: 0, y: 0, w, h }, r, ken);
    // the source is ALWAYS the whole picture
    cx.drawImage(bm.src, 0, 0, bm.w, bm.h, p.dest.x, p.dest.y, p.dest.w, p.dest.h);
    cx.strokeStyle = S.dark ? 'rgba(255,255,255,0.14)' : 'rgba(16,24,40,0.12)';
    cx.lineWidth = 1.5;
    cx.strokeRect(p.dest.x, p.dest.y, p.dest.w, p.dest.h);
  };

  interface FrameOpts {
    a?: number;
    s?: number;
    r?: number;
    dx?: number;
    dy?: number;
    ken?: number;
    glint?: number;
    caption?: string;
  }
  /** A picture in a card at `f` (already turned round for Arabic). */
  const photoFrame = (p: StoryPhoto, f: Rect, o: FrameOpts = {}) => {
    const a = o.a ?? 1;
    if (a <= 0) return;
    const r = o.r ?? M.radius;
    const bm = assets.photos.get(p.photoId);
    const end = card(f.x, f.y, f.w, f.h, { a, s: o.s, r, dx: o.dx, dy: o.dy });
    cx.save();
    rr(0, 0, f.w, f.h, r);
    cx.clip();
    photoContent(bm, aspectOfPhoto(p), f.w, f.h, r, o.ken ?? 0);
    if (o.glint !== undefined && o.glint > 0 && o.glint < 1) {
      // one soft glint across the picture
      const gx = -f.w * 0.6 + o.glint * f.w * 2.2;
      cx.save();
      cx.translate(gx, 0);
      cx.transform(1, 0, -0.28, 1, 0, 0);
      cx.drawImage(img(glintSprite), -f.w * 0.22, 0, f.w * 0.44, f.h);
      cx.restore();
    }
    cx.restore();
    if (o.caption) {
      const size = tall ? 30 : 26;
      pill(o.caption, 22, f.h - size * 1.9 - 20, { bg: S.dark ? 'rgba(14,17,23,0.82)' : 'rgba(255,255,255,0.92)', fg: col.ink, size, a: 1, box: f.w });
    }
    end();
  };

  /** A badge in the start corner of a picture frame. */
  const badge = (label: string, f: Rect, size: number, o: { bg: string; fg: string; a?: number; s?: number }) => {
    const pw = measure(bodyFont(size, 700), label) + size * 1.5;
    pill(label, rtl ? f.x + f.w - 30 - pw : f.x + 30, f.y + 30, { bg: o.bg, fg: o.fg, size, a: o.a, s: o.s, abs: true });
  };

  const logo = (cxp: number, cyp: number, size: number, a: number, s: number, rot = 0) => {
    if (a <= 0) return;
    cx.save();
    cx.globalAlpha *= a;
    cx.translate(cxp, cyp);
    cx.rotate((rot * Math.PI) / 180);
    cx.scale(s, s);
    slab(-size / 2, -size / 2, size, size, { r: size * 0.27, blur: 50, dy: 18, rgb: '0,0,0', alpha: 0.28, fill: '#ffffff' });
    if (assets.logo) {
      const inner = size * 0.68;
      const k = Math.min(inner / assets.logo.w, inner / assets.logo.h);
      cx.drawImage(assets.logo.src, (-assets.logo.w * k) / 2, (-assets.logo.h * k) / 2, assets.logo.w * k, assets.logo.h * k);
    } else if (toothPath) {
      cx.scale(size / 130, size / 130);
      cx.translate(-50, -50);
      cx.fillStyle = col.accent;
      cx.fill(toothPath);
    }
    cx.restore();
  };

  // ---- the heading of a scene, dressed the way the look wants
  const heading = (title: string, u: number, part = '') => {
    const base = M.headSize * S.titleScale;
    // a page number ("2/3") sits at the end of the heading: the title gives it room
    const psz = tall ? 34 : 28;
    const partW = part ? measure(bodyFont(psz, 700), part) + psz * 1.5 : 0;
    const maxW = W - 2 * M.m - (part ? partW + 24 : 0);
    const bottom = headBottom(M);
    const area = bottom - M.headTop;
    const deco = S.title === 'underline' ? 36 : S.title === 'rule' ? 40 : S.title === 'pill' ? 14 : 8;
    const sizes = [1, 0.88, 0.78, 0.68, 0.58].map((k) => Math.round(base * k));
    let pick = fit(title, titleFont, sizes.slice(-1), maxW, 2, 1.08, S.titleAlign);
    for (const sz of sizes) {
      const f = fit(title, titleFont, [sz], maxW, 2, 1.08, S.titleAlign);
      if (f.lay.lines <= 2 && f.lay.height + deco <= area) {
        pick = f;
        break;
      }
    }
    const { size, lh, lay } = pick;
    const top = bottom - deco - lay.height;
    const center = S.titleAlign === 'center';
    const ink = S.title === 'band' ? col.onAccent : col.ink;
    if (S.title === 'band') {
      const k = E.seg(u, 0, 0.45);
      cx.fillStyle = col.accent;
      cx.fillRect(0, 0, W, (bottom + 18) * k);
      cx.fillStyle = col.deep;
      cx.fillRect(0, (bottom + 18) * k - 8, W, 8 * k);
    }
    if (S.title === 'pill') {
      const pw = Math.min(maxW + 60, lay.width + 60);
      const ph = lay.height + 34;
      const px = center ? (W - pw) / 2 : rtl ? W - M.m + 30 - pw : M.m - 30;
      const py = top - 16;
      const k = E.segBack(u, 0, 0.5);
      cx.save();
      cx.globalAlpha *= clamp01(k);
      cx.translate(px + pw / 2, py + ph / 2);
      cx.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k);
      cx.translate(-(px + pw / 2), -(py + ph / 2));
      cx.fillStyle = col.soft;
      rr(px, py, pw, ph, ph / 2);
      cx.fill();
      cx.restore();
    }
    words(title, { x: M.m, y: top, w: maxW, size, font: titleFont(size), color: ink, lh, align: S.titleAlign, u, start: 0.05, per: S.reveal === 'pop' ? 0.07 : 0.1, mode: S.reveal });
    const k = E.seg(u, 0.35, 0.9);
    if (S.title === 'underline') {
      const barW = 170 * k;
      cx.fillStyle = col.accent;
      rr(rtl ? W - M.m - barW : M.m, bottom - 14, barW, 12, 6);
      cx.fill();
    } else if (S.title === 'rule') {
      const half = 90 * k;
      cx.fillStyle = col.accent;
      cx.fillRect(W / 2 - half - 14, bottom - 12, half, 3);
      cx.fillRect(W / 2 + 14, bottom - 12, half, 3);
      cx.save();
      cx.translate(W / 2, bottom - 10.5);
      cx.rotate(Math.PI / 4);
      cx.globalAlpha *= k;
      cx.fillRect(-6, -6, 12, 12);
      cx.restore();
    }
    if (part) {
      const pw = partW;
      pill(part, rtl ? M.m : W - M.m - pw, M.headTop - 6, { bg: S.title === 'band' ? col.deep : col.soft, fg: S.title === 'band' ? '#ffffff' : col.accentInk, size: psz, a: E.seg(u, 0.3, 0.7), abs: true });
    }
  };

  // ------------------------------------------------------------------ the rows of a list
  /** A row card that slides and springs in. Draws `paint(w, h, k)` inside it (row coordinates). */
  const row = (rect: Rect, u: number, at: number, kind: 'x' | 'y', paint: (w: number, h: number, k: number) => void) => {
    const k = E.segBack(u, at, at + 0.7);
    const f = flip(rect);
    const end = card(f.x, f.y, f.w, f.h, { a: E.seg(u, at, at + 0.35), r: Math.round(M.radius * 0.85), dx: kind === 'x' ? (1 - k) * 130 * (rtl ? -1 : 1) : 0, dy: kind === 'y' ? (1 - k) * 70 : 0 });
    paint(f.w, f.h, k);
    end();
  };
  /** The pictures of one row, at the end of the row. */
  const rowPhotos = (rect: Rect, item: StoryItem, count: number, u: number, at: number) => {
    const reg = rowPhotoRegion(rect, M, count);
    if (!reg) return;
    const ph = item.photos.filter((p) => p.on).slice(0, 2);
    const frames = frameSet(reg, ph.map(aspectOfPhoto), { ...M, gap: Math.round(M.gap / 2) });
    const k = E.segBack(u, at + 0.1, at + 0.8);
    frames.forEach((f, i) => photoFrame(ph[i]!, flip(f), { a: E.seg(u, at + 0.1 + i * 0.12, at + 0.5 + i * 0.12), s: 0.9 + 0.1 * k, ken: clamp01((u - at) / 4) * 0.6, r: Math.round(M.radius * 0.5) }));
  };
  const rowTextRoom = (rect: Rect, leftPad: number, count: number): number => {
    const reg = rowPhotoRegion(rect, M, count);
    return rect.w - leftPad - (reg ? reg.w + Math.round(Math.min(rect.h * 0.1, 34)) + 28 : 0) - 40;
  };

  const track = (x: number, y: number, h: number, k: number) => {
    cx.fillStyle = col.accent;
    rr(rtl ? W - x - 8 : x, y, 8, h * k, 4);
    cx.fill();
  };

  // ------------------------------------------------------------------ scenes
  type Draw<K extends Scene['kind']> = (s: Extract<Scene, { kind: K }>, u: number, d: number) => void;

  const heroScene = (u: number) => {
    cx.drawImage(img(heroBg), 0, 0);
    cx.drawImage(img(orbA), W - 380 + 140 - u * 24, -190 + u * 16);
    cx.drawImage(img(orbB), -450 + 150 + u * 30, H * 0.6 - u * 20);
  };
  const heroInk = S.dark ? col.ink : '#ffffff';
  const heroInk2 = S.dark ? col.ink2 : 'rgba(255,255,255,0.88)';

  const intro: Draw<'intro'> = (s, u) => {
    heroScene(u);
    const cover = s.cover?.on ? s.cover : null;
    // where the words go: a box (x, width) and the first line
    let box = { x: 60, w: W - 120 };
    let lc = { x: W / 2, y: tall ? 700 : wide ? 320 : 330, size: tall ? 300 : wide ? 220 : 230 };
    let ny = tall ? 940 : wide ? 480 : 520;
    let nsz = tall ? 92 : wide ? 78 : 72;
    if (cover) {
      const [bw, bh] = coverBox(M);
      const a = aspectOfPhoto(cover);
      const fs = frameFor(a, bw, bh);
      if (wide) {
        const leftBox = { x: M.m, y: 160, w: 820, h: 760 };
        const f2 = frameFor(a, leftBox.w, leftBox.h);
        const f: Rect = { x: leftBox.x + (leftBox.w - f2.w) / 2, y: leftBox.y + (leftBox.h - f2.h) / 2, ...f2 };
        const k = E.segBack(u, 0.3, 1.0);
        photoFrame(cover, flip(f), { a: E.seg(u, 0.3, 0.7), dy: (1 - k) * 80, s: 0.92 + 0.08 * k, ken: clamp01(u / 3), r: M.radius });
        const colX = M.m + 820 + 80;
        box = { x: colX, w: W - colX - M.m };
        if (rtl) box = { x: M.m, w: W - colX - M.m };
        lc = { x: box.x + box.w / 2, y: 300, size: 190 };
        ny = 450;
        nsz = 64;
      } else {
        lc = { x: W / 2, y: tall ? 300 : 175, size: tall ? 190 : 140 };
        const top = tall ? 470 : 270;
        const f: Rect = { x: (W - fs.w) / 2, y: top + ((tall ? 640 : 360) - fs.h) / 2, ...fs };
        const k = E.segBack(u, 0.3, 1.0);
        photoFrame(cover, f, { a: E.seg(u, 0.3, 0.7), dy: (1 - k) * 80, s: 0.92 + 0.08 * k, ken: clamp01(u / 3), r: M.radius });
        ny = tall ? 1240 : 720;
        nsz = tall ? 80 : 58;
      }
    }
    const k = E.segBack(u, 0.1, 0.85);
    logo(lc.x, lc.y, lc.size, E.seg(u, 0.1, 0.5), 0.4 + 0.6 * k, (1 - k) * -18);
    const ring = (1 - E.seg(u, 0.5, 1.5)) * E.seg(u, 0.4, 0.6);
    if (ring > 0) {
      cx.save();
      cx.globalAlpha = ring * 0.5;
      cx.strokeStyle = S.dark ? col.accent : '#fff';
      cx.lineWidth = 3;
      cx.beginPath();
      cx.arc(lc.x, lc.y, lc.size * 0.66 * (0.8 + 0.7 * E.seg(u, 0.45, 1.5)), 0, Math.PI * 2);
      cx.stroke();
      cx.restore();
    }
    const used = words(s.clinicName, { x: box.x, y: ny, w: box.w, size: nsz, font: titleFont(nsz), color: heroInk, lh: nsz * 1.08, align: 'center', u, start: 0.55, per: 0.12, mode: S.reveal });
    const kd = E.seg(u, 0.95, 1.5);
    const dy = ny + Math.max(used, nsz * 1.08) + 14;
    const dsz = tall ? 50 : wide ? 40 : 40;
    words(s.doctor, { x: box.x, y: dy + (1 - kd) * 26, w: box.w, size: dsz, weight: 600, color: heroInk2, align: 'center', u, start: 0, mode: 'plain', alpha: kd });
    const kp = E.segBack(u, 1.15, 1.8);
    const psz = tall ? 40 : 32;
    const pw = measure(bodyFont(psz, 700), s.pill) + psz * 1.5;
    pill(s.pill, box.x + (box.w - pw) / 2, dy + (tall ? 100 : 70), { bg: S.dark ? col.soft : 'rgba(255,255,255,0.16)', fg: S.dark ? col.accentInk : '#fff', size: psz, a: E.seg(u, 1.15, 1.6), s: 0.85 + 0.15 * kp, border: S.dark ? `${col.accent}88` : 'rgba(255,255,255,0.35)', abs: true });
  };

  const bodyTextSize = tall ? 54 : wide ? 48 : 38;

  const problem: Draw<'problem'> = (s, u, d) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.on ? s.title.text : '', u);
    const hasText = s.body.on && !!s.body.text.trim();
    const reg = problemRegions(M, hasText);
    if (hasText) {
      const t = fit(s.body.text, (sz) => bodyFont(sz, 600), [bodyTextSize, bodyTextSize * 0.88, bodyTextSize * 0.78], reg.text.w, wide ? 9 : tall ? 4 : 3, 1.3);
      words(s.body.text, { x: reg.text.x, y: reg.text.y, w: reg.text.w, size: t.size, font: t.font, color: col.ink2, lh: t.lh, u, start: 0.5, per: 0.06, mode: S.reveal === 'fade' ? 'fade' : 'words' });
    }
    const ph = s.photos.filter((p) => p.on);
    const frames = frameSet(reg.photos, ph.map(aspectOfPhoto), M);
    frames.forEach((f, i) => {
      const at = 0.8 + i * 0.3;
      const k = E.segBack(u, at, at + 0.7);
      photoFrame(ph[i]!, flip(f), { a: E.seg(u, at, at + 0.4), dy: (1 - k) * 90, s: 0.9 + 0.1 * k, ken: E.move(clamp01(u / d)), caption: ph[i]!.caption });
    });
    if (frames[0]) badge(s.badge, flip(frames[0]), tall ? 36 : 28, { bg: col.deep, fg: '#fff', a: E.seg(u, 1.5, 1.9) });
  };

  const findings: Draw<'findings'> = (s, u) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u);
    const items = s.items.filter((i) => i.on && i.text.trim());
    const rects = rowRects(M, 'findings', items.length);
    items.forEach((it, i) => {
      const rect = rects[i]!;
      const count = it.photos.filter((p) => p.on).length;
      const at = 0.45 + i * 0.5;
      row(rect, u, at, 'x', (w, h, k) => {
        const mk = E.seg(u, 0.65 + i * 0.5, 1.25 + i * 0.5);
        cx.fillStyle = col.accent;
        rr(rtl ? w - 14 : 0, 0, 14, h * mk, 7);
        cx.fill();
        const r = Math.min(h * 0.2, tall ? 62 : 46);
        const cxp = rtl ? w - (r + 54) : r + 54;
        cx.save();
        cx.translate(cxp, h / 2);
        cx.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k);
        cx.fillStyle = col.soft;
        cx.beginPath();
        cx.arc(0, 0, r, 0, Math.PI * 2);
        cx.fill();
        cx.fillStyle = col.accentInk;
        cx.font = titleFont(Math.round(r * 1.0));
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.direction = rtl ? 'rtl' : 'ltr';
        cx.fillText(String(i + 1), 0, 3);
        cx.restore();
        const tx = r * 2 + 54 + 36;
        const tw = rowTextRoom(rect, tx, count);
        const t = fit(it.text, (sz) => bodyFont(sz, 700), tall ? [56, 50, 44, 38] : [42, 38, 34, 30], tw, tall ? 4 : 3, 1.2);
        cx.fillStyle = col.ink;
        cx.font = t.font;
        cx.textAlign = 'left';
        cx.textBaseline = 'alphabetic';
        cx.direction = rtl ? 'rtl' : 'ltr';
        cx.globalAlpha *= clamp01(k * 1.2);
        const top = (h - t.lay.height) / 2;
        const x0 = rtl ? w - tx - tw : tx;
        for (const tk of t.lay.toks) cx.fillText(tk.s, x0 + tk.x, top + tk.y);
      });
      rowPhotos(rect, it, count, u, at);
    });
  };

  const plan: Draw<'plan'> = (s, u) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u);
    const items = s.items.filter((i) => i.on && i.text.trim());
    const rects = rowRects(M, 'plan', items.length);
    if (items.length > 1) {
      const r0 = rects[0]!;
      const rl = rects[rects.length - 1]!;
      const tile0 = Math.min(r0.h * 0.5, tall ? 150 : 110);
      track(M.body.x + 54 + tile0 / 2 - 4, r0.y + r0.h / 2, rl.y - r0.y, E.seg(u, 0.5, 1.9));
    }
    items.forEach((it, i) => {
      const rect = rects[i]!;
      const count = it.photos.filter((p) => p.on).length;
      row(rect, u, 0.45 + i * 0.4, 'y', (w, h) => {
        const k = E.segBack(u, 0.55 + i * 0.4, 1.15 + i * 0.4);
        const tile = Math.min(h * 0.5, tall ? 150 : 110);
        const cxp = rtl ? w - (54 + tile / 2) : 54 + tile / 2;
        cx.save();
        cx.translate(cxp, h / 2);
        cx.scale(0.5 + 0.5 * k, 0.5 + 0.5 * k);
        cx.rotate(((1 - k) * -20 * Math.PI) / 180);
        slab(-tile / 2, -tile / 2, tile, tile, { r: tile * 0.3, blur: 24, dy: 10, rgb: '0,0,0', alpha: 0.25, fill: col.accent });
        cx.fillStyle = col.onAccent;
        cx.font = titleFont(Math.round(tile * 0.56));
        cx.textAlign = 'center';
        cx.textBaseline = 'middle';
        cx.direction = rtl ? 'rtl' : 'ltr';
        cx.fillText(String(i + 1), 0, 4);
        cx.restore();
        const tx = 54 + tile + 40;
        const tw = rowTextRoom(rect, tx, count);
        const tt = fit(it.text, (sz) => bodyFont(sz, 800), tall ? [58, 52, 46, 40] : [44, 40, 36, 32], tw, 2, 1.15);
        const st = it.sub ? fit(it.sub, (sz) => bodyFont(sz, 500), tall ? [42, 38, 34] : [32, 30, 27], tw, 2, 1.25) : null;
        const total = tt.lay.height + (st ? st.lay.height + 10 : 0);
        const top0 = (h - total) / 2;
        const x0 = rtl ? w - tx - tw : tx;
        cx.textAlign = 'left';
        cx.textBaseline = 'alphabetic';
        cx.direction = rtl ? 'rtl' : 'ltr';
        cx.globalAlpha *= clamp01(k * 1.2);
        cx.fillStyle = col.ink;
        cx.font = tt.font;
        for (const tk of tt.lay.toks) cx.fillText(tk.s, x0 + tk.x, top0 + tk.y);
        if (st) {
          cx.fillStyle = col.ink2;
          cx.font = st.font;
          for (const tk of st.lay.toks) cx.fillText(tk.s, x0 + tk.x, top0 + tt.lay.height + 10 + tk.y);
        }
      });
      rowPhotos(rect, it, count, u, 0.45 + i * 0.4);
    });
  };

  const steps: Draw<'steps'> = (s, u) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u, s.part);
    const items = s.items.filter((i) => i.on && i.text.trim());
    const left = stepsLeft(M);
    const rects = rowRects(M, 'steps', items.length, left);
    if (items.length > 1) {
      const r0 = rects[0]!;
      const rl = rects[rects.length - 1]!;
      track(M.body.x + 28, r0.y + r0.h / 2, rl.y - r0.y, E.seg(u, 0.4, 0.4 + items.length * 0.7));
    }
    items.forEach((it, i) => {
      const rect = rects[i]!;
      const at = 0.4 + i * 0.5;
      const count = it.photos.filter((p) => p.on).length;
      // the dot on the line
      cx.save();
      const dk = E.segBack(u, at, at + 0.5);
      cx.translate(bx(M.body.x + 32, 0), rect.y + rect.h / 2);
      cx.scale(dk, dk);
      slab(-24, -24, 48, 48, { r: 24, blur: 20, dy: 6, rgb: '0,0,0', alpha: 0.18, fill: col.surface });
      cx.lineWidth = 10;
      cx.strokeStyle = col.accent;
      cx.beginPath();
      cx.arc(0, 0, 19, 0, Math.PI * 2);
      cx.stroke();
      cx.restore();
      row(rect, u, at, 'x', (w, h, k) => {
        const pad = Math.round(Math.min(h * 0.09, 36));
        const tw = rowTextRoom(rect, pad, count);
        const dsz = tall ? 36 : 28;
        pill(it.date, pad, pad - 6, { bg: col.soft, fg: col.accentInk, size: dsz, a: clamp01(k * 1.2), box: w });
        const top = pad - 6 + (it.date ? dsz * 1.9 + 14 : 0);
        const room = h - top - (tall ? 100 : 74);
        const maxLines = Math.max(1, Math.floor(room / ((tall ? 46 : 36) * 1.2)));
        const t = fit(it.text, (sz) => bodyFont(sz, 800), tall ? [48, 42, 37, 33] : [36, 32, 29, 26], tw, Math.min(maxLines, tall ? 4 : 3), 1.2);
        cx.fillStyle = col.ink;
        cx.font = t.font;
        cx.textAlign = 'left';
        cx.textBaseline = 'alphabetic';
        cx.direction = rtl ? 'rtl' : 'ltr';
        cx.globalAlpha *= clamp01(k * 1.2);
        const x0 = rtl ? w - pad - tw : pad;
        for (const tk of t.lay.toks) cx.fillText(tk.s, x0 + tk.x, top + tk.y);
        // "Done" with a check that pops in
        const ok = E.seg(u, at + 0.4, at + 0.7);
        const cr = tall ? 26 : 20;
        const cy = h - pad - cr;
        cx.save();
        cx.globalAlpha *= ok;
        const cxp = rtl ? w - pad - cr : pad + cr;
        cx.translate(cxp, cy);
        const pk = 0.8 + 0.2 * E.segBack(u, at + 0.4, at + 0.9);
        cx.scale(pk, pk);
        cx.fillStyle = col.ok;
        cx.beginPath();
        cx.arc(0, 0, cr, 0, Math.PI * 2);
        cx.fill();
        cx.strokeStyle = '#fff';
        cx.lineWidth = cr * 0.24;
        cx.lineCap = 'round';
        cx.lineJoin = 'round';
        cx.beginPath();
        cx.moveTo(-cr * 0.42, cr * 0.02);
        cx.lineTo(-cr * 0.1, cr * 0.34);
        cx.lineTo(cr * 0.45, -cr * 0.3);
        cx.stroke();
        cx.restore();
        cx.fillStyle = S.dark ? mixHex(col.ok, '#ffffff', 0.45) : col.ok;
        cx.font = bodyFont(tall ? 34 : 26, 700);
        cx.globalAlpha *= ok;
        cx.textBaseline = 'middle';
        cx.textAlign = 'left';
        const dlw = measure(bodyFont(tall ? 34 : 26, 700), s.done);
        cx.fillText(s.done, rtl ? cxp - cr - 14 - dlw : cxp + cr + 14, cy + 2);
      });
      rowPhotos(rect, it, count, u, at);
    });
  };

  // ---- the tooth chapters of the "whole story"
  const toothGlow = (color: string): CanvasImageSource =>
    img(
      sprite(`tooth-glow|${color}`, 128, 128, (g) => {
        const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        r.addColorStop(0, `${color}cc`);
        r.addColorStop(0.55, `${color}44`);
        r.addColorStop(1, `${color}00`);
        g.fillStyle = r;
        g.fillRect(0, 0, 128, 128);
      }),
    );

  /** `text` cut with "…" until it fits `maxW` at this font. */
  const trimTo = (text: string, font: string, maxW: number): string => {
    if (measure(font, text) <= maxW) return text;
    let t = text;
    while (t.length > 1 && measure(font, `${t}…`) > maxW) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };

  /** True when the label of these teeth goes below them: teeth of the upper arch have the hollow of the mouth below, teeth of the lower arch above. */
  const labelBelow = (fdis: readonly string[]): boolean => fdis.some((x) => x[0] === '1' || x[0] === '2' || x[0] === '5' || x[0] === '6');

  const tooth: Draw<'tooth'> = (s, u) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.on ? s.title.text : '', u);
    const reg = toothRegions(M);
    const f = flip(reg.chart);
    const chart = sb.chart;
    const k0 = E.segBack(u, 0.1, 0.8);
    const end = card(f.x, f.y, f.w, f.h, { a: E.seg(u, 0.1, 0.5), s: 0.94 + 0.06 * k0 });
    cx.save();
    rr(0, 0, f.w, f.h, M.radius);
    cx.clip();
    const area: Rect = { x: 0, y: 0, w: f.w, h: f.h };
    const there = CAMERA_WAIT + CAMERA_MOVE;
    if (chart) {
      const cam = cameraAt(chart, s.fdis, u, area);
      // the glow breathes gently once the camera is there
      const settled = E.seg(u, CAMERA_WAIT + CAMERA_MOVE * 0.6, there + 0.3);
      const glow = settled * (0.78 + 0.22 * Math.sin(Math.max(0, u - there) * 2.4));
      drawMouth(cx, { chart, area, camera: cam, highlight: { fdis: s.fdis, color: s.color }, glow, glowSprite: toothGlow, fontFamily: S.bodyFont });
      // the label beside the tooth, with a line to it
      const label = [s.title.on ? s.title.text : '', s.tag.on ? s.tag.text : ''].filter(Boolean).join('  ·  ');
      const box = boxOf(chart, s.fdis);
      if (label && box) {
        const at = toFilm(cam, area, chart, box.x + box.w / 2, box.y + box.h / 2);
        const half = (box.h * baseScale(chart, area) * cam.zoom) / 2;
        const below = labelBelow(s.fdis);
        const size = [tall ? 40 : 30, tall ? 34 : 26, tall ? 30 : 23, tall ? 26 : 20].find((sz) => measure(bodyFont(sz, 700), label) + sz * 1.5 <= area.w - 48) ?? (tall ? 26 : 20);
        const pw = measure(bodyFont(size, 700), label) + size * 1.5;
        const ph = Math.round(size * 1.9);
        const gap = Math.max(56, size * 1.6);
        // a label for teeth that fill the card (a whole arch) stays inside it
        const py = Math.min(Math.max(14, below ? at.y + half + gap : at.y - half - gap - ph), area.h - ph - 14);
        // the label leans into the hollow of the mouth, away from the neighbouring teeth the arch bends past
        const centre = toFilm(cam, area, chart, mouthLayout(chart.dentition).w / 2, 0).x;
        const lean = at.x < centre - 2 ? 0.12 : at.x > centre + 2 ? 0.88 : 0.5;
        const px = Math.min(Math.max(12, at.x - pw * lean), area.w - pw - 12);
        const k = E.segBack(u, there, there + 0.6);
        const a = E.seg(u, there, there + 0.4);
        const ey = below ? at.y + half + 6 : at.y - half - 6;
        cx.save();
        cx.globalAlpha *= a;
        cx.strokeStyle = s.color;
        cx.lineWidth = 3;
        cx.lineCap = 'round';
        cx.beginPath();
        cx.moveTo(at.x, ey);
        cx.lineTo(at.x, below ? Math.max(ey, py) : Math.min(ey, py + ph));
        cx.stroke();
        cx.fillStyle = s.color;
        cx.beginPath();
        cx.arc(at.x, ey, 6, 0, Math.PI * 2);
        cx.fill();
        cx.restore();
        if (a > 0) pill(label, px, py, { bg: '#ffffff', fg: '#102a43', size, a, s: 0.85 + 0.15 * k, border: s.color, abs: true });
      }
    }
    cx.restore();
    end();

    // the words: the problem, what is done and why, one after another
    const t = reg.text;
    const tsz = tall ? 48 : wide ? 40 : 34;
    const gapY = tall ? 34 : 26;
    const base = there + 0.5;
    interface Line {
      text: string;
      font: (size: number) => string;
      color: string;
      at: number;
      dot?: string;
      lines: number;
    }
    const lines: Line[] = [];
    if (s.problem.on && s.problem.text) lines.push({ text: s.problem.text, font: (z) => bodyFont(z, 700), color: col.ink, at: base, dot: s.color, lines: 3 });
    if (s.treatment.on && s.treatment.text) lines.push({ text: s.treatment.text, font: (z) => bodyFont(z, 800), color: col.accentInk, at: base + 0.9, lines: 2 });
    if (s.why.on && s.why.text) lines.push({ text: s.why.text, font: (z) => bodyFont(z, 500), color: col.ink2, at: base + 1.9, lines: 3 });
    const indent = Math.round(tsz * 0.9);
    const sizes = [tsz, tsz * 0.88, tsz * 0.78, tsz * 0.7, tsz * 0.62].map(Math.round);
    // the biggest size at which the words fit the lines AND none of them is wider than the room (a run of Latin words in an Arabic line cannot be broken)
    const fitIn = (l: Line) => {
      for (const sz of sizes) {
        const f = fit(l.text, l.font, [sz], t.w - indent, l.lines, 1.25);
        if (f.lay.lines <= l.lines && f.lay.width <= t.w - indent + 0.5) return f;
      }
      return fit(l.text, l.font, [sizes[sizes.length - 1]!], t.w - indent, l.lines, 1.25);
    };
    const laid = lines.map((l) => ({ l, ft: fitIn(l) }));
    const total = laid.reduce((a, x) => a + x.ft.lay.height, 0) + gapY * Math.max(0, laid.length - 1);
    let y = tall ? t.y : t.y + Math.max(0, (t.h - total) / 2);
    for (const { l, ft } of laid) {
      const ka = E.seg(u, l.at, l.at + 0.5);
      if (l.dot) {
        const r = Math.round(tsz * 0.2);
        cx.save();
        cx.globalAlpha *= ka;
        cx.fillStyle = l.dot;
        cx.beginPath();
        cx.arc(rtl ? W - t.x - r : t.x + r, y + ft.size * 0.62, r * (0.6 + 0.4 * E.segBack(u, l.at, l.at + 0.6)), 0, Math.PI * 2);
        cx.fill();
        cx.restore();
      }
      words(l.text, { x: t.x + indent, y, w: t.w - indent, size: ft.size, font: ft.font, color: l.color, lh: ft.lh, u, start: l.at, per: 0.05, mode: 'words' });
      y += ft.lay.height + gapY;
    }
  };

  const toothPhotos: Draw<'toothPhotos'> = (s, u, d) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u, s.part);
    const ph = s.photos.filter((p) => p.on);
    const frames = frameSet(M.body, ph.map(aspectOfPhoto), M);
    const csz = tall ? 30 : 26;
    const bsz = tall ? 36 : 28;
    frames.forEach((fr, i) => {
      const p = ph[i]!;
      const at = 0.3 + i * 0.25;
      const k = E.segBack(u, at, at + 0.7);
      const f = flip(fr);
      // the day always stays whole; the step's name is cut to the room that is left (or left out when there is hardly any)
      const font = bodyFont(csz, 700);
      const prefix = p.date ? `${p.date}  ·  ` : '';
      const room = f.w - 44 - csz * 1.5 - measure(font, prefix);
      const name = p.caption && room > csz * 4 ? trimTo(p.caption, font, room) : '';
      const caption = p.date ? (name ? prefix + name : p.date) : p.caption ? trimTo(p.caption, font, f.w - 44 - csz * 1.5) : '';
      photoFrame(p, f, { a: E.seg(u, at, at + 0.4), dy: (1 - k) * 90, s: 0.9 + 0.1 * k, ken: E.move(clamp01(u / d)), caption });
      const role = p.role ?? 'before';
      const bg = role === 'after' ? col.ok : role === 'during' ? col.accent : col.deep;
      const fg = role === 'during' ? col.onAccent : '#fff';
      const bk = E.segBack(u, at + 0.5, at + 1.0);
      badge(s.badges[role], f, bsz, { bg, fg, a: E.seg(u, at + 0.5, at + 0.9), s: 0.8 + 0.2 * bk });
    });
  };

  /** The pictures of a gallery or of the result, with a camera move for each. */
  const picturesScene = (photos: StoryPhoto[], region: Rect, u: number, d: number, o: { badge?: string; badgeBg?: string; glint?: boolean }) => {
    const ph = photos.filter((p) => p.on);
    const frames = frameSet(region, ph.map(aspectOfPhoto), M);
    frames.forEach((f, i) => {
      const at = 0.3 + i * 0.25;
      const k = E.segBack(u, at, at + 0.7);
      photoFrame(ph[i]!, flip(f), { a: E.seg(u, at, at + 0.4), dy: (1 - k) * 90, s: 0.9 + 0.1 * k, ken: E.move(clamp01(u / d)), glint: o.glint && i === 0 ? (u - 0.9) / 0.9 : undefined, caption: ph[i]!.caption });
    });
    if (o.badge && frames[0]) {
      const bk = E.segBack(u, 0.9, 1.4);
      badge(o.badge, flip(frames[0]), tall ? 36 : 28, { bg: o.badgeBg ?? col.deep, fg: '#fff', a: E.seg(u, 0.9, 1.3), s: 0.8 + 0.2 * bk });
    }
  };

  const gallery: Draw<'gallery'> = (s, u, d) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u);
    if (s.note?.on && s.note.text) words(s.note.text, { x: M.body.x, y: M.body.y, w: M.body.w, size: tall ? 40 : 32, weight: 600, color: col.ink2, u, start: 0.5, per: 0.05 });
    picturesScene(s.photos, galleryRegion(M, !!(s.note?.on && s.note.text)), u, d, { badge: s.badge, badgeBg: col.deep });
  };

  const after: Draw<'after'> = (s, u, d) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u);
    picturesScene(s.photos, M.body, u, d, { badge: s.badge, badgeBg: col.ok, glint: true });
  };

  const wipe: Draw<'wipe'> = (s, u, d) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.text, u);
    const reg = wipeRegions(M);
    const fs = frameFor(aspectOfPhoto(s.before), reg.frame.w, reg.frame.h);
    const fr: Rect = { x: reg.frame.x + (reg.frame.w - fs.w) / 2, y: reg.frame.y + (reg.frame.h - fs.h) / 2, ...fs };
    const f = flip(fr);
    const w = f.w;
    const h = f.h;
    const k0 = E.segBack(u, 0.2, 0.9);
    const k = E.move(clamp01((u - 0.6) / Math.max(0.5, d - 1.3)));
    const cutX = w * k;
    const end = card(f.x, f.y, w, h, { a: E.seg(u, 0.2, 0.6), s: 0.92 + 0.08 * k0 });
    cx.save();
    rr(0, 0, w, h, M.radius);
    cx.clip();
    const ken = E.move(clamp01(u / d));
    photoContent(assets.photos.get(s.before.photoId), aspectOfPhoto(s.before), w, h, M.radius, ken);
    // the new smile is revealed from the start side
    cx.save();
    cx.beginPath();
    if (rtl) cx.rect(w - cutX, 0, cutX, h);
    else cx.rect(0, 0, cutX, h);
    cx.clip();
    photoContent(assets.photos.get(s.after.photoId), aspectOfPhoto(s.after), w, h, M.radius, ken);
    cx.restore();
    const edge = rtl ? w - cutX : cutX;
    // the bright edge with a glint
    cx.drawImage(img(edgeGlow), edge - 60, 0, 120, h);
    cx.fillStyle = '#fff';
    cx.fillRect(edge - 4, 0, 8, h);
    cx.restore();
    // the handle
    const hr = tall ? 42 : 32;
    slab(edge - hr, h / 2 - hr, hr * 2, hr * 2, { r: hr, blur: 24, dy: 10, rgb: '0,0,0', alpha: 0.35, fill: '#ffffff' });
    cx.save();
    cx.strokeStyle = col.accent;
    cx.lineWidth = hr * 0.14;
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    for (const dir of [-1, 1]) {
      cx.beginPath();
      cx.moveTo(edge + dir * hr * 0.2, h / 2 - hr * 0.3);
      cx.lineTo(edge + dir * hr * 0.5, h / 2);
      cx.lineTo(edge + dir * hr * 0.2, h / 2 + hr * 0.3);
      cx.stroke();
    }
    cx.restore();
    // labels: the new side says After, the other side says Before
    const lab = (text: string, onStart: boolean, bg: string, a: number) => {
      const size = tall ? 34 : 26;
      const wd = measure(bodyFont(size, 700), text) + size * 1.5;
      const px = onStart ? (rtl ? w - 30 - wd : 30) : rtl ? 30 : w - 30 - wd;
      pill(text, px, 30, { bg, fg: '#fff', size, a, abs: true });
    };
    lab(s.afterLabel, true, col.ok, clamp01((k - 0.12) * 6));
    lab(s.beforeLabel, false, col.deep, clamp01((0.9 - k) * 6));
    end();
    const t = reg.text;
    if (wide) {
      const csz = 56;
      const cap = s.caption.on ? s.caption.text : '';
      const used = words(cap, { x: t.x, y: t.y + 120, w: t.w, size: csz, font: titleFont(csz), color: col.ink, lh: csz * 1.12, u, start: 1.2, per: 0.1, mode: S.reveal });
      const ks = E.seg(u, 1.7, 2.3);
      words(s.sub, { x: t.x, y: t.y + 140 + used + (1 - ks) * 20, w: t.w, size: 34, weight: 500, color: col.ink2, u, start: 0, mode: 'plain', alpha: ks });
      return;
    }
    const csz = tall ? 74 : 52;
    const cap = s.caption.on ? s.caption.text : '';
    const used = words(cap, { x: 60, y: t.y + (tall ? 60 : 30), w: W - 120, size: csz, font: titleFont(csz), color: col.ink, lh: csz * 1.12, align: 'center', u, start: 1.2, per: 0.1, mode: S.reveal });
    const ks = E.seg(u, 1.7, 2.3);
    words(s.sub, { x: 60, y: t.y + (tall ? 60 : 30) + Math.max(used, csz * 1.12) + 16 + (1 - ks) * 20, w: W - 120, size: tall ? 42 : 32, weight: 500, color: col.ink2, align: 'center', u, start: 0, mode: 'plain', alpha: ks });
  };

  const cardScene: Draw<'card'> = (s, u) => {
    heroScene(u);
    const kl = E.segBack(u, 0, 0.8);
    const lsize = tall ? 240 : wide ? 170 : 150;
    const lcy = tall ? 480 : wide ? 190 : 150;
    logo(W / 2, lcy, lsize, E.seg(u, 0, 0.4), 0.5 + 0.5 * kl);
    const nsz = tall ? 84 : wide ? 68 : 60;
    const ny = tall ? 700 : wide ? 330 : 295;
    const used = words(s.clinicName, { x: 60, y: ny, w: W - 120, size: nsz, font: titleFont(nsz), color: heroInk, lh: nsz * 1.08, align: 'center', u, start: 0.35, per: 0.12, mode: S.reveal });
    let y = ny + Math.max(used, nsz * 1.08) + 10;
    const kd = E.seg(u, 0.7, 1.2);
    if (s.doctor) {
      words(s.doctor, { x: 60, y: y + (1 - kd) * 24, w: W - 120, size: tall ? 48 : 36, weight: 600, color: heroInk, align: 'center', u, start: 0, mode: 'plain', alpha: kd });
      y += tall ? 70 : 52;
    }
    words(s.speciality, { x: 60, y, w: W - 120, size: tall ? 38 : 28, weight: 500, color: heroInk2, align: 'center', u, start: 0, mode: 'plain', alpha: E.seg(u, 0.85, 1.3) });
    y += tall ? 100 : wide ? 70 : 60;
    if (s.whatsapp) {
      const gh = tall ? 330 : wide ? 200 : 190;
      const gw = tall ? 800 : wide ? 760 : 700;
      const kg = E.segBack(u, 0.9, 1.6);
      cx.save();
      cx.globalAlpha *= E.seg(u, 0.9, 1.3);
      cx.translate(0, (1 - kg) * 60);
      rr((W - gw) / 2, y, gw, gh, 44);
      cx.fillStyle = S.dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.14)';
      cx.fill();
      cx.strokeStyle = S.dark ? `${col.accent}77` : 'rgba(255,255,255,0.28)';
      cx.lineWidth = 2;
      cx.stroke();
      cx.restore();
      words('WhatsApp', { x: 0, y: y + (tall ? 70 : wide ? 36 : 38), w: W, size: tall ? 40 : 30, weight: 500, color: heroInk2, align: 'center', u, start: 0, mode: 'plain', alpha: E.seg(u, 1.0, 1.4) });
      words(s.whatsapp, { x: 0, y: y + (tall ? 150 : wide ? 90 : 96), w: W, size: tall ? 72 : wide ? 60 : 54, weight: 800, color: heroInk, align: 'center', u, start: 0, mode: 'plain', alpha: E.seg(u, 1.0, 1.4) });
      y += gh + (tall ? 60 : 30);
      const kc = E.segBack(u, 1.3, 1.9);
      const csz = tall ? 46 : 34;
      const cw = measure(bodyFont(csz, 700), s.cta) + csz * 1.5;
      pill(s.cta, (W - cw) / 2, y, { bg: S.dark ? col.accent : '#fff', fg: S.dark ? col.onAccent : col.deep, size: csz, a: E.seg(u, 1.3, 1.7), s: (0.8 + 0.2 * kc) * (1 + 0.03 * Math.sin(Math.max(0, u - 1.9) * 6)), abs: true });
    }
    if (s.madeWith) {
      const my = H - (tall ? 190 : wide ? 70 : 80);
      const msz = tall ? 38 : 28;
      cx.save();
      cx.globalAlpha *= E.seg(u, 1.7, 2.3);
      const lw = measure(bodyFont(msz, 600), s.madeWith);
      const iconS = msz * 1.5;
      const total = iconS + 16 + lw;
      const sx = (W - total) / 2;
      rr(sx, my - iconS / 2, iconS, iconS, iconS * 0.26);
      cx.fillStyle = '#fff';
      cx.fill();
      if (toothPath) {
        cx.save();
        cx.translate(sx + iconS / 2, my);
        cx.scale(iconS / 130, iconS / 130);
        cx.translate(-50, -50);
        cx.fillStyle = col.accent;
        cx.fill(toothPath);
        cx.restore();
      }
      cx.fillStyle = S.dark ? col.ink2 : 'rgba(255,255,255,0.9)';
      cx.font = bodyFont(msz, 600);
      cx.textAlign = 'left';
      cx.textBaseline = 'middle';
      cx.direction = rtl ? 'rtl' : 'ltr';
      cx.fillText(s.madeWith, sx + iconS + 16, my + 2);
      cx.restore();
    }
  };

  /** The dentist's own hello: the clip fitted whole in a frame under a heading (a drawn play button stands in where the clip is not decoded: the preview). */
  const hello: Draw<'hello'> = (s, u) => {
    cx.drawImage(img(contentBg), 0, 0);
    heading(s.title.on ? s.title.text : '', u);
    const f = frameFor(s.aspect, M.body.w, M.body.h);
    const fr: Rect = flip({ x: M.body.x + (M.body.w - f.w) / 2, y: M.body.y + (M.body.h - f.h) / 2, ...f });
    const k = E.segBack(u, 0.1, 0.8);
    const end = card(fr.x, fr.y, fr.w, fr.h, { a: E.seg(u, 0.1, 0.5), s: 0.94 + 0.06 * k, r: M.radius });
    cx.save();
    rr(0, 0, fr.w, fr.h, M.radius);
    cx.clip();
    const cur = assets.hello?.current ?? null;
    if (cur) {
      photoContent(cur, cur.w / cur.h, fr.w, fr.h, M.radius, 0);
    } else {
      cx.fillStyle = col.soft;
      cx.fillRect(0, 0, fr.w, fr.h);
      cx.fillStyle = col.accent;
      cx.beginPath();
      cx.arc(fr.w / 2, fr.h / 2, Math.min(fr.w, fr.h) * 0.14, 0, Math.PI * 2);
      cx.fill();
      cx.fillStyle = col.onAccent;
      const r = Math.min(fr.w, fr.h) * 0.06;
      cx.beginPath();
      cx.moveTo(fr.w / 2 - r * 0.6, fr.h / 2 - r);
      cx.lineTo(fr.w / 2 + r * 1.1, fr.h / 2);
      cx.lineTo(fr.w / 2 - r * 0.6, fr.h / 2 + r);
      cx.closePath();
      cx.fill();
    }
    cx.restore();
    end();
  };
  let castDraw: Draw<'cast'> = () => undefined;
  const standard: { [K in Scene['kind']]: Draw<K> } = { hello, intro, cast: (s, u, d) => castDraw(s, u, d), problem, findings, gallery, plan, steps, tooth, toothPhotos, after, wipe, card: cardScene };
  // a look that tells the story another way draws some (or all) of its scenes itself, with the same tools
  const kit: DrawKit = {
    sb,
    W,
    H,
    rtl,
    tall,
    wide,
    M,
    S,
    col,
    E,
    assets,
    get cx() {
      return cx;
    },
    base: standard,
    titleFont,
    bodyFont,
    measure,
    layout,
    fit,
    words,
    pill,
    card,
    rr,
    flip,
    bx,
    photoFrame,
    photoContent,
    aspectOfPhoto,
    badge,
    logo,
    sprite: (key, w, h, paintFn) => img(sprite(key, w, h, paintFn)),
    mixHex,
    toothPath,
    fillBg: () => {
      cx.fillStyle = col.bg;
      cx.fillRect(0, 0, W, H);
    },
  };
  castDraw = castScene(kit);
  const pack = PACKS[S.id]?.(kit);
  const draws = { ...standard, ...pack?.scenes } as { [K in Scene['kind']]: Draw<K> };
  const drawScene = (s: Scene, u: number, d: number) => {
    (draws[s.kind] as (s: Scene, u: number, d: number) => void)(s, u, d);
  };

  // ------------------------------------------------------------------ two scenes meeting: the old one kept as a picture, the new one drawn on a layer
  let layerA: { cv: Cv; ctx: Ctx; index: number } | null = null;
  let layerB: { cv: Cv; ctx: Ctx } | null = null;
  const makeLayer = (): { cv: Cv; ctx: Ctx } => {
    const cv = deps.makeCanvas(W, H);
    const ctx = cv.getContext('2d') as Ctx;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return { cv, ctx };
  };
  const onLayer = (ctx: Ctx, fn: () => void) => {
    const prev = cx;
    cx = ctx;
    try {
      fn();
    } finally {
      cx = prev;
    }
  };
  /** The scene `index` as it looks at its very end, kept as a picture the first time a hand-over needs it. */
  const lastPicture = (index: number): Cv => {
    if (layerA?.index === index) return layerA.cv;
    layerA ??= { ...makeLayer(), index };
    const s = sb.scenes[index]!;
    layerA.index = index;
    onLayer(layerA.ctx, () => {
      cx.save();
      cx.globalAlpha = 1;
      drawScene(s, s.end - s.start, s.end - s.start);
      cx.restore();
    });
    return layerA.cv;
  };

  const sampleMark = () => {
    if (!sb.sample) return;
    const size = tall ? 28 : 24;
    const font = `800 ${size}px ${FONT_SANS}`;
    const label = sb.sampleMark;
    const w = measure(font, label) + 44;
    cx.save();
    cx.fillStyle = 'rgba(180,83,9,0.92)';
    rr((W - w) / 2, 36, w, 52, 26);
    cx.fill();
    cx.fillStyle = '#fff';
    cx.font = font;
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.direction = 'ltr';
    cx.fillText(label, W / 2, 63);
    cx.restore();
  };

  const paint = (f: Frame) => {
    cx = mainCtx;
    mainCtx.save();
    mainCtx.globalAlpha = 1;
    mainCtx.fillStyle = '#000';
    mainCtx.fillRect(0, 0, W, H);
    const s = sb.scenes[f.index];
    if (s) {
      if (f.from) {
        const old = lastPicture(f.from.index);
        layerB ??= makeLayer();
        const lb = layerB;
        onLayer(lb.ctx, () => {
          lb.ctx.save();
          lb.ctx.globalAlpha = 1;
          lb.ctx.clearRect(0, 0, W, H);
          drawScene(s, f.u, f.d);
          lb.ctx.restore();
        });
        const k = E.move(f.from.k);
        const dir = rtl ? -1 : 1;
        const kind = S.transition.kind;
        mainCtx.globalAlpha = 1;
        if (kind === 'slide') {
          mainCtx.drawImage(img(old), -dir * W * 0.3 * k, 0);
          mainCtx.drawImage(img(lb.cv), dir * W * (1 - k), 0);
        } else if (kind === 'zoom') {
          mainCtx.save();
          mainCtx.translate(W / 2, H / 2);
          mainCtx.scale(1 + 0.05 * k, 1 + 0.05 * k);
          mainCtx.translate(-W / 2, -H / 2);
          mainCtx.drawImage(img(old), 0, 0);
          mainCtx.restore();
          mainCtx.save();
          mainCtx.globalAlpha = k;
          mainCtx.translate(W / 2, H / 2);
          mainCtx.scale(0.97 + 0.03 * k, 0.97 + 0.03 * k);
          mainCtx.translate(-W / 2, -H / 2);
          mainCtx.drawImage(img(lb.cv), 0, 0);
          mainCtx.restore();
        } else if (kind === 'dip') {
          // out to black, then in from black
          mainCtx.save();
          if (k < 0.5) {
            mainCtx.globalAlpha = 1 - 2 * k;
            mainCtx.drawImage(img(old), 0, 0);
          } else {
            mainCtx.globalAlpha = 2 * k - 1;
            mainCtx.drawImage(img(lb.cv), 0, 0);
          }
          mainCtx.restore();
        } else if (kind === 'rise') {
          mainCtx.drawImage(img(old), 0, 0);
          mainCtx.save();
          mainCtx.globalAlpha = k;
          mainCtx.drawImage(img(lb.cv), 0, (1 - k) * H * 0.05);
          mainCtx.restore();
        } else {
          mainCtx.drawImage(img(old), 0, 0);
          mainCtx.save();
          mainCtx.globalAlpha = k;
          mainCtx.drawImage(img(lb.cv), 0, 0);
          mainCtx.restore();
        }
      } else {
        drawScene(s, f.u, f.d);
      }
    }
    pack?.overlay?.(f);
    sampleMark();
    // the thin progress line at the bottom of every frame
    if (!pack?.ownProgress) {
      const dur = Math.max(0.001, sb.duration);
      mainCtx.fillStyle = S.dark ? col.accent : 'rgba(125,211,252,0.9)';
      mainCtx.fillRect(rtl ? W - (f.t / dur) * W : 0, H - 10, (f.t / dur) * W, 10);
    }
    mainCtx.restore();
  };

  return {
    frame(t: number) {
      paint(frameAt(sb, t, S.transition.seconds));
    },
    paint,
    dispose() {
      sprites.clear();
      layoutCache.clear();
      measureCache.clear();
      layerA = null;
      layerB = null;
    },
  };
}

