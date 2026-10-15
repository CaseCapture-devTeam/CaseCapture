import { clamp01 } from '../ease';
import { frameFor, type Rect } from '../fit';
import { frameSet } from '../layout';
import type { Scene, StoryPhoto } from '../types';
import { beatAt, beatsOf } from './beats';
import type { DrawKit, Pack, SceneKind } from './kit';

/**
 * DOCUMENTARY. Slow, quiet and expensive: black bars above and below like a cinema screen, a fine film grain and a dark vignette, a camera that drifts and pushes in a few
 * per cent over each beat, and thin lower-third titles (a hair line, a small heading in the clinic's colour, the words in a light serif) that fade in and out. One thing
 * at a time: a list is told row by row. Pictures are still fitted whole; the push-in is a zoom of the whole picture group about its centre by at most 3 per cent.
 */

/** The height of one black bar, for each shape of film. */
export const BAR = { tall: 200, square: 150, wide: 138 } as const;

export const documentaryPack = (k: DrawKit): Pack => {
  const { W, H, rtl, tall, wide, M, E, col } = k;
  const bar = BAR[M.orient];
  const win: Rect = { x: 0, y: bar, w: W, h: H - 2 * bar };
  const photoR: Rect = wide ? { x: 110, y: bar + 30, w: 1000, h: win.h - 60 } : tall ? { x: 70, y: bar + 40, w: W - 140, h: Math.round(win.h * 0.66) - 40 } : { x: 70, y: bar + 30, w: W - 140, h: Math.round(win.h * 0.6) - 30 };
  const textR: Rect = wide ? { x: 1180, y: bar + 30, w: W - 1180 - 110, h: win.h - 60 } : { x: 84, y: bar + Math.round(win.h * (tall ? 0.7 : 0.66)), w: W - 168, h: Math.round(win.h * (tall ? 0.27 : 0.31)) };
  const headSize = tall ? 38 : 30;
  const sizes = tall ? [78, 68, 58, 50] : wide ? [64, 56, 50, 44] : [56, 48, 42, 36];

  const grain = k.sprite('docu-grain', 512, 512, (g) => {
    let seed = 20261014;
    const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const img = g.createImageData ? g.createImageData(512, 512) : null;
    if (!img) return;
    for (let i = 0; i < 512 * 512; i++) {
      const v = next() < 0.5 ? 0 : 255;
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = Math.floor(next() * 255);
    }
    g.putImageData(img, 0, 0);
  });
  const vignette = k.sprite('docu-vignette', W, H, (g) => {
    const r = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    r.addColorStop(0, 'rgba(0,0,0,0)');
    r.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = r;
    g.fillRect(0, 0, W, H);
  });
  const light = k.sprite('docu-light', W, H, (g) => {
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    const a = g.createRadialGradient(W * 0.3, H * 0.4, 0, W * 0.3, H * 0.4, Math.max(W, H) * 0.7);
    a.addColorStop(0, k.mixHex(col.bg, col.accent, 0.12));
    a.addColorStop(1, `${col.bg}00`);
    g.fillStyle = a;
    g.fillRect(0, 0, W, H);
  });

  /** The thin lower-third title: a hair line that draws, a small heading, the words, a second line. `out` fades it away at the end of a beat. */
  const lowerThird = (head: string, text: string, sub: string, u: number, out: number) => {
    const g = k.cx;
    const hasText = !!text.trim();
    const main = hasText ? text : head;
    const small = hasText ? head : '';
    const f = k.fit(main, k.titleFont, sizes, textR.w, tall ? 3 : 4, 1.16, 'start');
    const subFit = sub ? k.fit(sub, (n) => k.bodyFont(n, 500), [headSize, headSize - 4], textR.w, 2, 1.25, 'start') : null;
    const hh = small ? headSize * 1.5 : 0;
    const total = hh + f.lay.height + (subFit ? subFit.lay.height + 14 : 0) + 26;
    const top = wide ? textR.y + (textR.h - total) / 2 : textR.y + textR.h - total;
    const line = E.seg(u, 0.1, 0.8);
    g.save();
    g.globalAlpha *= out;
    g.fillStyle = col.accent;
    const lw = 150 * line;
    g.fillRect(rtl ? textR.x + textR.w - lw : textR.x, top, lw, 3);
    g.restore();
    let y = top + 26;
    if (small) {
      k.words(small, { x: textR.x, y, w: textR.w, size: headSize, weight: 600, color: col.accentInk, u, start: 0.3, mode: 'fade', alpha: out });
      y += hh;
    }
    k.words(main, { x: textR.x, y, w: textR.w, size: f.size, font: f.font, color: col.ink, lh: f.lh, u, start: 0.45, mode: 'fade', alpha: out });
    y += f.lay.height + 14;
    if (sub && subFit) k.words(sub, { x: textR.x, y, w: textR.w, size: subFit.size, weight: 500, color: col.ink2, u, start: 0.9, mode: 'fade', alpha: out });
  };

  /** The pictures of a beat, about a centre that drifts: the whole group is pushed in by at most 3 per cent. */
  const pictures = (photos: StoryPhoto[], u: number, length: number, drift: number) => {
    const g = k.cx;
    const frames = frameSet(photoR, photos.map(k.aspectOfPhoto), M);
    const push = E.move(clamp01(u / Math.max(0.5, length)));
    const cxp = photoR.x + photoR.w / 2;
    const cyp = photoR.y + photoR.h / 2;
    g.save();
    g.translate(cxp + drift * (1 - 2 * push) * 10, cyp);
    g.scale(1 + 0.03 * push, 1 + 0.03 * push);
    g.translate(-cxp, -cyp);
    frames.forEach((f, i) => {
      const a = E.seg(u, 0.05 + i * 0.2, 0.9 + i * 0.2);
      k.photoFrame(photos[i]!, k.flip(f), { a, ken: push, r: M.radius });
    });
    g.restore();
    return frames;
  };

  const numeral = (n: number, u: number) => {
    const g = k.cx;
    const size = Math.round(photoR.h * 0.9);
    g.save();
    g.globalAlpha = 0.14 * E.seg(u, 0.1, 1.2);
    g.fillStyle = col.accent;
    g.font = k.titleFont(size);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.direction = rtl ? 'rtl' : 'ltr';
    g.fillText(String(n), photoR.x + photoR.w / 2, photoR.y + photoR.h / 2);
    g.restore();
  };

  const background = () => k.cx.drawImage(light, 0, 0);

  const stage = (s: Scene, u: number, d: number) => {
    background();
    const b = beatsOf(s);
    if (!b.beats.length) return;
    const { index, local, length } = beatAt(b.beats.length, u, d);
    const beat = b.beats[index]!;
    const pool = b.beats.find((x) => x.photos.length)?.photos.slice(0, 1) ?? [];
    const photos = beat.photos.length ? beat.photos : pool;
    const multi = b.beats.length > 1 && index < b.beats.length - 1;
    const out = multi ? 1 - E.seg(local, length - 0.5, length - 0.12) : 1;
    // the picture of a row keeps the same place for the whole scene when the next row has none
    const lu = beat.photos.length || !pool.length ? local : u;
    let frames: Rect[] = [];
    // a row with no picture of its own and none to keep: its number, large and faint, like a title card
    if (!photos.length && beat.n) numeral(beat.n, local);
    if (photos.length) frames = pictures(photos, lu, beat.photos.length ? length : d, index % 2 ? -1 : 1);
    if (b.badge && frames[0] && index === 0) k.badge(b.badge, k.flip(frames[0]), tall ? 34 : 26, { bg: col.deep, fg: '#ffffff', a: E.seg(u, 0.6, 1.0) });
    const sub = [beat.date, beat.sub].filter(Boolean).join('  ·  ');
    lowerThird(b.headline, beat.text, sub, local, out);
  };

  const wipe = (s: Extract<Scene, { kind: 'wipe' }>, u: number, d: number) => {
    background();
    const fs = frameFor(k.aspectOfPhoto(s.before), photoR.w, photoR.h);
    const f = k.flip({ x: photoR.x + (photoR.w - fs.w) / 2, y: photoR.y + (photoR.h - fs.h) / 2, ...fs });
    const kk = E.move(clamp01((u - 0.8) / Math.max(0.5, d - 1.8)));
    const cut = f.w * kk;
    const g = k.cx;
    const end = k.card(f.x, f.y, f.w, f.h, { a: E.seg(u, 0.1, 0.8), r: M.radius });
    g.save();
    k.rr(0, 0, f.w, f.h, M.radius);
    g.clip();
    const ken = E.move(clamp01(u / d));
    k.photoContent(k.assets.photos.get(s.before.photoId), k.aspectOfPhoto(s.before), f.w, f.h, M.radius, ken);
    g.save();
    g.beginPath();
    if (rtl) g.rect(f.w - cut, 0, cut, f.h);
    else g.rect(0, 0, cut, f.h);
    g.clip();
    k.photoContent(k.assets.photos.get(s.after.photoId), k.aspectOfPhoto(s.after), f.w, f.h, M.radius, ken);
    g.restore();
    g.fillStyle = col.accent;
    g.fillRect((rtl ? f.w - cut : cut) - 1.5, 0, 3, f.h);
    g.restore();
    end();
    const size = tall ? 28 : 24;
    const lab = (label: string, onStart: boolean, a: number) => {
      const pw = k.measure(k.bodyFont(size, 700), label) + size * 1.5;
      k.pill(label, onStart !== rtl ? f.x + 24 : f.x + f.w - 24 - pw, f.y + 24, { bg: 'rgba(8,9,11,0.78)', fg: col.ink, size, a, abs: true });
    };
    lab(s.afterLabel, true, clamp01((kk - 0.12) * 6));
    lab(s.beforeLabel, false, clamp01((0.9 - kk) * 6));
    lowerThird(s.title.on ? s.title.text : '', s.caption.on ? s.caption.text : '', s.sub, u, 1);
  };

  const scenes: Pack['scenes'] = { wipe };
  const kinds: SceneKind[] = ['problem', 'findings', 'plan', 'steps', 'gallery', 'after'];
  for (const kind of kinds) (scenes as Record<string, unknown>)[kind] = stage;

  return {
    scenes,
    ownProgress: true,
    overlay: (f) => {
      const g = k.cx;
      const kind = k.sb.scenes[f.index]?.kind;
      const hero = kind === 'intro' || kind === 'card';
      g.save();
      g.globalAlpha = 1;
      g.drawImage(vignette, 0, 0);
      if (!hero) {
        // the black bars, with a hair line of the clinic's colour on the inner edge
        g.fillStyle = '#000000';
        g.fillRect(0, 0, W, bar);
        g.fillRect(0, H - bar, W, bar);
        g.fillStyle = `${col.accent}66`;
        g.fillRect(0, bar - 1, W, 1);
        g.fillRect(0, H - bar, W, 1);
      }
      // film grain: a fixed pattern that jumps to a new place twelve times a second
      const step = Math.floor(f.t * 12);
      const ox = -((step * 137) % 512);
      const oy = -((step * 89) % 512);
      g.globalAlpha = 0.035;
      for (let x = ox; x < W; x += 512) for (let y = oy; y < H; y += 512) g.drawImage(grain, x, y);
      g.globalAlpha = 1;
      // progress: a hair line in the bottom bar
      const dur = Math.max(0.001, k.sb.duration);
      const frac = clamp01(f.t / dur);
      const y = hero ? H - 34 : H - bar / 2;
      const x0 = 84;
      const w = W - 168;
      g.fillStyle = `${col.ink}33`;
      g.fillRect(x0, y, w, 2);
      g.fillStyle = col.accent;
      g.fillRect(rtl ? x0 + w - w * frac : x0, y, w * frac, 2);
      g.restore();
    },
  };
};
