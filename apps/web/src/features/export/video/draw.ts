import { clamp01, inOut, seg, segBack } from './ease';
import { FADE } from './storyboard';
import { ARABIC, layoutText, type TextLayout } from './text';
import type { Scene, Storyboard } from './types';

/**
 * DRAWING THE FILM. `createRenderer(...)` returns `frame(t)`: it paints the whole film at second `t` on a canvas (1080 wide; 1920 or 1080 tall) from the storyboard and the
 * pictures. Every frame is a pure function of `t` (no state between frames), so the recorder can ask for any second in any order. Serif titles with the words appearing one by
 * one, springy motion, slow camera moves on the photos, a before / after wipe with a glint, and (for Arabic) everything mirrored and laid out right to left.
 *
 * Cost is kept low on purpose, because on a phone the film is drawn in real time while it is recorded: backgrounds and soft card shadows are painted ONCE into small
 * pictures and re-used, text is measured once, and pictures are scaled down once when they are loaded.
 */

type Ctx = CanvasRenderingContext2D;
type Cv = HTMLCanvasElement | OffscreenCanvas;

/** A picture the film can draw, already scaled to a size that is enough for the film. */
export interface Bitmap {
  src: CanvasImageSource;
  w: number;
  h: number;
}

export interface Assets {
  photos: ReadonlyMap<string, Bitmap>;
  logo: Bitmap | null;
}

export interface Renderer {
  /** Paint the film at second `t` (clamped to the film). */
  frame(t: number): void;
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

export const FONT_SERIF = '"CC Fraunces", Georgia, "Times New Roman", serif';
export const FONT_SANS = '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
export const FONT_AR = '"IBM Plex Sans Arabic", "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif';

const C = { ink: '#14181f', ink2: '#4a5361', bg: '#f3f5f8', ok: '#1a9a6c', white: '#ffffff' };

const mixHex = (a: string, b: string, t: number): string => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [ar, ag, ab] = p(a);
  const [br, bg, bb] = p(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `#${[m(ar!, br!), m(ag!, bg!), m(ab!, bb!)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

/** The tooth drawn when the clinic has no logo. */
const TOOTH_D = 'M30 18 C42 10 50 18 50 18 C50 18 58 10 70 18 C84 28 78 52 72 66 C68 80 64 88 58 88 C52 88 52 66 50 66 C48 66 48 88 42 88 C36 88 32 80 28 66 C22 52 16 28 30 18 Z';

export function createRenderer(ctx: Ctx, sb: Storyboard, assets: Assets, deps: RendererDeps = defaultDeps): Renderer {
  const { width: W, height: H, rtl } = sb;
  const sq = H <= 1100;
  const accent = sb.colors.accent;
  const deep = sb.colors.deep;
  const soft = mixHex(accent, '#ffffff', 0.88);
  const SERIF = rtl ? FONT_AR : FONT_SERIF;
  const SANS = rtl ? FONT_AR : FONT_SANS;
  const toothPath = typeof Path2D !== 'undefined' ? new Path2D(TOOTH_D) : null;

  // ------------------------------------------------------------------ caches
  const measureCache = new Map<string, number>();
  const measure = (font: string, s: string): number => {
    const key = `${font}|${s}`;
    let w = measureCache.get(key);
    if (w === undefined) {
      ctx.font = font;
      w = ctx.measureText(s).width;
      measureCache.set(key, w);
    }
    return w;
  };
  const layoutCache = new Map<string, TextLayout>();
  const layout = (text: string, size: number, weight: number, family: string, maxW: number, lh: number, align: 'start' | 'center'): TextLayout => {
    const font = `${weight} ${size}px ${family}`;
    const key = `${font}|${maxW}|${lh}|${align}|${text}`;
    let l = layoutCache.get(key);
    if (!l) {
      l = layoutText(text, (s) => measure(font, s), { maxW, size, lh, rtl, align, space: measure(font, ' ') });
      layoutCache.set(key, l);
    }
    return l;
  };

  const sprites = new Map<string, Cv>();
  const sprite = (key: string, w: number, h: number, paint: (g: Ctx) => void): Cv => {
    let s = sprites.get(key);
    if (!s) {
      s = deps.makeCanvas(w, h);
      paint(s.getContext('2d') as Ctx);
      sprites.set(key, s);
    }
    return s;
  };

  const lightBg = sprite('bg-light', W, H, (g) => {
    g.fillStyle = C.bg;
    g.fillRect(0, 0, W, H);
    const a = g.createRadialGradient(W * 0.9, 0, 0, W * 0.9, 0, Math.max(W, H) * 0.62);
    a.addColorStop(0, mixHex(accent, '#ffffff', 0.86));
    a.addColorStop(1, 'rgba(243,245,248,0)');
    g.fillStyle = a;
    g.fillRect(0, 0, W, H);
    const b = g.createRadialGradient(0, H, 0, 0, H, Math.max(W, H) * 0.5);
    b.addColorStop(0, '#e6ecf6');
    b.addColorStop(1, 'rgba(243,245,248,0)');
    g.fillStyle = b;
    g.fillRect(0, 0, W, H);
  });
  const darkBg = sprite('bg-dark', W, H, (g) => {
    const lin = g.createLinearGradient(0, 0, W * 0.55, H);
    lin.addColorStop(0, deep);
    lin.addColorStop(0.55, mixHex(deep, accent, 0.5));
    lin.addColorStop(1, accent);
    g.fillStyle = lin;
    g.fillRect(0, 0, W, H);
  });
  const orb = (key: string, r: number, color: string) =>
    sprite(key, r * 2, r * 2, (g) => {
      const rg = g.createRadialGradient(r, r, 0, r, r, r);
      rg.addColorStop(0, color);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, r * 2, r * 2);
    });
  const orbA = orb('orb-a', 380, 'rgba(255,255,255,0.18)');
  const orbB = orb('orb-b', 450, 'rgba(125,211,252,0.24)');

  const PAD = 70;
  const shadowSprite = (w: number, h: number, r: number, strength = 1): Cv =>
    sprite(`sh|${w}|${h}|${r}|${strength}`, w + PAD * 2, h + PAD * 2, (g) => {
      g.shadowColor = `rgba(16,24,40,${0.17 * strength})`;
      g.shadowBlur = 44;
      g.shadowOffsetY = 16;
      g.fillStyle = '#fff';
      g.beginPath();
      g.roundRect(PAD, PAD, w, h, r);
      g.fill();
    });

  // ------------------------------------------------------------------ small drawing helpers
  /** The left edge of a box that is `x` from the logical start (the left in English, the right in Arabic) and `w` wide. */
  const bx = (x: number, w: number): number => (rtl ? W - x - w : x);
  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };

  /** Words appearing one after another. `u` is the scene's local second. */
  const words = (text: string, o: { x: number; y: number; w: number; size: number; weight?: number; family?: string; color: string; lh?: number; align?: 'start' | 'center'; u: number; start: number; per?: number; alpha?: number; plain?: boolean }) => {
    if (!text) return 0;
    const lh = o.lh ?? Math.round(o.size * 1.25);
    const lay = layout(text, o.size, o.weight ?? 700, o.family ?? SANS, o.w, lh, o.align ?? 'start');
    const left = o.align === 'center' ? o.x : bx(o.x, o.w);
    ctx.save();
    ctx.font = `${o.weight ?? 700} ${o.size}px ${o.family ?? SANS}`;
    ctx.fillStyle = o.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const per = o.per ?? 0.07;
    lay.toks.forEach((tk, i) => {
      const k = o.plain ? 1 : seg(o.u, o.start + i * per, o.start + i * per + 0.5);
      if (k <= 0) return;
      // a piece with no Arabic letter in it (a phone number, "29 Aug") always reads left to right
      ctx.direction = rtl && ARABIC.test(tk.s) ? 'rtl' : 'ltr';
      ctx.globalAlpha = k * (o.alpha ?? 1);
      ctx.fillText(tk.s, left + tk.x, o.y + tk.y + (o.plain ? 0 : (1 - k) * 34));
    });
    ctx.restore();
    return lay.height;
  };

  /**
   * A pill of text. `x` is the offset from the logical start (the left in English, the right in Arabic) of a container `box` wide (the whole film by default);
   * with `abs` it is the absolute left edge instead.
   */
  const pill = (label: string, x: number, y: number, o: { bg: string; fg: string; size: number; a?: number; s?: number; border?: string; abs?: boolean; box?: number }) => {
    if (!label) return 0;
    const font = `700 ${o.size}px ${SANS}`;
    const w = measure(font, label) + o.size * 1.5;
    const h = Math.round(o.size * 1.9);
    const left = o.abs ? x : rtl ? (o.box ?? W) - x - w : x;
    ctx.save();
    ctx.globalAlpha *= o.a ?? 1;
    ctx.translate(left + w / 2, y + h / 2);
    ctx.scale(o.s ?? 1, o.s ?? 1);
    ctx.translate(-w / 2, -h / 2);
    rr(0, 0, w, h, h / 2);
    ctx.fillStyle = o.bg;
    ctx.fill();
    if (o.border) {
      ctx.strokeStyle = o.border;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = o.fg;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.fillText(label, w / 2, h / 2 + 2);
    ctx.restore();
    return w;
  };

  /** A white card with a soft shadow, scaled around its centre. Returns nothing; the caller draws the contents inside with `inCard`. */
  const card = (x: number, y: number, w: number, h: number, o: { a?: number; s?: number; r?: number; dx?: number; dy?: number } = {}) => {
    const r = o.r ?? 40;
    ctx.save();
    ctx.globalAlpha *= o.a ?? 1;
    ctx.translate(x + w / 2 + (o.dx ?? 0), y + h / 2 + (o.dy ?? 0));
    ctx.scale(o.s ?? 1, o.s ?? 1);
    ctx.translate(-w / 2, -h / 2);
    ctx.drawImage(shadowSprite(w, h, r) as CanvasImageSource, -PAD, -PAD);
    // the caller's drawing happens in this card's own coordinates (0,0 = top-left)
    return () => ctx.restore();
  };

  /** A photo in a card: cover fit with a slow camera move (`ken` 0..1 of the move, `zoom` how far it goes, pan in pixels). */
  const photo = (id: string, x: number, y: number, w: number, h: number, o: { a?: number; s?: number; r?: number; dx?: number; dy?: number; ken?: number; zoom?: number; px?: number; py?: number; glint?: number } = {}) => {
    const bm = assets.photos.get(id);
    const a = o.a ?? 1;
    if (a <= 0) return;
    const r = o.r ?? 40;
    const end = card(x, y, w, h, { a, s: o.s, r, dx: o.dx, dy: o.dy });
    if (bm) {
      ctx.save();
      rr(0, 0, w, h, r);
      ctx.clip();
      const z = 1 + (o.zoom ?? 0.09) * (o.ken ?? 0);
      const cover = Math.min(bm.w / w, bm.h / h);
      const sw = (w * cover) / z;
      const sh = (h * cover) / z;
      const cx = bm.w / 2 + ((o.px ?? 0) * (o.ken ?? 0) * cover) / 1;
      const cy = bm.h / 2 + ((o.py ?? 0) * (o.ken ?? 0) * cover) / 1;
      const sx = Math.min(bm.w - sw, Math.max(0, cx - sw / 2));
      const sy = Math.min(bm.h - sh, Math.max(0, cy - sh / 2));
      ctx.drawImage(bm.src, sx, sy, sw, sh, 0, 0, w, h);
      if (o.glint !== undefined && o.glint > 0 && o.glint < 1) {
        // one soft glint across the picture
        const gx = -w * 0.6 + o.glint * w * 2.2;
        const g = ctx.createLinearGradient(gx - w * 0.22, 0, gx + w * 0.22, h * 0.3);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }
    end();
  };

  /** A badge in the corner of a picture box: 40 pixels in from the box's start corner. */
  const badge = (label: string, box: number[], size: number, o: { bg: string; a?: number; s?: number }) => {
    const [x, y, w] = box as [number, number, number, number];
    const pw = measure(`700 ${size}px ${SANS}`, label) + size * 1.5;
    pill(label, rtl ? x + w - 40 - pw : x + 40, y + 40, { bg: o.bg, fg: '#fff', size, a: o.a, s: o.s, abs: true });
  };

  const logo = (cx: number, cy: number, size: number, a: number, s: number, rot = 0) => {
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha *= a;
    ctx.translate(cx, cy);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(s, s);
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 50;
    ctx.shadowOffsetY = 18;
    rr(-size / 2, -size / 2, size, size, size * 0.27);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    if (assets.logo) {
      const inner = size * 0.68;
      const k = Math.min(inner / assets.logo.w, inner / assets.logo.h);
      ctx.drawImage(assets.logo.src, (-assets.logo.w * k) / 2, (-assets.logo.h * k) / 2, assets.logo.w * k, assets.logo.h * k);
    } else if (toothPath) {
      ctx.scale(size / 130, size / 130);
      ctx.translate(-50, -50);
      ctx.fillStyle = accent;
      ctx.fill(toothPath);
    }
    ctx.restore();
  };

  const heading = (title: string, u: number) => {
    const m = sq ? 80 : 90;
    const size = sq ? 76 : 100;
    const y = sq ? 70 : 150;
    words(title, { x: m, y, w: W - 2 * m, size, weight: 700, family: SERIF, color: C.ink, lh: size * 1.05, u, start: 0.05, per: 0.1 });
    const k = seg(u, 0.35, 0.9);
    const barW = 170 * k;
    ctx.save();
    ctx.fillStyle = accent;
    rr(rtl ? W - m - barW : m, y + size * 1.2, barW, 12, 6);
    ctx.fill();
    ctx.restore();
  };

  const track = (x: number, y: number, h: number, k: number) => {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, accent);
    g.addColorStop(1, mixHex(accent, '#7dd3fc', 0.7));
    ctx.fillStyle = g;
    rr(rtl ? W - x - 8 : x, y, 8, h * k, 4);
    ctx.fill();
  };

  // ------------------------------------------------------------------ scenes
  type Draw<S extends Scene> = (s: S, u: number, d: number) => void;

  const intro: Draw<Extract<Scene, { kind: 'intro' }>> = (s, u) => {
    ctx.drawImage(darkBg as CanvasImageSource, 0, 0);
    ctx.drawImage(orbA as CanvasImageSource, W - 380 + 140 - u * 24, -190 + u * 16);
    ctx.drawImage(orbB as CanvasImageSource, -450 + 150 + u * 30, H * 0.6 - u * 20);
    const cy = sq ? 330 : 700;
    const lsize = sq ? 230 : 300;
    const k = segBack(u, 0.1, 0.85);
    logo(W / 2, cy, lsize, seg(u, 0.1, 0.5), 0.4 + 0.6 * k, (1 - k) * -18);
    const ring = (1 - seg(u, 0.5, 1.5)) * seg(u, 0.4, 0.6);
    if (ring > 0) {
      ctx.save();
      ctx.globalAlpha = ring * 0.5;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(W / 2, cy, lsize * 0.66 * (0.8 + 0.7 * seg(u, 0.45, 1.5)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const ny = sq ? 520 : 940;
    const nsz = sq ? 72 : 92;
    const used = words(s.clinicName, { x: 60, y: ny, w: W - 120, size: nsz, weight: 700, family: SERIF, color: '#fff', lh: nsz * 1.08, align: 'center', u, start: 0.55, per: 0.12 });
    const kd = seg(u, 0.95, 1.5);
    const dy = ny + Math.max(used, nsz * 1.08) + 14;
    words(s.doctor, { x: 60, y: dy + (1 - kd) * 26, w: W - 120, size: sq ? 40 : 50, weight: 600, color: 'rgba(255,255,255,0.92)', align: 'center', u, start: 0, plain: true, alpha: kd });
    const kp = segBack(u, 1.15, 1.8);
    const psz = sq ? 32 : 40;
    pill(s.pill, (W - (measure(`700 ${psz}px ${SANS}`, s.pill) + psz * 1.5)) / 2, dy + (sq ? 70 : 100), { bg: 'rgba(255,255,255,0.16)', fg: '#fff', size: psz, a: seg(u, 1.15, 1.6), s: 0.85 + 0.15 * kp, border: 'rgba(255,255,255,0.35)', abs: true });
  };

  const problem: Draw<Extract<Scene, { kind: 'problem' }>> = (s, u, d) => {
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const m = sq ? 80 : 90;
    const bodyH = words(s.body, { x: m, y: sq ? 235 : 350, w: W - 2 * m, size: sq ? 40 : 52, weight: 500, color: C.ink2, lh: sq ? 54 : 70, u, start: 0.5, per: 0.06 });
    const two = s.photos.length > 1;
    const top = sq ? 235 + Math.max(bodyH, 54) + 36 : 650;
    const boxes = sq
      ? two
        ? [
            [m, top, 440, 1000 - top],
            [m + 460 + 20, top, 440, 1000 - top],
          ]
        : [[m, top, W - 2 * m, 1000 - top]]
      : two
        ? [
            [90, 650, 900, 640],
            [90, 1340, 900, 400],
          ]
        : [[90, 650, 900, 1040]];
    s.photos.slice(0, boxes.length).forEach((id, i) => {
      const [x, y, w, h] = boxes[i]!;
      const at = 0.8 + i * 0.3;
      const k = segBack(u, at, at + 0.7);
      photo(id, x!, y!, w!, h!, { a: seg(u, at, at + 0.4), dy: (1 - k) * 90, s: 0.9 + 0.1 * k, ken: clamp01(u / d), zoom: 0.1, px: i ? 8 : -10, py: i ? 0 : -6, r: sq ? 32 : 40 });
    });
    badge(s.badge, boxes[0]!, sq ? 28 : 36, { bg: deep, a: seg(u, 1.5, 1.9) });
  };

  const rowCard = (i: number, n: number, o: { top: number; h: number; gap: number; start: number; step: number; a: number }, paint: (w: number, h: number, k: number) => void, kind: 'x' | 'y') => {
    void n;
    const m = sq ? 80 : 90;
    const w = W - 2 * m;
    const at = o.start + i * o.step;
    const k = segBack(u0, at, at + 0.7);
    const end = card(m, o.top + i * (o.h + o.gap), w, o.h, { a: seg(u0, at, at + 0.35), r: sq ? 32 : 40, dx: kind === 'x' ? (1 - k) * 130 * (rtl ? -1 : 1) : 0, dy: kind === 'y' ? (1 - k) * 70 : 0 });
    paint(w, o.h, k);
    end();
  };
  // the local second of the scene being drawn, for `rowCard`
  let u0 = 0;

  const findings: Draw<Extract<Scene, { kind: 'findings' }>> = (s, u) => {
    u0 = u;
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const h = sq ? 200 : 340;
    s.items.forEach((text, i) => {
      rowCard(
        i,
        s.items.length,
        { top: sq ? 235 : 480, h, gap: sq ? 28 : 60, start: 0.45, step: 0.5, a: 0 },
        (w, hh, k) => {
          const mk = seg(u, 0.65 + i * 0.5, 1.25 + i * 0.5);
          ctx.fillStyle = accent;
          rr(rtl ? w - 14 : 0, 0, 14, hh * mk, 7);
          ctx.fill();
          const r = sq ? 46 : 62;
          const cx = rtl ? w - (sq ? 100 : 130) : sq ? 100 : 130;
          ctx.save();
          ctx.translate(cx, hh / 2);
          ctx.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k);
          ctx.fillStyle = soft;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = accent;
          ctx.font = `700 ${sq ? 46 : 64}px ${SERIF}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.direction = rtl ? 'rtl' : 'ltr';
          ctx.fillText(String(i + 1), 0, 3);
          ctx.restore();
          const tx = sq ? 175 : 230;
          const tw = w - tx - (sq ? 40 : 60);
          const size = sq ? 40 : 56;
          const lay = layout(text, size, 700, SANS, tw, Math.round(size * 1.2), 'start');
          const top = (hh - lay.height) / 2;
          ctx.fillStyle = C.ink;
          ctx.font = `700 ${size}px ${SANS}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.direction = rtl ? 'rtl' : 'ltr';
          for (const tk of lay.toks) ctx.fillText(tk.s, (rtl ? 40 : tx) + tk.x, top + tk.y);
        },
        'x',
      );
    });
  };

  const plan: Draw<Extract<Scene, { kind: 'plan' }>> = (s, u) => {
    u0 = u;
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const h = sq ? 200 : 340;
    const top = sq ? 235 : 480;
    const gap = sq ? 28 : 70;
    track((sq ? 80 : 90) + (sq ? 100 : 130) - 4, top + h / 2, (s.items.length - 1) * (h + gap), seg(u, 0.5, 1.9));
    s.items.forEach((it, i) => {
      rowCard(
        i,
        s.items.length,
        { top, h, gap, start: 0.45, step: 0.4, a: 0 },
        (w, hh) => {
          const k = segBack(u, 0.55 + i * 0.4, 1.15 + i * 0.4);
          const tile = sq ? 110 : 150;
          const cx = rtl ? w - (sq ? 100 : 130) : sq ? 100 : 130;
          ctx.save();
          ctx.translate(cx, hh / 2);
          ctx.scale(0.5 + 0.5 * k, 0.5 + 0.5 * k);
          ctx.rotate(((1 - k) * -20 * Math.PI) / 180);
          ctx.shadowColor = `${accent}66`;
          ctx.shadowBlur = 24;
          ctx.shadowOffsetY = 10;
          rr(-tile / 2, -tile / 2, tile, tile, tile * 0.3);
          ctx.fillStyle = accent;
          ctx.fill();
          ctx.shadowColor = 'transparent';
          ctx.fillStyle = '#fff';
          ctx.font = `700 ${sq ? 60 : 84}px ${SERIF}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.direction = rtl ? 'rtl' : 'ltr';
          ctx.fillText(it.n, 0, 4);
          ctx.restore();
          const tx = sq ? 190 : 240;
          const tw = w - tx - (sq ? 40 : 60);
          const tsize = sq ? 44 : 58;
          const ssize = sq ? 32 : 42;
          const tl = layout(it.title, tsize, 800, SANS, tw, Math.round(tsize * 1.15), 'start');
          const sl = it.sub ? layout(it.sub, ssize, 500, SANS, tw, Math.round(ssize * 1.25), 'start') : null;
          const total = tl.height + (sl ? sl.height + 10 : 0);
          const top0 = (hh - total) / 2;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'alphabetic';
          ctx.direction = rtl ? 'rtl' : 'ltr';
          const x0 = rtl ? 40 : tx;
          ctx.fillStyle = C.ink;
          ctx.font = `800 ${tsize}px ${SANS}`;
          for (const tk of tl.toks) ctx.fillText(tk.s, x0 + tk.x, top0 + tk.y);
          if (sl) {
            ctx.fillStyle = C.ink2;
            ctx.font = `500 ${ssize}px ${SANS}`;
            for (const tk of sl.toks) ctx.fillText(tk.s, x0 + tk.x, top0 + tl.height + 10 + tk.y);
          }
        },
        'y',
      );
    });
  };

  const steps: Draw<Extract<Scene, { kind: 'steps' }>> = (s, u, d) => {
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const h = sq ? 240 : 400;
    const gap = sq ? 20 : 50;
    const top = sq ? 230 : 430;
    const left = sq ? 160 : 180;
    const w = W - left - (sq ? 80 : 90);
    track(sq ? 108 : 112, top + h / 2, (s.items.length - 1) * (h + gap) + 0, seg(u, 0.4, 2.3));
    s.items.forEach((it, i) => {
      const at = 0.4 + i * 0.5;
      const k = segBack(u, at, at + 0.7);
      const y = top + i * (h + gap);
      // the dot on the line
      ctx.save();
      const dk = segBack(u, at, at + 0.5);
      ctx.translate(rtl ? W - (sq ? 112 : 116) : sq ? 112 : 116, y + h / 2);
      ctx.scale(dk, dk);
      ctx.beginPath();
      ctx.arc(0, 0, sq ? 18 : 24, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.shadowColor = `${accent}66`;
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 6;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = sq ? 8 : 10;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.restore();
      const end = card(rtl ? W - left - w : left, y, w, h, { a: seg(u, at, at + 0.35), r: sq ? 32 : 40, dx: (1 - k) * 100 * (rtl ? -1 : 1) });
      const picW = it.photoId ? (sq ? 300 : 390) : 0;
      const pad = sq ? 30 : 36;
      // the picture sits at the end side, the words at the start side
      const textW = w - pad * 2 - (picW ? picW + pad : 0);
      pill(it.date, pad, pad - 6, { bg: soft, fg: accent, size: sq ? 28 : 36, box: w });
      // the name shrinks until it fits in the room above "Done" (three lines on a story, two on a square)
      const maxLines = sq ? 2 : 3;
      const sizes = sq ? [36, 32, 28, 25] : [46, 40, 35, 31];
      let nsize = sizes[sizes.length - 1]!;
      for (const sz of sizes) {
        if (layout(it.name, sz, 800, SANS, textW, Math.round(sz * 1.2), 'start').lines <= maxLines) {
          nsize = sz;
          break;
        }
      }
      const nl = layout(it.name, nsize, 800, SANS, textW, Math.round(nsize * 1.2), 'start');
      ctx.fillStyle = C.ink;
      ctx.font = `800 ${nsize}px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.direction = rtl ? 'rtl' : 'ltr';
      const nx = rtl ? w - pad - textW : pad;
      const ny = sq ? 90 : 128;
      for (const tk of nl.toks) ctx.fillText(tk.s, nx + tk.x, ny + tk.y);
      // "Done" with a check that pops in
      const ok = seg(u, at + 0.4, at + 0.7);
      const cy = h - (sq ? 32 : 60);
      ctx.save();
      ctx.globalAlpha *= ok;
      const cr = sq ? 18 : 28;
      const cx = rtl ? w - pad - cr : pad + cr;
      ctx.translate(cx, cy);
      const pk = 0.8 + 0.2 * segBack(u, at + 0.4, at + 0.9);
      ctx.scale(pk, pk);
      ctx.fillStyle = C.ok;
      ctx.beginPath();
      ctx.arc(0, 0, cr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = cr * 0.24;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-cr * 0.42, cr * 0.02);
      ctx.lineTo(-cr * 0.1, cr * 0.34);
      ctx.lineTo(cr * 0.45, -cr * 0.3);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = C.ok;
      ctx.font = `700 ${sq ? 28 : 36}px ${SANS}`;
      ctx.globalAlpha *= ok;
      ctx.textBaseline = 'middle';
      const dlw = measure(`700 ${sq ? 28 : 36}px ${SANS}`, s.done);
      ctx.fillText(s.done, rtl ? cx - cr - 14 - dlw : cx + cr + 14, cy + 2);
      ctx.globalAlpha /= Math.max(ok, 0.0001);
      end();
      // the picture of the step, drawn over the card (so its own shadow and camera move work)
      if (it.photoId) {
        const px = rtl ? W - left - w + pad : left + w - pad - picW;
        const ph = h - pad * 2;
        photo(it.photoId, px, y + pad, picW, ph, { a: seg(u, at + 0.1, at + 0.5), dx: (1 - k) * 100 * (rtl ? -1 : 1), r: sq ? 22 : 30, ken: clamp01((u - at) / d), zoom: 0.12, px: -8 });
      }
    });
  };

  const after: Draw<Extract<Scene, { kind: 'after' }>> = (s, u, d) => {
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const m = sq ? 80 : 90;
    const two = s.photos.length > 1;
    const boxes = sq
      ? two
        ? [
            [m, 235, 440, 740],
            [m + 460 + 20, 235, 440, 740],
          ]
        : [[m, 235, W - 2 * m, 740]]
      : two
        ? [
            [90, 440, 900, 760],
            [90, 1260, 900, 460],
          ]
        : [[90, 440, 900, 1260]];
    s.photos.slice(0, boxes.length).forEach((id, i) => {
      const [x, y, w, h] = boxes[i]!;
      const at = 0.3 + i * 0.25;
      const k = segBack(u, at, at + 0.7);
      photo(id, x!, y!, w!, h!, {
        a: seg(u, at, at + 0.4),
        dy: (1 - k) * 90,
        s: 0.9 + 0.1 * k,
        ken: clamp01(u / d),
        zoom: 0.1,
        px: i ? 8 : -10,
        py: i ? 0 : -6,
        r: sq ? 32 : 40,
        glint: i === 0 ? (u - 0.9) / 0.9 : undefined,
      });
    });
    const bk = segBack(u, 0.9, 1.4);
    badge(s.badge, boxes[0]!, sq ? 28 : 36, { bg: C.ok, a: seg(u, 0.9, 1.3), s: 0.8 + 0.2 * bk });
  };

  const wipe: Draw<Extract<Scene, { kind: 'wipe' }>> = (s, u, d) => {
    ctx.drawImage(lightBg as CanvasImageSource, 0, 0);
    heading(s.title, u);
    const m = sq ? 80 : 90;
    const x = m;
    const y = sq ? 235 : 480;
    const w = W - 2 * m;
    const h = sq ? 560 : 860;
    const k0 = segBack(u, 0.2, 0.9);
    const k = inOut((u - 0.6) / (d - 1.3));
    const cutX = w * k;
    const grow = 1.0 + 0.06 * clamp01(u / d);
    const end = card(x, y, w, h, { a: seg(u, 0.2, 0.6), s: 0.92 + 0.08 * k0, r: sq ? 32 : 40 });
    ctx.save();
    rr(0, 0, w, h, sq ? 32 : 40);
    ctx.clip();
    const cover = (id: string) => {
      const bm = assets.photos.get(id);
      if (!bm) return;
      const sc = Math.max(w / bm.w, h / bm.h) * grow;
      ctx.drawImage(bm.src, (w - bm.w * sc) / 2, (h - bm.h * sc) / 2, bm.w * sc, bm.h * sc);
    };
    cover(s.before);
    // the new smile is revealed from the start side
    ctx.save();
    ctx.beginPath();
    if (rtl) ctx.rect(w - cutX, 0, cutX, h);
    else ctx.rect(0, 0, cutX, h);
    ctx.clip();
    cover(s.after);
    ctx.restore();
    const edge = rtl ? w - cutX : cutX;
    // the bright edge with a glint
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(255,255,255,0.8)';
    ctx.shadowBlur = 36;
    ctx.fillRect(edge - 4, 0, 8, h);
    ctx.shadowColor = 'transparent';
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(edge, h / 2, sq ? 34 : 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = accent;
    ctx.font = `800 ${sq ? 30 : 38}px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('↔', edge, h / 2 + 2);
    ctx.restore();
    // labels: the new side says After, the other side says Before
    const lab = (text: string, onStart: boolean, bg: string, a: number) => {
      const size = sq ? 26 : 34;
      const wd = measure(`700 ${size}px ${SANS}`, text) + size * 1.5;
      const px = onStart ? (rtl ? w - 30 - wd : 30) : rtl ? 30 : w - 30 - wd;
      pill(text, px, 30, { bg, fg: '#fff', size, a, abs: true });
    };
    lab(s.afterLabel, true, C.ok, clamp01((k - 0.12) * 6));
    lab(s.beforeLabel, false, deep, clamp01((0.9 - k) * 6));
    end();
    words(s.caption, { x: 60, y: sq ? 835 : 1400, w: W - 120, size: sq ? 52 : 74, weight: 700, family: SERIF, color: C.ink, lh: sq ? 60 : 84, align: 'center', u, start: 1.2, per: 0.1 });
    const ks = seg(u, 1.7, 2.3);
    words(s.sub, { x: 60, y: (sq ? 915 : 1540) + (1 - ks) * 20, w: W - 120, size: sq ? 32 : 42, weight: 500, color: C.ink2, align: 'center', u, start: 0, plain: true, alpha: ks });
  };

  const cardScene: Draw<Extract<Scene, { kind: 'card' }>> = (s, u) => {
    ctx.drawImage(darkBg as CanvasImageSource, 0, 0);
    ctx.drawImage(orbA as CanvasImageSource, W - 380 + 140 - u * 24, -190 + u * 16);
    ctx.drawImage(orbB as CanvasImageSource, -450 + 150 + u * 30, H * 0.6 - u * 20);
    const kl = segBack(u, 0, 0.8);
    const lsize = sq ? 150 : 240;
    logo(W / 2, sq ? 150 : 480, lsize, seg(u, 0, 0.4), 0.5 + 0.5 * kl);
    const nsz = sq ? 60 : 84;
    const ny = sq ? 295 : 700;
    const used = words(s.clinicName, { x: 60, y: ny, w: W - 120, size: nsz, weight: 700, family: SERIF, color: '#fff', lh: nsz * 1.08, align: 'center', u, start: 0.35, per: 0.12 });
    let y = ny + Math.max(used, nsz * 1.08) + 10;
    const kd = seg(u, 0.7, 1.2);
    if (s.doctor) {
      words(s.doctor, { x: 60, y: y + (1 - kd) * 24, w: W - 120, size: sq ? 36 : 48, weight: 600, color: '#fff', align: 'center', u, start: 0, plain: true, alpha: kd });
      y += sq ? 52 : 70;
    }
    words(s.speciality, { x: 60, y, w: W - 120, size: sq ? 28 : 38, weight: 500, color: 'rgba(255,255,255,0.82)', align: 'center', u, start: 0, plain: true, alpha: seg(u, 0.85, 1.3) });
    y += sq ? 60 : 100;
    if (s.whatsapp) {
      const gh = sq ? 190 : 330;
      const gw = sq ? 700 : 800;
      const kg = segBack(u, 0.9, 1.6);
      ctx.save();
      ctx.globalAlpha *= seg(u, 0.9, 1.3);
      ctx.translate(0, (1 - kg) * 60);
      rr((W - gw) / 2, y, gw, gh, 44);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      words(`WhatsApp`, { x: 0, y: y + (sq ? 38 : 70), w: W, size: sq ? 30 : 40, weight: 500, color: 'rgba(255,255,255,0.85)', align: 'center', u, start: 0, plain: true, alpha: seg(u, 1.0, 1.4) });
      words(s.whatsapp, { x: 0, y: y + (sq ? 96 : 150), w: W, size: sq ? 54 : 72, weight: 800, color: '#fff', align: 'center', u, start: 0, plain: true, alpha: seg(u, 1.0, 1.4) });
      y += gh + (sq ? 30 : 60);
      const kc = segBack(u, 1.3, 1.9);
      const csz = sq ? 36 : 46;
      const cw = measure(`700 ${csz}px ${SANS}`, s.cta) + csz * 1.5;
      pill(s.cta, (W - cw) / 2, y, { bg: '#fff', fg: deep, size: csz, a: seg(u, 1.3, 1.7), s: (0.8 + 0.2 * kc) * (1 + 0.03 * Math.sin(Math.max(0, u - 1.9) * 6)), abs: true });
    }
    if (s.madeWith) {
      const my = H - (sq ? 80 : 190);
      const msz = sq ? 28 : 38;
      ctx.save();
      ctx.globalAlpha *= seg(u, 1.7, 2.3);
      const label = s.madeWith;
      const lw = measure(`600 ${msz}px ${SANS}`, label);
      const iconS = msz * 1.5;
      const total = iconS + 16 + lw;
      const sx = (W - total) / 2;
      rr(sx, my - iconS / 2, iconS, iconS, iconS * 0.26);
      ctx.fillStyle = '#fff';
      ctx.fill();
      if (toothPath) {
        ctx.save();
        ctx.translate(sx + iconS / 2, my);
        ctx.scale(iconS / 130, iconS / 130);
        ctx.translate(-50, -50);
        ctx.fillStyle = accent;
        ctx.fill(toothPath);
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.font = `600 ${msz}px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.fillText(label, sx + iconS + 16, my + 2);
      ctx.restore();
    }
  };

  const draws: { [K in Scene['kind']]: Draw<Extract<Scene, { kind: K }>> } = { intro, problem, findings, plan, steps, after, wipe, card: cardScene };

  const drawScene = (s: Scene, u: number, d: number) => {
    (draws[s.kind] as Draw<Scene>)(s, u, d);
  };

  return {
    frame(t: number) {
      const time = Math.min(Math.max(0, t), sb.duration);
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      sb.scenes.forEach((s, i) => {
        const last = i === sb.scenes.length - 1;
        const to = last ? sb.duration + 1 : s.end + FADE;
        if (time < s.start || time > to) return;
        const u = time - s.start;
        const fadeIn = i === 0 ? 1 : clamp01(u / FADE);
        ctx.save();
        ctx.globalAlpha = fadeIn;
        drawScene(s, u, s.end - s.start);
        ctx.restore();
      });
      if (sb.sample) {
        const font = `800 ${sq ? 24 : 28}px ${FONT_SANS}`;
        const label = sb.sampleMark;
        const w = measure(font, label) + 44;
        ctx.save();
        ctx.fillStyle = 'rgba(180,83,9,0.92)';
        rr((W - w) / 2, 36, w, 52, 26);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = 'ltr';
        ctx.fillText(label, W / 2, 63);
        ctx.restore();
      }
      // the thin progress line at the bottom of every frame
      ctx.fillStyle = 'rgba(125,211,252,0.9)';
      ctx.fillRect(rtl ? W - (time / sb.duration) * W : 0, H - 10, (time / sb.duration) * W, 10);
      ctx.restore();
    },
  };
}
