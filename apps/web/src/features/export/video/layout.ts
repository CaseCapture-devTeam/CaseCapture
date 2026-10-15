import { arrange, containFit, frameFor, framePad, type Rect, type Size } from './fit';
import { orientOf, type Orient } from './storyboard';
import { hasContent } from './timeline';
import type { Scene, Storyboard } from './types';

/**
 * WHERE THINGS GO. The film's geometry as pure numbers: the margins, the heading area, the body area, the rows of a list, and the frame of every picture. The drawing
 * (`draw.ts`) and the plan of how big each picture must be decoded (`photoNeeds`) both read it, so a picture is decoded at exactly the size it is drawn. A tall film,
 * a square one and a wide one each have their own measures. No browser.
 */

export interface Metrics {
  W: number;
  H: number;
  orient: Orient;
  /** The room at the start and the end of a line. */
  m: number;
  /** The heading area: from `headTop` to `bodyTop - 34`. */
  headTop: number;
  headSize: number;
  bodyTop: number;
  bodyBottom: number;
  /** The body: below the heading, above the bottom edge. */
  body: Rect;
  /** The room between two frames. */
  gap: number;
  /** The corner radius of a card, a frame and a row. */
  radius: number;
}

export function metricsOf(W: number, H: number, radius: number): Metrics {
  const orient = orientOf(W, H);
  const r = Math.round(radius * (orient === 'wide' ? 0.8 : 1) * (orient === 'tall' ? 1 : 0.8));
  const base = {
    tall: { m: 84, headTop: 110, headSize: 100, bodyTop: 430, bodyBottom: 1730, gap: 28 },
    square: { m: 76, headTop: 96, headSize: 74, bodyTop: 300, bodyBottom: 984, gap: 22 },
    wide: { m: 110, headTop: 96, headSize: 64, bodyTop: 270, bodyBottom: 990, gap: 28 },
  }[orient];
  return { W, H, orient, ...base, body: { x: base.m, y: base.bodyTop, w: W - 2 * base.m, h: base.bodyBottom - base.bodyTop }, radius: r };
}

/** Where the heading is drawn. */
export const headBottom = (m: Metrics): number => m.bodyTop - 34;

// ----------------------------------------------------------------------------------------------------------------- the pictures of a scene

/** The body split into the words and the pictures of a scene that has both (the problem). */
export function problemRegions(m: Metrics, hasText: boolean): { text: Rect; photos: Rect } {
  const b = m.body;
  if (!hasText) return { text: { x: b.x, y: b.y, w: b.w, h: 0 }, photos: b };
  if (m.orient === 'wide') {
    const tw = Math.round(b.w * 0.38);
    return { text: { x: b.x, y: b.y, w: tw, h: b.h }, photos: { x: b.x + tw + 70, y: b.y, w: b.w - tw - 70, h: b.h } };
  }
  const th = m.orient === 'tall' ? 270 : 170;
  return { text: { x: b.x, y: b.y, w: b.w, h: th }, photos: { x: b.x, y: b.y + th + 24, w: b.w, h: b.h - th - 24 } };
}

/** The region the pictures of a gallery use (a note under the heading takes a little of the top). */
export function galleryRegion(m: Metrics, hasNote: boolean): Rect {
  const b = m.body;
  const note = hasNote ? (m.orient === 'tall' ? 110 : 80) : 0;
  return { x: b.x, y: b.y + note, w: b.w, h: b.h - note };
}

/** The frames of the pictures of a scene (those that are on), in the order they are shown. Each picture's shape comes from `aspectOf`. */
export function frameSet(region: Rect, aspects: readonly number[], m: Metrics): Rect[] {
  return arrange(region, aspects, { gap: m.gap });
}

/**
 * The tooth chapter's scene: the mouth chart in a card (the camera of the chart moves inside it) and the words beside it (wide, square) or under it (tall). The card is as tall as
 * the room allows; the text area holds the label of the problem, what is done and why.
 */
export function toothRegions(m: Metrics): { chart: Rect; text: Rect } {
  const b = m.body;
  if (m.orient === 'wide') {
    const cw = Math.round(b.w * 0.5);
    return { chart: { x: b.x, y: b.y, w: cw, h: b.h }, text: { x: b.x + cw + 70, y: b.y, w: b.w - cw - 70, h: b.h } };
  }
  if (m.orient === 'square') {
    const cw = Math.round(b.w * 0.48);
    return { chart: { x: b.x, y: b.y, w: cw, h: b.h }, text: { x: b.x + cw + 44, y: b.y, w: b.w - cw - 44, h: b.h } };
  }
  const ch = 860;
  return { chart: { x: b.x, y: b.y, w: b.w, h: ch }, text: { x: b.x, y: b.y + ch + 40, w: b.w, h: b.h - ch - 40 } };
}

/** The region of the wipe and of the words under (or beside) it. */
export function wipeRegions(m: Metrics): { frame: Rect; text: Rect } {
  const b = m.body;
  if (m.orient === 'wide') {
    const fw = Math.round(b.w * 0.62);
    return { frame: { x: b.x, y: b.y, w: fw, h: b.h }, text: { x: b.x + fw + 70, y: b.y, w: b.w - fw - 70, h: b.h } };
  }
  const fh = m.orient === 'tall' ? 880 : 520;
  return { frame: { x: b.x, y: b.y, w: b.w, h: fh }, text: { x: b.x, y: b.y + fh + 30, w: b.w, h: b.h - fh - 30 } };
}

// ----------------------------------------------------------------------------------------------------------------- rows

export type RowKind = 'findings' | 'plan' | 'steps';

const MAX_ROW: Record<Orient, Record<RowKind, number>> = {
  tall: { findings: 300, plan: 280, steps: 420 },
  square: { findings: 220, plan: 200, steps: 330 },
  wide: { findings: 230, plan: 210, steps: 350 },
};
const ROW_GAP: Record<Orient, Record<RowKind, number>> = {
  tall: { findings: 36, plan: 60, steps: 44 },
  square: { findings: 22, plan: 24, steps: 22 },
  wide: { findings: 24, plan: 24, steps: 24 },
};

/** The rows of a list scene: `n` rows, as tall as the body allows (up to a limit), the block in the middle of the body (a short list sat in the top half of a tall frame and left the bottom empty). */
export function rowRects(m: Metrics, kind: RowKind, n: number, left = 0): Rect[] {
  if (n <= 0) return [];
  const gap = ROW_GAP[m.orient][kind];
  const h = Math.min(MAX_ROW[m.orient][kind], (m.body.h - gap * (n - 1)) / n);
  const total = h * n + gap * (n - 1);
  const y0 = m.body.y + (m.body.h - total) * 0.5;
  return Array.from({ length: n }, (_, i) => ({ x: m.body.x + left, y: y0 + i * (h + gap), w: m.body.w - left, h }));
}

/** The room inside a row for its pictures, at the end of the row; null when it has none. */
export function rowPhotoRegion(row: Rect, m: Metrics, count: number): Rect | null {
  if (count <= 0) return null;
  const pad = Math.round(Math.min(row.h * 0.1, 34));
  const w = Math.min(row.w * (m.orient === 'wide' ? 0.3 : 0.38), row.h * (count > 1 ? 1.9 : 1.55));
  return { x: row.x + row.w - pad - w, y: row.y + pad, w, h: row.h - 2 * pad };
}

// ----------------------------------------------------------------------------------------------------------------- what every picture needs

/** The most pixels a picture is ever drawn at (its width and height at the top of the camera move), over the whole film. */
export function photoNeeds(sb: Storyboard, radius: number, aspectOf: (photoId: string, fallback: number) => number = (_, a) => a): Map<string, Size> {
  const m = metricsOf(sb.width, sb.height, radius);
  const needs = new Map<string, Size>();
  const note = (photoId: string, aspect: number, frame: Rect, r: number) => {
    const pad = framePad(r);
    const fit = containFit(aspect, 1, Math.max(1, frame.w - 2 * pad), Math.max(1, frame.h - 2 * pad));
    // at the top of the zoom the picture fills the inner area; a picture is drawn that large and no larger
    const w = Math.ceil(fit.w);
    const h = Math.ceil(fit.h);
    const cur = needs.get(photoId);
    needs.set(photoId, { w: Math.max(cur?.w ?? 0, w), h: Math.max(cur?.h ?? 0, h) });
  };
  for (const s of sb.scenes.filter(hasContent)) {
    for (const [photoId, aspect, frame, r] of sceneFrameList(s, m, aspectOf)) note(photoId, aspect, frame, r);
  }
  return needs;
}

/** A picture is decoded a little larger than the most it is drawn at, so that no moment of the film (a zoom of the whole frame, a hand-over) ever stretches it. */
export const DECODE_HEADROOM = 1.15;

/** The size to decode a picture to: what `photoNeeds` says, with the headroom, and never below 64 pixels (1080 square when nothing is known). */
export function decodeSize(need: Size | undefined): Size {
  const n = need ?? { w: 1080, h: 1080 };
  return { w: Math.max(64, Math.ceil(n.w * DECODE_HEADROOM)), h: Math.max(64, Math.ceil(n.h * DECODE_HEADROOM)) };
}

/** Every picture frame of a scene: the case photo, its shape, the frame, and the frame's corner radius. */
export function sceneFrameList(s: Scene, m: Metrics, aspectOf: (photoId: string, fallback: number) => number): [string, number, Rect, number][] {
  const out: [string, number, Rect, number][] = [];
  const r = m.radius;
  const rr = Math.round(r * 0.5);
  const asp = (p: { photoId: string; aspect: number }) => aspectOf(p.photoId, p.aspect);
  switch (s.kind) {
    case 'intro': {
      if (s.cover?.on) {
        const f = frameFor(asp(s.cover), ...coverBox(m));
        out.push([s.cover.photoId, asp(s.cover), { x: 0, y: 0, ...f }, r]);
      }
      break;
    }
    case 'problem': {
      const ph = s.photos.filter((p) => p.on);
      const reg = problemRegions(m, s.body.on && !!s.body.text.trim());
      arrange(reg.photos, ph.map(asp), { gap: m.gap }).forEach((f, i) => out.push([ph[i]!.photoId, asp(ph[i]!), f, r]));
      break;
    }
    case 'gallery':
    case 'toothPhotos':
    case 'after': {
      const ph = s.photos.filter((p) => p.on);
      const reg = s.kind === 'gallery' ? galleryRegion(m, !!s.note?.on) : m.body;
      arrange(reg, ph.map(asp), { gap: m.gap }).forEach((f, i) => out.push([ph[i]!.photoId, asp(ph[i]!), f, r]));
      break;
    }
    case 'findings':
    case 'plan':
    case 'steps': {
      const items = s.items.filter((i) => i.on && i.text.trim());
      const rows = rowRects(m, s.kind, items.length, s.kind === 'steps' ? stepsLeft(m) : 0);
      items.forEach((it, i) => {
        const ph = it.photos.filter((p) => p.on).slice(0, 2);
        const reg = rowPhotoRegion(rows[i]!, m, ph.length);
        if (!reg) return;
        arrange(reg, ph.map(asp), { gap: Math.round(m.gap / 2) }).forEach((f, j) => out.push([ph[j]!.photoId, asp(ph[j]!), f, rr]));
      });
      break;
    }
    case 'wipe': {
      const reg = wipeRegions(m).frame;
      const a = asp(s.before);
      const f = frameFor(a, reg.w, reg.h);
      const frame = { x: reg.x + (reg.w - f.w) / 2, y: reg.y + (reg.h - f.h) / 2, ...f };
      out.push([s.before.photoId, asp(s.before), frame, r], [s.after.photoId, asp(s.after), frame, r]);
      break;
    }
    case 'tooth':
    case 'card':
      break;
  }
  return out;
}

/** The start side of a steps list is kept for the timeline (the line and its dots). */
export const stepsLeft = (m: Metrics): number => (m.orient === 'tall' ? 96 : 84);

/** The biggest box the cover picture of the opening may take. */
export function coverBox(m: Metrics): [number, number] {
  return m.orient === 'tall' ? [780, 640] : m.orient === 'square' ? [560, 360] : [820, 640];
}

