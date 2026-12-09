import { clamp01 } from '../ease';
import { arrange, frameFor, type Rect } from '../fit';
import type { Scene } from '../types';
import { beatsOf, type Beat } from './beats';
import type { Draw, DrawKit, Pack, SceneKind } from './kit';

/**
 * THE CASE INSIDE A PHONE. A phone floats on a clean background, turns a little and bobs; on its screen the case is an app: a header with the clinic, then the part of the
 * story as cards that scroll up as the part plays, with a tab bar at the bottom. Big words beside (above, in the tall film) the phone say what the part is. The screen is
 * drawn with the same text layout and the same picture fitting as every look, in its own small coordinates (420 wide) scaled onto the phone, so a picture is shown whole and
 * Arabic runs right to left on the screen as well. Closing and opening cards are the standard ones.
 */

/** The screen is laid out 340 units wide; the phone scales it. */
export const SCREEN_W = 340;

/** Where the phone is, and where the big words go, for each shape of film (left to right; an Arabic film is mirrored). */
export function phoneBoxes(W: number, H: number, orient: 'tall' | 'square' | 'wide'): { phone: Rect; words: Rect } {
  if (orient === 'tall') {
    const w = 690;
    const h = 1400;
    return { phone: { x: (W - w) / 2, y: H - h - 70, w, h }, words: { x: 84, y: 110, w: W - 168, h: H - h - 70 - 140 } };
  }
  if (orient === 'square') {
    const w = 430;
    const h = 900;
    return { phone: { x: W - 70 - w, y: (H - h) / 2, w, h }, words: { x: 70, y: 150, w: W - 70 - w - 70 - 40, h: H - 300 } };
  }
  const w = 470;
  const h = 980;
  return { phone: { x: 250, y: (H - h) / 2, w, h }, words: { x: 250 + w + 110, y: 160, w: W - (250 + w + 110) - 120, h: H - 320 } };
}

export const phonePack = (k: DrawKit): Pack => {
  const { W, H, rtl, M, E, col, sb } = k;
  const boxes = phoneBoxes(W, H, M.orient);
  const clinic = (() => {
    const intro = sb.scenes.find((s) => s.kind === 'intro');
    return intro && intro.kind === 'intro' ? intro.clinicName : '';
  })();
  const screenBg = k.mixHex(col.surface, col.bg, 0.3);
  const sdg = k.sprite('phone-glow', W, H, (g) => {
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    const a = g.createRadialGradient(W * 0.85, H * 0.1, 0, W * 0.85, H * 0.1, Math.max(W, H) * 0.7);
    a.addColorStop(0, col.glow);
    a.addColorStop(1, `${col.bg}00`);
    g.fillStyle = a;
    g.fillRect(0, 0, W, H);
    const b = g.createRadialGradient(W * 0.1, H * 0.95, 0, W * 0.1, H * 0.95, Math.max(W, H) * 0.55);
    b.addColorStop(0, k.mixHex(col.bg, col.accent, 0.14));
    b.addColorStop(1, `${col.bg}00`);
    g.fillStyle = b;
    g.fillRect(0, 0, W, H);
  });

  // ------------------------------------------------------------------ the screen, in its own units
  const vx = (x: number, w: number): number => (rtl ? SCREEN_W - x - w : x);
  const SIZES = { head: 30, text: 21, small: 16 };
  const textFont = (sz: number) => k.bodyFont(sz, 600);
  const headFont = (sz: number) => k.titleFont(sz);
  const text = (lay: ReturnType<DrawKit['layout']>, left: number, top: number, font: string, color: string, alpha = 1) => {
    const g = k.cx;
    g.save();
    g.font = font;
    g.fillStyle = color;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.globalAlpha *= alpha;
    for (const tk of lay.toks) {
      g.direction = rtl && /\p{Script=Arabic}/u.test(tk.s) ? 'rtl' : 'ltr';
      g.fillText(tk.s, left + tk.x, top + tk.y);
    }
    g.restore();
  };

  interface Block {
    h: number;
    draw: (y: number, a: number) => void;
  }

  const beatBlock = (b: Beat): Block => {
    const innerW = SCREEN_W - 32;
    const numW = b.n ? 46 : 0;
    const tw = innerW - 24 - numW;
    const tl = b.text ? k.layout(b.text, textFont(SIZES.text), SIZES.text, tw, Math.round(SIZES.text * 1.3), 'start') : null;
    const sl = b.sub ? k.layout(b.sub, textFont(SIZES.small), SIZES.small, tw, Math.round(SIZES.small * 1.3), 'start') : null;
    const photoH = b.photos.length ? (b.photos.length === 1 ? 190 : 140) : 0;
    const dateH = b.date ? 30 : 0;
    const textH = (tl?.height ?? 0) + (sl ? sl.height + 4 : 0);
    const pad = 14;
    const h = pad * 2 + dateH + Math.max(textH, b.n ? 34 : 0) + (photoH ? photoH + 10 : 0);
    return {
      h,
      draw: (y, a) => {
        const g = k.cx;
        const x = vx(16, innerW);
        g.save();
        g.globalAlpha *= a;
        g.translate(0, (1 - a) * 22);
        g.fillStyle = col.surface;
        g.shadowColor = 'rgba(16,24,40,0.12)';
        g.shadowBlur = 10;
        g.shadowOffsetY = 3;
        k.rr(x, y, innerW, h, 16);
        g.fill();
        g.shadowColor = 'transparent';
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;
        let cy = y + pad;
        if (b.date) {
          const pw = k.measure(k.bodyFont(14, 700), b.date) + 22;
          k.pill(b.date, x + (rtl ? innerW - 12 - pw : 12), cy, { bg: col.soft, fg: col.accentInk, size: 14, abs: true });
          cy += dateH;
        }
        if (b.n) {
          const nx = rtl ? x + innerW - 12 - 17 : x + 12 + 17;
          g.fillStyle = col.accent;
          g.beginPath();
          g.arc(nx, cy + 17, 17, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = col.onAccent;
          g.font = headFont(20);
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.direction = rtl ? 'rtl' : 'ltr';
          g.fillText(String(b.n), nx, cy + 18);
        }
        const tx = vx(16 + 12 + numW, tw);
        if (tl) text(tl, tx, cy, textFont(SIZES.text), col.ink);
        if (sl) text(sl, tx, cy + (tl?.height ?? 0) + 4, textFont(SIZES.small), col.ink2);
        cy += Math.max(textH, b.n ? 34 : 0) + 10;
        if (photoH) {
          const region = { x: 28, y: cy, w: innerW - 24, h: photoH };
          const frames = arrange(region, b.photos.map(k.aspectOfPhoto), { gap: 8 });
          frames.forEach((f, i) => k.photoFrame(b.photos[i]!, { x: vx(f.x - 16, f.w) + 16, y: f.y, w: f.w, h: f.h }, { r: 12, ken: 0 }));
        }
        g.restore();
      },
    };
  };

  const headBlock = (headline: string): Block => {
    const lay = k.layout(headline, headFont(SIZES.head), SIZES.head, SCREEN_W - 40, Math.round(SIZES.head * 1.12), 'start');
    return { h: lay.height + 14, draw: (y, a) => text(lay, vx(20, SCREEN_W - 40), y, headFont(SIZES.head), col.ink, a) };
  };

  /** The app: the header, the blocks scrolled up as the part plays, the tab bar. Drawn in screen units (0,0 = the screen's top-left corner). */
  const screen = (sh: number, blocks: Block[], u: number, d: number) => {
    const g = k.cx;
    g.fillStyle = screenBg;
    g.fillRect(0, 0, SCREEN_W, sh);
    const top = 104;
    const bottom = sh - 74;
    const total = blocks.reduce((a, b) => a + b.h + 12, 0) + 16;
    const scroll = Math.max(0, total - (bottom - top)) * E.move(clamp01((u - 0.9) / Math.max(0.5, d - 1.6)));
    g.save();
    g.beginPath();
    g.rect(0, top, SCREEN_W, bottom - top);
    g.clip();
    let y = top + 12 - scroll;
    blocks.forEach((b, i) => {
      b.draw(y, E.seg(u, 0.35 + i * 0.22, 0.8 + i * 0.22));
      y += b.h + 12;
    });
    g.restore();
    // the header: signal and battery marks, the clinic's tile and name
    g.fillStyle = col.surface;
    g.fillRect(0, 0, SCREEN_W, top - 6);
    g.fillStyle = k.mixHex(col.surface, col.ink, 0.5);
    k.rr(vx(34, 30), 22, 30, 11, 5);
    g.fill();
    k.rr(vx(SCREEN_W - 84, 50), 22, 50, 11, 5);
    g.fill();
    const tile = 44;
    k.logo(vx(20, tile) + tile / 2, 70, tile, 1, 1);
    const nameLay = k.layout(clinic, headFont(20), 20, SCREEN_W - 40 - tile - 12, 24, 'start');
    text(nameLay, vx(20 + tile + 12, SCREEN_W - 40 - tile - 12), 70 - Math.min(nameLay.height, 48) / 2 + 2, headFont(20), col.ink);
    g.fillStyle = col.surface;
    g.fillRect(0, bottom, SCREEN_W, sh - bottom);
    g.fillStyle = k.mixHex(col.surface, col.ink, 0.1);
    g.fillRect(0, bottom, SCREEN_W, 2);
    for (let i = 0; i < 4; i++) {
      const cx = 66 + i * 96;
      g.fillStyle = i === 0 ? col.accent : k.mixHex(col.surface, col.ink, 0.22);
      k.rr(vx(cx - 14, 28), bottom + 18, 28, 28, 9);
      g.fill();
    }
  };

  /** The phone, turned a little, bobbing; `paintScreen` draws the app in screen units. */
  const phone = (u: number, paintScreen: (sh: number) => void) => {
    const g = k.cx;
    const P = k.flip(boxes.phone);
    const cxp = P.x + P.w / 2;
    const cyp = P.y + P.h / 2;
    const spin = (1 - E.seg(u, 0, 1.1)) * 0.5 + Math.sin(u * 0.8) * 0.1;
    const bob = Math.sin(u * 1.3) * 9;
    g.save();
    g.translate(cxp, cyp + bob);
    g.transform(Math.cos(spin), Math.sin(spin) * 0.07 * (rtl ? -1 : 1), 0, 1, 0, 0);
    g.translate(-cxp, -cyp);
    const kk = E.segBack(u, 0, 0.7);
    const end = k.card(P.x, P.y, P.w, P.h, { r: P.w * 0.15, a: clamp01(kk * 1.5), s: 0.9 + 0.1 * kk, strength: 1.4 });
    g.fillStyle = '#0d1118';
    k.rr(0, 0, P.w, P.h, P.w * 0.15);
    g.fill();
    const bez = Math.round(P.w * 0.03);
    const sw = P.w - 2 * bez;
    const sh = P.h - 2 * bez;
    g.save();
    k.rr(bez, bez, sw, sh, P.w * 0.12);
    g.clip();
    g.translate(bez, bez);
    const ks = sw / SCREEN_W;
    g.scale(ks, ks);
    paintScreen(sh / ks);
    g.restore();
    g.fillStyle = '#0d1118';
    k.rr(P.w / 2 - P.w * 0.15, bez + 8, P.w * 0.3, 22, 11);
    g.fill();
    end();
    g.restore();
  };

  const background = () => k.cx.drawImage(sdg, 0, 0);

  /** The big words by the phone. */
  const bigWords = (headline: string, u: number, badge = '') => {
    const z = boxes.words;
    const sizes = (M.orient === 'tall' ? [112, 100, 88, 76, 64] : M.orient === 'wide' ? [112, 100, 88, 76, 64] : [78, 70, 62, 54, 46]).map((n) => n);
    const maxLines = M.orient === 'tall' ? 3 : 5;
    const f = k.fit(headline, k.titleFont, sizes, z.w, maxLines, 1.08, 'start');
    const top = M.orient === 'tall' ? z.y + (z.h - f.lay.height) / 2 : z.y + 40;
    k.words(headline, { x: z.x, y: top, w: z.w, size: f.size, font: f.font, color: col.ink, lh: f.lh, u, start: 0.15, per: 0.1, mode: 'words' });
    const kb = E.seg(u, 0.5, 0.95);
    k.cx.save();
    k.cx.fillStyle = col.accent;
    const bw = 170 * kb;
    k.rr(rtl ? z.x + z.w - bw : z.x, top + f.lay.height + 18, bw, 12, 6);
    k.cx.fill();
    k.cx.restore();
    if (badge) {
      const size = M.orient === 'tall' ? 38 : 30;
      const pw = k.measure(k.bodyFont(size, 700), badge) + size * 1.5;
      k.pill(badge, rtl ? z.x + z.w - pw : z.x, top + f.lay.height + 56, { bg: col.deep, fg: '#ffffff', size, a: E.seg(u, 0.7, 1.1), abs: true });
    }
  };

  const content = (s: Scene, u: number, d: number) => {
    background();
    const b = beatsOf(s);
    bigWords(b.headline, u, b.badge);
    const blocks: Block[] = [headBlock(b.headline), ...b.beats.map(beatBlock)];
    phone(u, (sh) => screen(sh, blocks, u, d));
  };

  const wipe: Draw<'wipe'> = (s, u, d) => {
    background();
    bigWords(s.title.on ? s.title.text : '', u);
    phone(u, (sh) => {
      const g = k.cx;
      g.fillStyle = screenBg;
      g.fillRect(0, 0, SCREEN_W, sh);
      const top = 112;
      const fs = frameFor(k.aspectOfPhoto(s.before), SCREEN_W - 32, Math.min(420, sh * 0.42));
      const fx = (SCREEN_W - fs.w) / 2;
      const kk = E.move(clamp01((u - 0.7) / Math.max(0.5, d - 1.5)));
      const cut = fs.w * kk;
      g.save();
      g.translate(fx, top + 12);
      k.rr(0, 0, fs.w, fs.h, 14);
      g.clip();
      k.photoContent(k.assets.photos.get(s.before.photoId), k.aspectOfPhoto(s.before), fs.w, fs.h, 14, 0);
      g.save();
      g.beginPath();
      if (rtl) g.rect(fs.w - cut, 0, cut, fs.h);
      else g.rect(0, 0, cut, fs.h);
      g.clip();
      k.photoContent(k.assets.photos.get(s.after.photoId), k.aspectOfPhoto(s.after), fs.w, fs.h, 14, 0);
      g.restore();
      g.fillStyle = '#ffffff';
      g.fillRect((rtl ? fs.w - cut : cut) - 2, 0, 4, fs.h);
      g.restore();
      const lab = (label: string, atStart: boolean, bg: string, a: number) => {
        const pw = k.measure(k.bodyFont(14, 700), label) + 22;
        const px = fx + (atStart !== rtl ? 10 : fs.w - 10 - pw);
        k.pill(label, px, top + 22, { bg, fg: '#ffffff', size: 14, a, abs: true });
      };
      lab(s.afterLabel, true, col.ok, clamp01((kk - 0.12) * 6));
      lab(s.beforeLabel, false, col.deep, clamp01((0.9 - kk) * 6));
      const cap = s.caption.on ? s.caption.text : '';
      const lay = k.layout(cap, headFont(26), 26, SCREEN_W - 40, 30, 'start');
      text(lay, vx(20, SCREEN_W - 40), top + 12 + fs.h + 22, headFont(26), col.ink, E.seg(u, 1.0, 1.5));
      const sub = k.layout(s.sub, textFont(18), 18, SCREEN_W - 40, 24, 'start');
      text(sub, vx(20, SCREEN_W - 40), top + 12 + fs.h + 22 + lay.height + 6, textFont(18), col.ink2, E.seg(u, 1.4, 1.9));
      // the header over it
      g.fillStyle = col.surface;
      g.fillRect(0, 0, SCREEN_W, top - 6);
      const tile = 44;
      k.logo(vx(20, tile) + tile / 2, 62, tile, 1, 1);
      const nameLay = k.layout(clinic, headFont(20), 20, SCREEN_W - 40 - tile - 12, 24, 'start');
      text(nameLay, vx(20 + tile + 12, SCREEN_W - 40 - tile - 12), 62 - Math.min(nameLay.height, 48) / 2 + 2, headFont(20), col.ink);
    });
  };

  const kinds: SceneKind[] = ['problem', 'findings', 'plan', 'steps', 'gallery', 'after'];
  const scenes: Pack['scenes'] = { wipe };
  for (const kind of kinds) (scenes as Record<string, unknown>)[kind] = content;
  return { scenes };
};
