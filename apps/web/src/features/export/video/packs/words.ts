import { clamp01 } from '../ease';
import type { Rect } from '../fit';
import { frameSet } from '../layout';
import { pieces } from '../text';
import type { StoryPhoto } from '../types';
import { beatAt, beatsOf } from './beats';
import type { DrawKit, Pack } from './kit';

/**
 * BIG MOVING WORDS. The story told the way short videos are told on a phone: a picture on top, and under it big bold words that pop on the beat, three at a time, the word
 * being said in the clinic's colour, burned into the film so it reads with the sound off. A thin bar at the top fills as the film goes. Every scene is a few beats; a list
 * has one beat for each row. Arabic is animated WORD BY WORD (never letter by letter: Arabic letters join), laid out right to left by the same text layout as every look.
 */

const CHUNK_WORDS = 3;
const CHUNK_CHARS = 26;

/** The words of a text in groups of at most three (and not too many letters), each group shown together. */
export function chunksOf(text: string, rtl: boolean): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let chars = 0;
  for (const w of pieces(text, rtl)) {
    if (cur.length && (cur.length >= CHUNK_WORDS || chars + w.length > CHUNK_CHARS)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(w);
    chars += w.length + 1;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The word on screen at second `u`: which group, and which word of it is being said. null before the first word. */
export function spokenAt(groups: readonly string[][], u: number, start: number, per: number): { group: number; word: number; since: number } | null {
  if (u < start) return null;
  const k = Math.floor((u - start) / per + 1e-9);
  let at = 0;
  for (let g = 0; g < groups.length; g++) {
    const n = groups[g]!.length;
    if (k < at + n || g === groups.length - 1) {
      const word = Math.min(n - 1, k - at);
      return { group: g, word: Math.max(0, word), since: u - start - (at + Math.max(0, word)) * per };
    }
    at += n;
  }
  return null;
}

export const wordsPack = (k: DrawKit): Pack => {
  const { W, H, rtl, tall, wide, M, E, col } = k;
  const photoZone: Rect = tall ? { x: 60, y: 130, w: W - 120, h: 880 } : wide ? { x: 70, y: 100, w: 960, h: H - 200 } : { x: 50, y: 100, w: W - 100, h: 450 };
  const textZone: Rect = tall ? { x: 60, y: 1040, w: W - 120, h: 700 } : wide ? { x: 1090, y: 100, w: W - 1090 - 70, h: H - 200 } : { x: 50, y: 590, w: W - 100, h: 400 };
  const capSizes = tall ? [148, 128, 110, 94, 80, 68] : wide ? [112, 98, 86, 74, 62] : [96, 84, 74, 64, 54];
  const kickSize = tall ? 46 : wide ? 40 : 34;
  const sdg = k.sprite('words-glow', W, H, (g) => {
    const r = g.createRadialGradient(W * 0.85, H * 0.05, 0, W * 0.85, H * 0.05, Math.max(W, H) * 0.7);
    r.addColorStop(0, `${col.accent}30`);
    r.addColorStop(1, `${col.bg}00`);
    g.fillStyle = r;
    g.fillRect(0, 0, W, H);
  });
  const background = () => {
    k.fillBg();
    k.cx.drawImage(sdg, 0, 0);
  };

  /** The biggest size at which every group of the text fits `maxLines` lines of `maxW`. */
  const capSize = (groups: readonly string[][], font: (n: number) => string, maxW: number, maxLines: number): number => {
    for (const size of capSizes) {
      const f = font(size);
      if (groups.every((g) => k.layout(g.join(' '), f, size, maxW, Math.round(size * 1.12), 'center').lines <= maxLines)) return size;
    }
    return capSizes[capSizes.length - 1]!;
  };

  /** Burned-in captions: groups of words, the one being said in the accent colour, popping as it is said. Returns nothing; draws inside `rect`. */
  const caption = (text: string, rect: Rect, u: number, start: number, length: number, o: { maxLines?: number; weight?: number } = {}) => {
    const groups = chunksOf(text, rtl);
    const n = groups.reduce((a, g) => a + g.length, 0);
    if (!n) return;
    const per = Math.min(0.34, Math.max(0.09, (length - start - 0.35) / n));
    const at = spokenAt(groups, u, start, per);
    if (!at) return;
    const font = (sz: number) => k.bodyFont(sz, o.weight ?? 800);
    const size = capSize(groups, font, rect.w, o.maxLines ?? 2);
    const lh = Math.round(size * 1.12);
    const group = groups[at.group]!;
    const lay = k.layout(group.join(' '), font(size), size, rect.w, lh, 'center');
    const g0 = k.cx;
    const enter = clamp01(E.segBack(at.since, 0, 0.22));
    const top = rect.y + (rect.h - lay.height) / 2;
    const left = rect.x;
    g0.save();
    g0.font = font(size);
    g0.textAlign = 'left';
    g0.textBaseline = 'alphabetic';
    g0.lineJoin = 'round';
    g0.lineWidth = Math.max(8, size * 0.14);
    g0.strokeStyle = col.bg;
    const groupK = at.word === 0 ? 0.88 + 0.12 * enter : 1;
    g0.translate(rect.x + rect.w / 2, top + lay.height / 2);
    g0.scale(groupK, groupK);
    g0.translate(-(rect.x + rect.w / 2), -(top + lay.height / 2));
    lay.toks.forEach((tk, i) => {
      const live = i === at.word;
      // the word being said pops a little bigger and lights up
      const pop = live ? 1 + 0.1 * (1 - clamp01(at.since / 0.2)) : 1;
      g0.save();
      g0.direction = rtl && /\p{Script=Arabic}/u.test(tk.s) ? 'rtl' : 'ltr';
      const cxp = left + tk.x + tk.w / 2;
      const cyp = top + tk.y - size * 0.3;
      g0.translate(cxp, cyp);
      g0.scale(pop, pop);
      g0.translate(-cxp, -cyp);
      g0.globalAlpha = i <= at.word ? 1 : 0.55;
      g0.strokeText(tk.s, left + tk.x, top + tk.y);
      g0.fillStyle = live ? col.accent : col.ink;
      g0.fillText(tk.s, left + tk.x, top + tk.y);
      g0.restore();
    });
    g0.restore();
  };

  const kicker = (label: string, u: number, rect: Rect) => {
    if (!label) return;
    const w = k.measure(k.bodyFont(kickSize, 800), label) + kickSize * 1.6;
    const kk = E.segBack(u, 0.05, 0.4);
    k.pill(label, rect.x + (rect.w - w) / 2, rect.y, { bg: col.accent, fg: col.onAccent, size: kickSize, a: clamp01(kk * 1.3), s: 0.8 + 0.2 * kk, abs: true });
  };

  const numeral = (n: number, rect: Rect, u: number) => {
    const size = Math.min(rect.w, rect.h) * 0.66;
    const kk = E.segBack(u, 0.05, 0.55);
    const g0 = k.cx;
    g0.save();
    g0.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
    g0.scale(0.4 + 0.6 * kk, 0.4 + 0.6 * kk);
    g0.globalAlpha *= clamp01(kk * 1.4);
    g0.fillStyle = col.accent;
    g0.beginPath();
    g0.arc(0, 0, size / 2, 0, Math.PI * 2);
    g0.fill();
    if (n > 0) {
      g0.fillStyle = col.onAccent;
      g0.font = k.titleFont(Math.round(size * 0.62));
      g0.textAlign = 'center';
      g0.textBaseline = 'middle';
      g0.direction = rtl ? 'rtl' : 'ltr';
      g0.fillText(String(n), 0, size * 0.04);
    }
    g0.restore();
  };

  /** The pictures of a beat in the picture zone, each fitted whole in its frame. */
  const pictures = (photos: StoryPhoto[], u: number, ken: number, label = ''): Rect[] => {
    const frames = frameSet(photoZone, photos.map(k.aspectOfPhoto), M);
    frames.forEach((f, i) => {
      const at = 0.05 + i * 0.12;
      const kk = E.segBack(u, at, at + 0.45);
      k.photoFrame(photos[i]!, k.flip(f), { a: clamp01(kk * 1.5), s: 0.88 + 0.12 * kk, ken, r: M.radius });
    });
    if (label && frames[0]) k.badge(label, k.flip(frames[0]), tall ? 36 : 28, { bg: col.accent, fg: col.onAccent, a: E.seg(u, 0.3, 0.6) });
    return frames;
  };

  /** One scene of beats. */
  const stage = (s: Parameters<typeof beatsOf>[0], u: number, d: number) => {
    background();
    const b = beatsOf(s);
    if (!b.beats.length) return;
    const { index, local, length } = beatAt(b.beats.length, u, d);
    const beat = b.beats[index]!;
    // a row without a picture of its own keeps the scene's first picture on screen (the same picture the whole scene), else a big number
    const pool = b.beats.find((x) => x.photos.length)?.photos.slice(0, 1) ?? [];
    const photos = beat.photos.length ? beat.photos : pool;
    const ken = clamp01((u / d)) * 0.8;
    if (photos.length) pictures(photos, beat.photos.length ? local : Math.min(local, 0.6) + 0.6, ken, index === 0 || b.beats.length === 1 ? b.badge : '');
    else numeral(beat.n, photoZone, local);
    const hasBody = !!beat.text.trim();
    // the heading sits above the words as a small label; a scene with no words of its own says its heading, big
    kicker(hasBody || b.beats.length > 1 ? b.headline : '', u, { x: textZone.x, y: textZone.y, w: textZone.w, h: 0 });
    const room: Rect = { x: textZone.x, y: textZone.y + (b.headline && (hasBody || b.beats.length > 1) ? kickSize * 2.3 : 0), w: textZone.w, h: textZone.h - (b.headline && (hasBody || b.beats.length > 1) ? kickSize * 2.3 : 0) };
    const words = hasBody ? beat.text : b.headline;
    const sub = [beat.date, beat.sub].filter(Boolean).join('  ·  ');
    const subH = sub ? (tall ? 90 : 70) : 0;
    caption(words, { ...room, h: room.h - subH }, local, 0.08, length);
    if (sub) {
      k.words(sub, { x: room.x, y: room.y + room.h - subH + 12, w: room.w, size: tall ? 42 : 32, weight: 700, color: col.ink2, align: 'center', u: local, start: 0.5, mode: 'fade' });
    }
    if (b.part) k.pill(b.part, W - M.m - 120, 70, { bg: col.soft, fg: col.accentInk, size: 28, abs: true });
  };

  const intro: Pack['scenes'] = {
    intro: (s, u) => {
      background();
      const cx = W / 2;
      const kl = E.segBack(u, 0.05, 0.6);
      const ls = tall ? 230 : wide ? 190 : 150;
      k.logo(cx, tall ? 400 : wide ? 250 : 190, ls, E.seg(u, 0.05, 0.4), 0.4 + 0.6 * kl, (1 - kl) * -14);
      const stack = pieces(s.clinicName, rtl).slice(0, 6);
      const maxWord = Math.max(1, ...stack.map((w) => k.measure(k.titleFont(100), w)));
      const size = Math.min(tall ? 190 : wide ? 170 : 130, Math.floor((100 * (W - 160)) / maxWord));
      const lh = Math.round(size * 1.02);
      const top = (tall ? 600 : wide ? 400 : 330) + (stack.length > 3 ? -40 : 0);
      const g0 = k.cx;
      stack.forEach((w, i) => {
        const at = 0.35 + i * 0.22;
        const kk = E.segBack(u, at, at + 0.4);
        if (kk <= 0) return;
        const y = top + i * lh + size * 0.85;
        g0.save();
        g0.translate(cx, y - size * 0.3);
        g0.scale(0.6 + 0.4 * kk, 0.6 + 0.4 * kk);
        g0.globalAlpha = clamp01(kk * 1.5);
        g0.fillStyle = i === stack.length - 1 ? col.accent : col.ink;
        g0.font = k.titleFont(size);
        g0.textAlign = 'center';
        g0.textBaseline = 'alphabetic';
        g0.direction = rtl && /\p{Script=Arabic}/u.test(w) ? 'rtl' : 'ltr';
        g0.fillText(w, 0, size * 0.3);
        g0.restore();
      });
      const below = top + stack.length * lh + 40;
      const ds = tall ? 52 : 40;
      k.words(s.doctor, { x: 60, y: below, w: W - 120, size: ds, weight: 700, color: col.ink2, align: 'center', u, start: 0, mode: 'fade' });
      const kp = E.segBack(u, 1.2, 1.8);
      const psz = tall ? 38 : 30;
      const pw = k.measure(k.bodyFont(psz, 700), s.pill) + psz * 1.5;
      k.pill(s.pill, (W - pw) / 2, below + (tall ? 110 : 80), { bg: col.soft, fg: col.accentInk, size: psz, a: E.seg(u, 1.2, 1.6), s: 0.85 + 0.15 * kp, abs: true });
    },
  };

  return {
    scenes: {
      ...intro,
      problem: stage,
      findings: stage,
      plan: stage,
      steps: stage,
      gallery: stage,
      after: stage,
    },
    ownProgress: true,
    overlay: (f) => {
      // the thin progress bar at the top, with a small round head
      const g0 = k.cx;
      const dur = Math.max(0.001, k.sb.duration);
      const frac = clamp01(f.t / dur);
      const x0 = 60;
      const w = W - 120;
      const y = tall ? 62 : 40;
      g0.save();
      g0.globalAlpha = 0.28;
      g0.fillStyle = col.ink;
      k.rr(x0, y, w, 10, 5);
      g0.fill();
      g0.globalAlpha = 1;
      g0.fillStyle = col.accent;
      const fw = Math.max(10, w * frac);
      k.rr(rtl ? x0 + w - fw : x0, y, fw, 10, 5);
      g0.fill();
      g0.restore();
    },
  };
};
